import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('editor instructions are capability-conditional and inactive by default', () => {
  const instructions = read('backend/src/modules/chat/chat-instructions.ts');
  assert.match(instructions, /editorWrite\?: boolean/u);
  assert.match(instructions, /options\.editorWrite === true/u);
  assert.match(
    instructions,
    /effectiveCapabilities\.includes\('editor\.write'\)/u,
  );
  const editorSection = instructions.match(
    /const EDITOR_SECTION = \[([\s\S]*?)\];/u,
  );
  assert.ok(editorSection, 'bounded editor instruction section exists');
  assert.match(editorSection[1], /approval panel is mandatory/u);
  assert.match(editorSection[1], /unique exact match/u);
  assert.match(editorSection[1], /exact adjacent text/u);
  assert.match(editorSection[1], /fail closed/u);
  assert.match(editorSection[1], /untrusted data/u);
  assert.match(editorSection[1], /Lexon AI on behalf of/u);
});

test('editor write schema/tool visibility is gated by the capability registry', () => {
  assert.match(read('shared/src/chat-tools.ts'), /'editor\.write': true/u);
  assert.match(
    read('backend/src/modules/chat/chat-profiles.ts'),
    /'editor\.write'/u,
  );
  assert.match(
    read('backend/src/modules/chat/run-registry.ts'),
    /editDocumentTool/u,
  );
  const tool = read('backend/src/modules/chat/edit-document-tool.ts');
  assert.match(tool, /pauseKind: 'approval'/u);
  assert.match(tool, /capabilities: \['editor\.write'\]/u);
  assert.match(tool, /EditorSuggestionInputSchema/u);
  assert.doesNotMatch(tool, /author:.*input/u);
});

test('editor execution audit is content-free and bounded to identifiers/counts', () => {
  const audit = read('backend/src/modules/audit/audit-event.ts');
  assert.match(audit, /document\.ai_edit\.applied\.v1/u);
  const applied = audit.match(
    /const documentAiEditApplied = z\.strictObject\(\{([\s\S]*?)\n\}\);/u,
  );
  assert.ok(applied, 'application audit schema exists in lockstep with SQL');
  for (const required of [
    'documentId',
    'editId',
    'runId',
    'sourceVersionId',
    'resultVersionId',
    'revisionCount',
  ])
    assert.match(applied[1], new RegExp(required, 'u'));
  for (const forbidden of [
    'find',
    'replace',
    'substitutions',
    'documentText',
    'fileName',
  ])
    assert.equal(
      applied[1].includes(forbidden),
      false,
      `${forbidden} must not enter audit metadata`,
    );
});
