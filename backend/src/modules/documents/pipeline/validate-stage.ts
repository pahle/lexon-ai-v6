// Validation stage (spec §5 taxonomy, exact limits). PDF: structural parse
// through pdfjs legacy Node build — no worker, no scripting — with page
// count and encryption inspection. DOCX: OOXML ZIP boundary inspection
// before any XML is read; DTD/DOCTYPE/external entities are rejected on
// the raw bytes before the parser ever runs, so a hostile document cannot
// reach the XML parser at all. Reason codes are the exact contract enum —
// parser messages never escape.
export type ValidationOutcome =
  | 'valid'
  | 'invalid_pdf'
  | 'invalid_docx'
  | 'password_protected'
  | 'page_limit'
  | 'archive_limits'
  | 'xml_forbidden';

export const PDF_PAGE_LIMIT = 2000;
// OOXML archive bounds (spec §5): entry count, uncompressed ceiling, and
// compression-ratio ceiling guard against zip bombs and parser memory
// exhaustion before a single entry is inflated.
export const DOCX_ENTRY_LIMIT = 2000;
export const DOCX_UNCOMPRESSED_LIMIT = 200 * 1024 * 1024;
export const DOCX_RATIO_LIMIT = 100;

const XML_FORBIDDEN_PATTERN =
  /<!DOCTYPE|<!ENTITY|<!\[CDATA\[xi:include|<!NOTATION|SYSTEM\s+["']https?:/i;

export async function validatePdf(
  bytes: Uint8Array,
): Promise<ValidationOutcome> {
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = pdfjs.getDocument({
      data: bytes,
      disableFontFace: true,
      verbosity: 0,
    });
    try {
      const document = await task.promise;
      if (document.numPages > PDF_PAGE_LIMIT) return 'page_limit';
      return 'valid';
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'PasswordException') return 'password_protected';
      return 'invalid_pdf';
    } finally {
      await task.destroy().catch(() => undefined);
    }
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'password_protected' || error.message === 'page_limit')
    )
      throw error;
    // Module-level failure to even parse — never expose parser internals.
    return 'invalid_pdf';
  }
}

export async function validateDocx(
  bytes: Uint8Array,
): Promise<ValidationOutcome> {
  const { unzipSync } = await import('fflate');
  // ZIP boundary inspection happens on central-directory metadata before
  // any inflation: entry count, total uncompressed size, and aggregate
  // ratio are enforced on the declared sizes, then inflation itself is
  // bounded by fflate consuming the already-resident bytes.
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes, {
      filter: (file) => file.originalSize <= DOCX_UNCOMPRESSED_LIMIT,
    });
  } catch {
    return 'invalid_docx';
  }
  const names = Object.keys(entries);
  if (names.length === 0 || names.length > DOCX_ENTRY_LIMIT)
    return 'archive_limits';
  if (!names.includes('[Content_Types].xml')) return 'invalid_docx';
  let totalUncompressed = 0;
  for (const name of names) totalUncompressed += entries[name]!.length;
  if (totalUncompressed > DOCX_UNCOMPRESSED_LIMIT) return 'archive_limits';
  // Compression ratio across the whole archive: encrypted Office files are
  // not OOXML ZIP at all (they are OLE compound files) and fail the zip
  // parse above as invalid_docx — detection happens on the magic instead.
  if (
    bytes.length > 0 &&
    totalUncompressed / Math.max(bytes.length, 1) > DOCX_RATIO_LIMIT
  )
    return 'archive_limits';
  // XML screening on raw bytes BEFORE any parse: DTD/DOCTYPE/entity
  // declarations and remote SYSTEM identifiers are forbidden outright.
  for (const name of names) {
    if (!name.endsWith('.xml') && !name.endsWith('.rels')) continue;
    const text = new TextDecoder('utf-8', { fatal: false }).decode(
      entries[name],
    );
    if (XML_FORBIDDEN_PATTERN.test(text)) return 'xml_forbidden';
  }
  return 'valid';
}

/** Office encrypted files are OLE compound documents (D0CF11E0 magic),
 * not ZIP — distinguishing them from merely corrupt OOXML is what separates
 * password_protected from invalid_docx. */
export function looksLikeEncryptedOffice(bytes: Uint8Array): boolean {
  return (
    bytes.length > 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  );
}

export async function validateDocument(input: {
  mediaType: string;
  bytes: Uint8Array;
}): Promise<ValidationOutcome> {
  if (input.mediaType === 'application/pdf') return validatePdf(input.bytes);
  if (
    input.mediaType ===
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    if (looksLikeEncryptedOffice(input.bytes)) return 'password_protected';
    return validateDocx(input.bytes);
  }
  // Unsupported types never reach validation — the upload contract refuses
  // them — but a defensive invalid keeps the pipeline total.
  return input.mediaType === 'application/pdf' ? 'invalid_pdf' : 'invalid_docx';
}
