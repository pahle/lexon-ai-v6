import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const source = readFileSync(
  resolve(root, 'backend/test/e2e/brand-visual-citations.spec.ts'),
  'utf8',
);

function functionBody(name) {
  const start = source.indexOf(`async function ${name}`);
  assert.notEqual(start, -1, `${name} exists`);
  const next = source.indexOf('\nasync function ', start + 1);
  const end = next === -1 ? source.indexOf('\ntest(', start) : next;
  assert.notEqual(end, -1, `${name} ends`);
  return source.slice(start, end);
}

test('r22 citation captures wait for the answer run to reach a terminal state', () => {
  assert.match(source, /async function waitChatRunTerminal\(chatId: string\)/);
  assert.match(
    source,
    /status IN \('completed', 'failed', 'cancelled'\)/,
    'the terminal predicate is the durable run status, not a sleep or first streamed part',
  );
  assert.match(
    functionBody('sendPrompt'),
    /await waitChatRunTerminal\(chatId\)/,
    'sendPrompt resolves only after the answer is terminal',
  );
  assert.match(
    functionBody('openChat'),
    /await waitChatRunTerminal\(chatId\)/,
    'opening a capture chat re-proves terminal state before rendering it',
  );
});

test('r22 citation fixtures reuse deterministic visible names across capture runs', () => {
  assert.doesNotMatch(
    source,
    /Visual citations \$\{unique\}|visual-agreement-\$\{unique\}|visual-scan-\$\{unique\}/,
    'visible first-test fixture names must not embed run-unique suffixes',
  );
  for (const fixed of [
    "'Visual citations'",
    "'visual-agreement.pdf'",
    "'visual-scan.pdf'",
    "'visual-zero@example.test'",
    "'Visual Zero'",
    "'visual-zero'",
    "'Visual zero'",
  ])
    assert.ok(source.includes(fixed), `fixed visible fixture ${fixed}`);
  assert.match(
    source,
    /sharedWorld\(page, 'citations'/,
    'the citation world is built once per long-lived capture stack',
  );
  assert.match(
    source,
    /sharedWorld\(page, 'citation-zero'/,
    'the zero-coverage world is built once per long-lived capture stack',
  );
});

test('reused citation worlds navigate before themed captures', () => {
  const citationStart = source.search(
    /= await citationWorld\(page, playwright(?:, test\.info\(\))?\)/,
  );
  assert.notEqual(citationStart, -1, 'citation world is opened in the test');
  const citationSetup = source.slice(
    citationStart,
    source.indexOf("await captureBrandViews(page, 'chat-search-activity'"),
  );
  assert.match(
    citationSetup,
    /await gotoWorkspace\(page, 'Dewi'\)/,
    'a reused citation world still leaves about:blank before applyTheme runs',
  );
  const zeroSetup = source.slice(
    source.indexOf('= await zeroCoverageWorld(page);'),
    source.indexOf(
      "await captureBrandViews(page, 'chat-search-activity-zero-coverage'",
    ),
  );
  assert.match(
    zeroSetup,
    /await gotoWorkspace\(page, 'Visual'\)/,
    'a reused zero-coverage world still leaves about:blank before applyTheme runs',
  );
});
