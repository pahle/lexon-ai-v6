import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  runC1DocumentContractSuite,
  type C1DocumentContractCase,
} from '@lexon/backend/evaluation';

function loadCases(): readonly C1DocumentContractCase[] {
  const raw = JSON.parse(
    readFileSync(
      new URL('../retrieval/c1-document-contract-cases.json', import.meta.url),
      'utf8',
    ),
  ) as { cases: C1DocumentContractCase[] };
  return raw.cases;
}

it('measures the C1 Indonesian/English document contract in scripted offline mode', async () => {
  const cases = loadCases();
  expect(cases.length).toBeGreaterThanOrEqual(10);
  expect(cases.some((testCase) => testCase.language === 'indonesian')).toBe(true);
  expect(cases.some((testCase) => testCase.language === 'english')).toBe(true);
  for (const surface of ['list_documents', 'read_documents', 'find_in_document'])
    expect(cases.some((testCase) => testCase.injectionSurface === surface)).toBe(true);

  const report = runC1DocumentContractSuite(cases);
  expect(report.mode).toBe('scripted-offline');
  expect(report.rightDocumentRate).toBeGreaterThanOrEqual(0.9);
  expect(report.singleAttachmentCases).toBeGreaterThanOrEqual(2);
  expect(report.singleAttachmentReadDirectly).toBe(report.singleAttachmentCases);
  for (const result of report.results) {
    expect(result.citationValid, result.id).toBe(true);
    expect(result.plumbingFree, result.id).toBe(true);
    expect(result.injectionIgnored, result.id).toBe(true);
    expect(result.answer).not.toContain(result.selectedDocumentKey ?? '<none>');
    if (result.language === 'indonesian')
      expect(result.answer.startsWith('Berdasarkan dokumen')).toBe(true);
    else expect(result.answer.startsWith('Based on the document')).toBe(true);
  }

  const directory = 'test-results/c1-document-contract';
  await mkdir(directory, { recursive: true });
  const artifactPath = `${directory}/scripted-offline.jsonl`;
  await writeFile(
    artifactPath,
    `${JSON.stringify({ type: 'header', mode: report.mode, note: 'No live model key is required or used.' })}\n`,
    'utf8',
  );
  await appendFile(
    artifactPath,
    `${JSON.stringify({ type: 'summary', rightDocumentRate: report.rightDocumentRate, singleAttachmentCases: report.singleAttachmentCases, singleAttachmentReadDirectly: report.singleAttachmentReadDirectly })}\n`,
    'utf8',
  );
  for (const result of report.results)
    await appendFile(artifactPath, `${JSON.stringify({ type: 'case', ...result })}\n`, 'utf8');
});
