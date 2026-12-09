/** F7.1 task 9 step 4 (design spec §4.3): OCR chunk integration. The OCR job
 * itself is pure conversion — bytes plus the job's page selection in, artifact
 * plus per-page outcomes out. Integration is a separate step: extract
 * positioned text from the artifact's text layer with pdfjs (the artifact
 * carries the OCR text positioned exactly as OCRmyPDF rendered it), rebuild
 * the chunks of exactly the OCR'd pages, and commit page outcomes, chunk
 * replacement, the re-detected language, and the artifact object reference in
 * one transaction through the worker-side definer — OCR runs outside the
 * processing claim, so the fence is the machine context plus the version's
 * terminal readiness instead of the claim token.
 *
 * Idempotency is keyed per (version, page): OCR-written chunks carry the
 * nullable page_no column and replacement deletes exactly those rows before
 * re-inserting, so re-running OCR never duplicates and never touches the
 * pipeline-written chunks of pages OCR never selected.
 *
 * Deliberately erasable-only TypeScript plus node-core imports — the same
 * constraint as ocr-runner.ts, the production proof executes these modules
 * with Node 24 type stripping. */

import {
  requireSession,
  type TenantSession,
} from '../../../infrastructure/db/index.js';
import { chunkUnits, type PositionedUnit } from './chunk.js';
import { extractPdfContent, detectLanguageHeuristic } from './extract-stage.js';

export interface OcrIntegrationPage {
  page: number;
  outcome: string;
  confidence: number | null;
}

export interface OcrIntegrateDeps {
  database: {
    withTenant<T>(
      context: { orgId: string },
      run: (tx: TenantSession) => Promise<T>,
    ): Promise<T>;
  };
}

export interface OcrIntegrateParams {
  orgId: string;
  versionId: string;
  /** The OCR artifact bytes — the converted PDF carrying the text layer. */
  artifact: Uint8Array;
  /** The job's selected pages with their driver-classified outcomes. */
  pages: OcrIntegrationPage[];
  /** The artifact object id once stored, or null when not yet stored. */
  artifactObjectId: string | null;
  /** True when the caller will never read this artifact buffer again; pdfjs
   * may transfer/neuter it instead of copying the whole document. */
  artifactTransferable?: boolean;
}

export interface OcrIntegrateResult {
  integrated: boolean;
  chunksWritten: number;
  language: 'eng' | 'ind' | 'unknown';
}

async function queryJson(
  tx: TenantSession,
  text: string,
  values: unknown[],
): Promise<unknown> {
  const { client } = requireSession(tx);
  const result = await client.query(text, values);
  return (result.rows[0] as { r: unknown } | undefined)?.r ?? null;
}

/** Extract positioned units for exactly the selected pages from the OCR
 * artifact. Zero-width whitespace items are dropped — OCRmyPDF emits the
 * recognized text as invisible render-mode-3 spans positioned over the scan,
 * and empty items would corrupt the character-offset accounting. */
async function positionedUnitsPerPage(
  artifact: Uint8Array,
  selectedPages: number[],
  artifactTransferable: boolean,
): Promise<Map<number, PositionedUnit[]>> {
  // A checkpointed artifact grows toward hundreds of pages. Chunking needs
  // only the pages committed by this batch, so do not pay a whole-document
  // text extraction for every incremental checkpoint.
  const extraction = await extractPdfContent(artifact, selectedPages, {
    copyData: !artifactTransferable,
  });
  const selected = new Set(selectedPages);
  const perPage = new Map<number, PositionedUnit[]>();
  for (const page of extraction.pages) {
    if (!selected.has(page.pageNumber)) continue;
    const units: PositionedUnit[] = [];
    for (const item of page.items) {
      if (item.str.trim().length === 0) continue;
      units.push({
        text: item.str,
        page: page.pageNumber,
        bbox: {
          x: item.transform[4] ?? 0,
          y: item.transform[5] ?? 0,
          width: item.width,
          height: item.height,
        },
        paragraphIndex: null,
      });
    }
    perPage.set(page.pageNumber, units);
  }
  return perPage;
}

/** Integrate one successful OCR job result. Returns the integration facts;
 * a false `integrated` means the definer refused — the version left the
 * ready state or the context was not the machine context — and the caller
 * treats the run as a no-op rather than an error (spec §4.3: the artifact
 * integration is idempotent and safe to skip). */
export async function integrateOcrResult(
  deps: OcrIntegrateDeps,
  params: OcrIntegrateParams,
): Promise<OcrIntegrateResult> {
  const selectedPages = params.pages.map((page) => page.page);
  const perPage = await positionedUnitsPerPage(
    params.artifact,
    selectedPages,
    params.artifactTransferable === true,
  );

  // Chunk each OCR'd page in isolation — a chunk never spans pages here, so
  // every OCR chunk is single-page and carries the precise bounding-box union
  // the citation lane needs. Character offsets are page-relative, matching
  // the pipeline's document-relative convention per page scope: the anchor's
  // charStart/charEnd are interpreted within pageStart..pageEnd.
  const chunks: Array<{
    page: number;
    text: string;
    anchor: unknown;
  }> = [];
  for (const pageNo of selectedPages) {
    const units = perPage.get(pageNo) ?? [];
    for (const chunk of chunkUnits(units, params.versionId)) {
      chunks.push({ page: pageNo, text: chunk.text, anchor: chunk.anchor });
    }
  }

  // Language re-detection over the combined corpus: the pipeline-written
  // chunk text of the non-OCR'd pages (read through the worker-side definer —
  // machine context cannot pass the user-scoped chunks policy) plus the fresh
  // OCR text. The heuristic is the same one the pipeline runs, so the
  // detection is consistent across both lanes.
  const corpus = await deps.database.withTenant(
    { orgId: params.orgId },
    async (tx) => {
      const read = (await queryJson(
        tx,
        'SELECT ops.document_ocr_chunk_texts($1,$2) AS r',
        [params.orgId, params.versionId],
      )) as { found: boolean; texts?: unknown } | null;
      return read?.found && Array.isArray(read.texts)
        ? (read.texts as string[])
        : null;
    },
  );
  if (corpus === null)
    return { integrated: false, chunksWritten: 0, language: 'unknown' };
  const combined = [...corpus, ...chunks.map((chunk) => chunk.text)].join(' ');
  const language = detectLanguageHeuristic(combined);

  const integrated = await deps.database.withTenant(
    { orgId: params.orgId },
    async (tx) => {
      const result = (await queryJson(
        tx,
        'SELECT ops.document_ocr_integrate($1,$2,$3,$4,$5,$6) AS r',
        [
          params.orgId,
          params.versionId,
          JSON.stringify(
            params.pages.map((page) => ({
              page: page.page,
              outcome: page.outcome,
              confidence: page.confidence,
            })),
          ),
          JSON.stringify(chunks),
          // F8 task 2 null-language guard: an uncertain re-detection must
          // not clobber a confident language already stored on the version
          // (the SQL update is COALESCE(input_language, language)); only a
          // positive eng/ind detection is written through.
          language === 'unknown' ? null : language,
          params.artifactObjectId,
        ],
      )) as { integrated: boolean; chunksWritten?: number } | null;
      return result;
    },
  );
  if (!integrated?.integrated)
    return { integrated: false, chunksWritten: 0, language };
  return {
    integrated: true,
    chunksWritten: integrated.chunksWritten ?? 0,
    language,
  };
}
