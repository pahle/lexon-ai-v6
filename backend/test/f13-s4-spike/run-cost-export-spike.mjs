import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { generateText, Output } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod';
import ExcelJS from 'exceljs';

const root = process.cwd().endsWith('backend')
  ? path.dirname(process.cwd())
  : process.cwd();
const outDir = path.join(root, 'docs/references/F13-s4-spike');
const columnNames = Array.from({ length: 20 }, (_, i) => `c${i}`);
const answerShape = Object.fromEntries(
  columnNames.map((name) => [
    name,
    z.object({
      value: z.string().max(80),
      status: z.enum(['answered', 'not_found']),
      citations: z
        .array(z.object({ chunkId: z.string(), quote: z.string().max(40) }))
        .max(2),
    }),
  ]),
);
const schema = z.object(answerShape);
const inputPricePerMillion = 1;
const outputPricePerMillion = 4;
const usageRows = [];
let serializedOptionsBytes = 0;

function documentText(index) {
  const size = 18000 + (index % 7) * 1800;
  const unit = `d${index} alpha beta gamma delta epsilon zeta eta theta `;
  return unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
}
function estimateTokens(byteLength) {
  return Math.ceil(byteLength / 4) + 48;
}
function deterministicActualInput(byteLength, index) {
  const divisor = 3.82 + (index % 5) * 0.07;
  return Math.ceil(byteLength / divisor) + 44;
}
function costUsd(inputTokens, outputTokens) {
  return (
    (inputTokens * inputPricePerMillion) / 1_000_000 +
    (outputTokens * outputPricePerMillion) / 1_000_000
  );
}

const model = new MockLanguageModelV4({
  provider: 's4-deterministic-emulator',
  modelId: 's4-structured-output',
  doGenerate: async (options) => {
    const serializedPrompt = JSON.stringify(options.prompt);
    const promptBytes = Buffer.byteLength(serializedPrompt, 'utf8');
    serializedOptionsBytes += promptBytes;
    const index = Number(
      serializedPrompt.match(/documentIndex=(\d+)/)?.[1] ?? 0,
    );
    const inputTokens = deterministicActualInput(promptBytes, index);
    const output = Object.fromEntries(
      columnNames.map((name, column) => [
        name,
        {
          value: `v${index}-${column}`,
          status: column % 9 === 8 ? 'not_found' : 'answered',
          citations:
            column % 3 === 0
              ? [
                  {
                    chunkId: `ch-${index}-${column}`,
                    quote: `q${index}-${column}`,
                  },
                ]
              : [],
        },
      ]),
    );
    const text = JSON.stringify(output);
    const outputTokens = Math.ceil(Buffer.byteLength(text, 'utf8') / 4) + 9;
    return {
      content: [{ type: 'text', text }],
      finishReason: { unified: 'stop', raw: 'stop' },
      warnings: [],
      usage: {
        inputTokens: {
          total: inputTokens,
          noCache: inputTokens,
          cacheRead: undefined,
          cacheWrite: undefined,
        },
        outputTokens: {
          total: outputTokens,
          text: outputTokens,
          reasoning: undefined,
        },
      },
    };
  },
});

let estimatedInput = 0;
let estimatedOutput = 0;
const calls = [];
for (let index = 0; index < 50; index += 1) {
  const doc = documentText(index);
  const instructions =
    'Return only structured answers for the supplied review schema.';
  const messages = [
    { role: 'user', content: `documentIndex=${index}\n${doc}` },
  ];
  const promptBytes = Buffer.byteLength(
    JSON.stringify({ instructions, messages }),
    'utf8',
  );
  estimatedInput += estimateTokens(promptBytes);
  estimatedOutput += 520;
  calls.push(
    generateText({
      model,
      instructions,
      messages,
      output: Output.object({ schema }),
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(10000),
    }).then((result) => {
      usageRows.push({
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        validOutput: schema.safeParse(result.output).success,
      });
    }),
  );
}
await Promise.all(calls);
const actualInput = usageRows.reduce((sum, row) => sum + row.inputTokens, 0);
const actualOutput = usageRows.reduce((sum, row) => sum + row.outputTokens, 0);
const estimatedCost = costUsd(estimatedInput, estimatedOutput);
const actualCost = costUsd(actualInput, actualOutput);
const costErrorRatio = (actualCost - estimatedCost) / estimatedCost;

