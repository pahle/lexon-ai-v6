import { expect, type Page } from '@playwright/test';

// F8 citation viewer-jump fixture: a realistic multi-page agreement that the
// real pipeline chunks into many single-page and cross-page chunks. Replaces
// the original single-page three-line textPdf fixture, in which the cited
// chunk covered 100% of the document text and the citation jump could never
// leave page 1 — the captured state and the functional assertions were
// evidence of a jump that never jumped.
//
// Layout contract (verified empirically against the compose pipeline; do not
// edit the prose without re-verifying — the chunking stage packs extracted
// lines greedily at 1,200 characters with a 200-character overlap, so any
// upstream text shift moves every downstream chunk boundary):
//
//   - 4 pages, 10 chunks, 128 positioned line units (pdfjs extraction is one
//     unit per visual line, in content order).
//   - The passage 'The indemnification ceiling survives termination of this
//     agreement.' appears in exactly one chunk: chunk index 6, which lies
//     entirely on page 3 (pageStart = pageEnd = 3, so its anchor carries a
//     bounding box) and covers units 8..23 of the page's 33 lines — one
//     passage among surrounding visible text, never the whole page.
//   - The contiguous phrase 'indemnification ceiling survives termination'
//     ends at character 156 of the chunk text, inside the 200-character
//     prefix the scripted model cites, so the popover quote carries it.
//
// The wrap width (104 columns at 10pt) keeps overlap carry-over near one
// line, which is what places the cited sentence inside the citation quote
// window; narrower wrapping makes overlap consume the whole budget.

/** Wrap a paragraph into lines of at most width characters on word
 * boundaries, the way typeset contract prose fills a measure. */
export function wrapAgreementParagraph(text: string, width: number): string[] {
  const words = text.split(/\s+/u).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > width && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Lay paragraphs into pages of rowsPerPage rows with one blank row between
 * paragraphs (dropped at page tops, like typeset text). Empty lines are
 * spacing rows: they emit no text operator. */
export function paginateAgreement(
  paragraphs: readonly string[],
  { width, rowsPerPage }: { width: number; rowsPerPage: number },
): string[][] {
  const pages: string[][] = [[]];
  let rows = 0;
  const pushRow = (line: string) => {
    if (rows >= rowsPerPage) {
      pages.push([]);
      rows = 0;
    }
    pages[pages.length - 1]!.push(line);
    rows += 1;
  };
  for (const paragraph of paragraphs) {
    if (pages[pages.length - 1]!.length > 0 && rows < rowsPerPage) pushRow('');
    for (const line of wrapAgreementParagraph(paragraph, width)) pushRow(line);
  }
  return pages;
}

/** Valid n-page PDF built from per-page line arrays — the multi-page
 * construction pattern of brand-visual-documents.spec.ts capturePdf,
 * extended so each page carries many lines: one absolute-positioned text
 * matrix per line keeps every visual line its own extraction unit, matching
 * how pdfjs itemizes real contract PDFs. Lines must be latin1. */
export function pagedTextPdf(
  pages: readonly (readonly string[])[],
  {
    fontSize = 10,
    leading = 14.5,
    top = 740,
    x = 60,
  }: { fontSize?: number; leading?: number; top?: number; x?: number } = {},
): Buffer {
  const n = pages.length;
  const fontId = 2 * n + 3;
  const streams = pages.map((lines) => {
    let row = 0;
    const parts = [`BT /F1 ${fontSize} Tf`];
    for (const line of lines) {
      const lineY = top - row * leading;
      row += 1;
      if (!line) continue;
      const escaped = line
        .replaceAll('\\', '\\\\')
        .replaceAll('(', '\\(')
        .replaceAll(')', '\\)');
      parts.push(`1 0 0 1 ${x} ${lineY} Tm (${escaped}) Tj`);
    }
    parts.push('ET');
    return parts.join('\n');
  });
  const kids = pages.map((_, index) => `${3 + index} 0 R`).join(' ');
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    `<</Type/Pages/Kids[${kids}]/Count ${n}>>`,
    ...pages.map(
      (_, index) =>
        `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 ${fontId} 0 R>>>>/Contents ${n + 3 + index} 0 R>>`,
    ),
    ...streams.map((stream) => {
      const length = Buffer.byteLength(stream, 'latin1');
      return `<</Length ${length}>>\nstream\n${stream}\nendstream`;
    }),
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (const offset of offsets)
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

/** The contiguous retrieval phrase inside the cited sentence — the text the
 * scripted retrieval queries for and the popover quote must carry. */
export const CITED_PASSAGE_PHRASE =
  'indemnification ceiling survives termination';

/** Verified layout facts of citationAgreementPdf() — the functional and
 * visual specs assert against these constants instead of re-deriving them. */
export const CITATION_JUMP_PAGE = 3;
export const CITATION_AGREEMENT_PAGE_COUNT = 4;

const CITED_SENTENCE =
  'The indemnification ceiling survives termination of this agreement.';

/** Realistic equipment sale agreement prose. Section lengths are part of the
 * layout contract documented above: chunk boundaries fall where the greedy
 * 1,200/200 packer puts them, and this text was tuned so the indemnification
 * passage opens the fresh content of a single-page chunk on page 3. */
export function citationAgreementParagraphs(): readonly string[] {
  return [
    'EQUIPMENT SALE AND SUPPLY AGREEMENT',
    'This Equipment Sale and Supply Agreement (the Agreement) is made and entered into on 14 November 2026, by and between PT Sinar Abadi, a limited liability company established under the laws of the Republic of Indonesia, having its registered office at Jalan Sudirman Kavling 21, Jakarta Selatan (the Buyer), and PT Nusantara Engineering, a limited liability company established under the laws of the Republic of Indonesia, having its registered office at Jalan Gatot Subroto Km 8, Bekasi (the Seller).',
    'The Buyer and the Seller are hereinafter referred to individually as a Party and collectively as the Parties.',
    'WHEREAS the Seller is engaged in the design, manufacture, and supply of industrial processing equipment and ancillary systems;',
    'WHEREAS the Buyer wishes to purchase from the Seller, and the Seller wishes to sell and supply to the Buyer, the equipment and related services described in this Agreement, subject to the terms and conditions set out below;',
    'NOW, THEREFORE, in consideration of the mutual covenants and undertakings contained herein, the Parties agree as follows.',
    '1. DEFINITIONS AND INTERPRETATION',
    'In this Agreement, unless the context otherwise requires: Equipment means the processing line, conveyors, control cabinets, and spare parts listed in Schedule 1; Delivery Site means the Buyer facility at Jalan Raya Cikarang Km 12; Contract Price means the total price payable under Section 4; Business Day means a day other than a Saturday, Sunday, or public holiday in Indonesia. Encumbrance means any mortgage, charge, pledge, lien, option, restriction, right of first refusal, or third party right or interest of any kind. Intellectual Property means all patents, utility models, rights in inventions, trademarks, service marks, trade names, rights in designs, copyright, and rights in confidential information, in each case whether registered or unregistered. Schedule means a schedule to this Agreement, and the Schedules form part of this Agreement and have effect as if set out in full in its body. A reference to a person includes a company, partnership, or governmental body.',
    'In this Agreement, unless the context otherwise requires, headings are for convenience only and do not affect interpretation. References to a statute include its implementing regulations and any amendment or replacement. The singular includes the plural and vice versa.',
    '2. SALE, PURCHASE, AND SCOPE OF SUPPLY',
    'The Seller agrees to sell, manufacture, deliver, install, and commission the Equipment, and the Buyer agrees to purchase and pay for the Equipment, in accordance with this Agreement. The scope of supply includes the design documentation, factory acceptance testing, packaging, transport to the Delivery Site, installation, site acceptance testing, and operator training for up to twelve Buyer personnel.',
    'The Seller shall perform its obligations with the skill and care of a competent manufacturer experienced in work of a similar nature, and in compliance with all applicable Indonesian laws, standards, and safety requirements.',
    'The Buyer shall provide reasonable access to the Delivery Site, suitable foundations, power supply, and any utility connections specified in Schedule 2, and shall appoint a project coordinator with authority to give instructions and confirmations on its behalf.',
    '3. DELIVERY AND ACCEPTANCE',
    'The Seller shall deliver the Equipment to the Delivery Site no later than sixteen weeks after the effective date of this Agreement. Time for delivery may be extended by the written agreement of the Parties or by an excusable delay event as described in Section 11.',
    'Within ten Business Days after completion of installation, the Seller shall conduct site acceptance tests in the presence of the Buyer. The Buyer shall sign the acceptance certificate when the Equipment meets the performance criteria in Schedule 3, acting reasonably and without undue delay.',
    'Risk in the Equipment passes to the Buyer upon signing of the acceptance certificate. Title in the Equipment passes to the Buyer upon payment of the final instalment of the Contract Price.',
    '4. CONTRACT PRICE AND PAYMENT',
    'The Contract Price is fixed and firm at the amount stated in Schedule 4 and includes all packaging, transport, insurance during carriage, installation, testing, and training. The Contract Price is exclusive of value added tax, which shall be added at the prevailing rate and shown separately on each invoice.',
    'The Buyer shall pay the Contract Price in three instalments: thirty percent as an advance payment within ten Business Days of the effective date; fifty percent upon delivery of the main equipment frames to the Delivery Site; and the balance upon signing of the acceptance certificate.',
    'Each payment shall be made by transfer to the bank account notified by the Seller in writing. Late payments bear interest at the rate of six percent per annum above the Bank Indonesia reference rate, calculated daily from the due date until payment in full.',
    'The parties agree that notice and payment obligations continue for the duration of the warranty period described in Section 5.',
    '5. WARRANTIES',
    'The Seller warrants that the Equipment will be new, free from defects in design, materials, and workmanship, and capable of the performance criteria in Schedule 3 for a period of eighteen months from the acceptance certificate or twenty-four months from delivery, whichever expires first.',
    'If the Equipment fails to conform to the warranty, the Seller shall repair or replace the defective part at its own cost within a reasonable time. The repaired or replaced part is warranted for the remainder of the original warranty period plus ninety days.',
    'The warranty does not cover wear items, damage caused by misuse, alteration without the Seller consent, operation outside the specified envelope, or failure to follow the maintenance instructions in the operation manuals.',
    '6. INDEMNITIES AND LIABILITY',
    `The Seller shall indemnify the Buyer against losses arising from third party claims for personal injury or property damage caused by a defect in the Equipment, up to the aggregate ceiling stated in this section. ${CITED_SENTENCE} The Buyer shall indemnify the Seller against losses arising from instructions given by the Buyer that the Seller has followed in accordance with this Agreement, except to the extent the loss is caused by the Seller negligence or breach.`,
    'The aggregate liability of each Party under this section is limited to an amount equal to the Contract Price, and neither Party is liable for loss of profit, loss of production, or indirect loss, except in the case of fraud or wilful misconduct.',
    'All other obligations which by their nature are intended to continue shall remain in effect in accordance with their terms.',
    '7. CONFIDENTIALITY',
    'Each Party shall keep confidential all technical, commercial, and financial information received from the other Party in connection with this Agreement and shall use it solely for the performance of this Agreement. This obligation does not apply to information that is public, already known, independently developed, or required to be disclosed by law or a court order.',
    '8. TERM AND EXPIRY',
    'This Agreement takes effect on the date first written above and continues until both Parties have completed all of their obligations, unless ended earlier in accordance with its provisions. Either Party may end this Agreement by written notice if the other Party commits a material breach and fails to remedy it within thirty days of written notice requiring remedy.',
    '9. FORCE MAJEURE AND EXCUSABLE DELAY',
    'Neither Party is liable for a failure to perform caused by events beyond its reasonable control, including natural disasters, fire, flood, epidemic, war, or governmental action, provided the affected Party notifies the other promptly and uses reasonable efforts to mitigate. The time for performance is extended by the duration of the event plus a reasonable recovery period.',
    '10. NOTICES',
    'Any notice under this Agreement must be in writing, in the Indonesian language or the English language, and delivered by hand, by registered mail, or by email with confirmation of transmission, to the addresses of the Parties set out above or any replacement address notified in accordance with this section.',
    '11. GOVERNING LAW AND DISPUTES',
    'This Agreement is governed by the laws of the Republic of Indonesia. The Parties shall first attempt to settle any dispute arising out of or in connection with this Agreement through good faith consultation within thirty days. If consultation fails, the dispute shall be finally resolved by arbitration in Jakarta under the rules of the Indonesian National Board of Arbitration (BANI), in the Indonesian language, by a panel of three arbitrators.',
    '12. GENERAL PROVISIONS',
    'Neither Party may assign or transfer its rights or obligations under this Agreement without the prior written consent of the other Party, which consent shall not be unreasonably withheld or delayed.',
    'If any provision of this Agreement is held invalid or unenforceable, the remaining provisions continue in full force, and the Parties shall replace the invalid provision with a valid provision that most closely reflects its original intent.',
    'This Agreement, together with its Schedules, constitutes the entire agreement between the Parties in respect of its subject matter and supersedes all prior negotiations, representations, and understandings, whether written or oral.',
    'This Agreement may only be amended in writing signed by the authorized representatives of both Parties. No failure or delay in exercising a right operates as a waiver of that right.',
    'IN WITNESS WHEREOF, the Parties have caused this Agreement to be executed by their duly authorized representatives on the date first written above, in two original counterparts, each in the Indonesian and English languages, both texts being equally authoritative.',
    'Signed for and on behalf of PT Sinar Abadi by its duly authorized director. Name: Hartono Wijaya. Title: President Director. Date: 14 November 2026.',
    'Signed for and on behalf of PT Nusantara Engineering by its duly authorized director. Name: Maria Kusuma. Title: Director of Operations. Date: 14 November 2026.',
  ];
}

/** The multi-page agreement PDF: 4 pages of realistic contract prose whose
 * citation-relevant chunk layout is documented at the top of this file. */
export function citationAgreementPdf(): Buffer {
  const pages = paginateAgreement(citationAgreementParagraphs(), {
    width: 104,
    rowsPerPage: 44,
  });
  return pagedTextPdf(pages);
}

/** The landing assertions every citation jump spec shares. Stronger than the
 * pre-repair assertions in every dimension that was vacuous: the viewer must
 * land deep in the multi-page document (never page 1 of 1), the toolbar must
 * prove the multi-page reality, and the highlight must wrap one passage
 * among surrounding visible text — a mid-page band with document text above
 * and below — instead of covering the document's entire text. Geometry is
 * asserted as ratios so the same expectations hold at desktop 100% zoom and
 * mobile fit-width alike. */
export async function expectCitationJumpLanding(page: Page): Promise<void> {
  await expect
    .poll(() => new URL(page.url()).searchParams.get('page'))
    .toBe(String(CITATION_JUMP_PAGE));
  await expect(page.getByLabel('Page number')).toHaveValue(
    String(CITATION_JUMP_PAGE),
  );
  await expect(
    page.getByRole('toolbar', { name: 'PDF navigation' }),
  ).toContainText(`/ ${CITATION_AGREEMENT_PAGE_COUNT}`);
  const highlight = page.locator('[data-citation-highlight]').first();
  await expect(highlight).toBeVisible({ timeout: 15_000 });
  const canvasBox = await page.locator('canvas').first().boundingBox();
  const highlightBox = await highlight.boundingBox();
  expect(canvasBox).not.toBeNull();
  expect(highlightBox).not.toBeNull();
  const heightRatio = highlightBox!.height / canvasBox!.height;
  const topRatio = (highlightBox!.y - canvasBox!.y) / canvasBox!.height;
  const bottomGapRatio =
    (canvasBox!.y +
      canvasBox!.height -
      (highlightBox!.y + highlightBox!.height)) /
    canvasBox!.height;
  // Verified layout of the fixture: the highlight band covers 38% of the
  // page height starting 25% from the top with 37% of the page below it.
  // The bounds are deliberately loose around those facts, but every bound
  // is impossible for the two degenerate shapes this repair eliminates: a
  // highlight covering the whole text page (height ratio ~0.7+) and the old
  // three-line fixture highlight covering 100% of the document's text
  // (height ratio ~0.08).
  expect(heightRatio).toBeGreaterThan(0.15);
  expect(heightRatio).toBeLessThan(0.6);
  expect(topRatio).toBeGreaterThan(0.1);
  expect(bottomGapRatio).toBeGreaterThan(0.1);
}