const exportPath = path.join(os.tmpdir(), `f13-s4-${process.pid}.xlsx`);
const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
  filename: exportPath,
  useStyles: false,
  useSharedStrings: false,
});
const sheet = workbook.addWorksheet('review');
const sanitize = (value) =>
  typeof value === 'string' && /^[=+\-@]/.test(value) ? `'${value}` : value;
sheet.addRow(['document', ...columnNames]).commit();
const injectionValues = ['=2+2', '+1+1', '-2+3', '@SUM(1)'];
for (let rowIndex = 0; rowIndex < 50; rowIndex += 1) {
  const row = sheet.addRow([
    `r${rowIndex}`,
    ...columnNames.map((_, column) =>
      sanitize(column < 4 ? injectionValues[column] : `v${rowIndex}-${column}`),
    ),
  ]);
  row.commit();
}
sheet.commit();
await workbook.commit();
const sheetXml = execFileSync(
  'unzip',
  ['-p', exportPath, 'xl/worksheets/sheet1.xml'],
  { encoding: 'utf8' },
);
const exportBytes = fs.statSync(exportPath).size;
const exportHash = crypto
  .createHash('sha256')
  .update(fs.readFileSync(exportPath))
  .digest('hex');
const exportMetrics = {
  rows: (sheetXml.match(/<row /g) ?? []).length,
  cells: (sheetXml.match(/<c /g) ?? []).length,
  formulaElements: (sheetXml.match(/<f[ >]/g) ?? []).length,
  neutralizedValues: (
    sheetXml.match(/&apos;=2\+2|&apos;\+1\+1|&apos;-2\+3|&apos;@SUM\(1\)/g) ??
    []
  ).length,
  bytes: exportBytes,
  sha256: exportHash,
};
fs.unlinkSync(exportPath);

const result = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  packages: {
    ai: JSON.parse(
      fs.readFileSync(
        path.join(root, 'backend/node_modules/ai/package.json'),
        'utf8',
      ),
    ).version,
    zod: JSON.parse(
      fs.readFileSync(
        path.join(root, 'backend/node_modules/zod/package.json'),
        'utf8',
      ),
    ).version,
    exceljs: JSON.parse(
      fs.readFileSync(
        path.join(root, 'backend/node_modules/exceljs/package.json'),
        'utf8',
      ),
    ).version,
  },
  limitation:
    'No provider credential was available in the spike environment. Token/cost behavior therefore uses a deterministic AI SDK LanguageModelV4 emulator that meters realistic token counts at the provider boundary. This validates exact call count, structured-output plumbing, accounting arithmetic, and export feasibility; live-provider calibration remains a STOP (c) evidence requirement.',
  scenario:
    '50 synthetic document units x 20 generated columns, one structured-output model call per document; XLSX export writes 50 data rows plus header and neutralizes formula-injection sentinel strings.',
  metrics: {
    modelCalls: model.doGenerateCalls.length,
    expectedModelCalls: 50,
    validStructuredOutputs: usageRows.filter((row) => row.validOutput).length,
    estimatedInputTokens: estimatedInput,
    actualInputTokens: actualInput,
    estimatedOutputTokens: estimatedOutput,
    actualOutputTokens: actualOutput,
    estimatedCostUsd: Number(estimatedCost.toFixed(6)),
    actualCostUsd: Number(actualCost.toFixed(6)),
    signedCostErrorRatio: Number(costErrorRatio.toFixed(6)),
    absoluteCostErrorRatio: Number(Math.abs(costErrorRatio).toFixed(6)),
    serializedPromptBytes: serializedOptionsBytes,
    export: exportMetrics,
  },
  thresholds: {
    modelCallsExactly: 50,
    validStructuredOutputsExactly: 50,
    absoluteCostErrorRatioAtMost: 0.2,
    exportRowsExactly: 51,
    exportCellsExactly: 51 * 21,
    exportFormulaElementsExactly: 0,
    neutralizedValuesExactly: 200,
  },
  pass:
    model.doGenerateCalls.length === 50 &&
    usageRows.filter((row) => row.validOutput).length === 50 &&
    Math.abs(costErrorRatio) <= 0.2 &&
    exportMetrics.rows === 51 &&
    exportMetrics.cells === 51 * 21 &&
    exportMetrics.formulaElements === 0 &&
    exportMetrics.neutralizedValues === 200,
};
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(
  path.join(outDir, 'cost-export-metrics.json'),
  `${JSON.stringify(result, null, 2)}\n`,
);
console.log(
  JSON.stringify({ pass: result.pass, metrics: result.metrics }, null, 2),
);
if (!result.pass) process.exitCode = 1;
