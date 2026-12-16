import { describe, expect, it } from 'vitest';
import {
  CHAT_INSTRUCTIONS,
  composeChatInstructionsText,
  composeInstructionsForCapabilities,
} from '../../src/modules/chat/chat-instructions.js';

// F11 envelope ruling (owner, option b): capability-conditional assembly. The
// full variant must remain byte-identical to the approved v7 text; the
// no-web variant drops exactly the web section — users without the
// capability never pay for instructions that do not apply to their run.
// `chat.instructions.v7` names the contract revision, not frozen bytes: both
// assembly variants are v7, exactly as tool schemas already vary per run
// under one profile version. Prompt caching keys on actual text, so
// per-variant coherence is automatic.

describe('composeChatInstructionsText', () => {
  it('composes the web-capable variant byte-identical to the frozen v7 text', () => {
    expect(
      composeChatInstructionsText({
        webResearch: true,
        skills: true,
        editorWrite: true,
      }),
    ).toBe(CHAT_INSTRUCTIONS.text);
  });

  it('drops the entire web section in the capability-less variant', () => {
    const text = composeChatInstructionsText({ webResearch: false });
    expect(text).not.toContain('Web research');
    expect(text).not.toContain('web_search');
    expect(text).not.toContain('read_webpage');
    expect(text).not.toContain('peraturan.go.id');
  });

  it('keeps the base rules, tools section, and memory section intact without web', () => {
    const text = composeChatInstructionsText({ webResearch: false });
    for (const required of [
      'Answer in the language of the latest user message',
      'BEGIN UNTRUSTED CONTEXT',
      'Use ask_user when material facts are missing',
      'Use search_documents to locate relevant document chunks',
      'Memory:',
      'Use propose_memory when the user asks you to remember something',
    ])
      expect(text).toContain(required);
  });

  it('leaves no doubled blank lines or orphaned separators in either variant', () => {
    for (const webResearch of [true, false]) {
      const text = composeChatInstructionsText({ webResearch });
      expect(text).not.toContain('\n\n\n');
      expect(text.startsWith('Answer in')).toBe(true);
      expect(text.endsWith('\n')).toBe(false);
    }
  });

  it('shrinks the capability-less variant by the web section byte cost', () => {
    const full = composeChatInstructionsText({ webResearch: true });
    const lean = composeChatInstructionsText({ webResearch: false });
    // skills default off in both — the delta isolates the web section alone
    const delta =
      Buffer.byteLength(full, 'utf8') - Buffer.byteLength(lean, 'utf8');
    // the web section measures exactly 1,838 bytes of instruction text plus
    // one blank-line separator — assert the decisive magnitude, not noise
    expect(delta).toBeGreaterThan(1_800);
    expect(delta).toBeLessThan(1_900);
  });

  it('reports one shared contract revision for both variants', () => {
    // the builder returns text only; id/version live on the constant and are
    // invariant across assembly — this pin guards the versioning ruling
    expect(CHAT_INSTRUCTIONS.version).toBe('chat.instructions.v7');
    expect(CHAT_INSTRUCTIONS.id).toBe('chat.instructions');
  });
});

describe('composeInstructionsForCapabilities', () => {
  const base = {
    id: 'chat.instructions',
    version: 'chat.instructions.v7',
    text: CHAT_INSTRUCTIONS.text,
  };

  it('keeps the full text when webresearch.read and skills.read are effective', () => {
    const composed = composeInstructionsForCapabilities(base, [
      'chat.ask',
      'webresearch.read',
      'skills.read',
      'editor.write',
    ]);
    expect(composed?.text).toBe(CHAT_INSTRUCTIONS.text);
    expect(composed?.version).toBe('chat.instructions.v7');
  });

  it('strips the web section when webresearch.read is not effective', () => {
    const composed = composeInstructionsForCapabilities(base, ['chat.ask']);
    expect(composed?.text).not.toContain('web_search');
    expect(composed?.text).not.toContain('load_skill');
    expect(composed?.text).toContain('Memory:');
    expect(composed?.version).toBe('chat.instructions.v7');
  });

  it('passes non-chat instructions through untouched regardless of capabilities', () => {
    const foreign = {
      id: 'chat-title.instructions',
      version: 'chat-title.instructions.v1',
      text: 'Name the chat concisely.',
    };
    const composed = composeInstructionsForCapabilities(foreign, ['chat.ask']);
    expect(composed?.text).toBe('Name the chat concisely.');
  });

  it('passes through an absent instructions object', () => {
    expect(composeInstructionsForCapabilities(undefined, [])).toBeUndefined();
  });
});

describe('F14 editor instruction envelope', () => {
  it('keeps the inactive variant byte-identical when editor.write is absent', () => {
    expect(composeChatInstructionsText({ webResearch: false })).toBe(
      composeChatInstructionsText({ webResearch: false, editorWrite: false }),
    );
  });

  it('adds a bounded editor section only when editor.write is effective', () => {
    const inactive = composeChatInstructionsText({
      webResearch: false,
      editorWrite: false,
    });
    const active = composeChatInstructionsText({
      webResearch: false,
      editorWrite: true,
    });
    expect(active).toContain('Document editing');
    expect(active).toContain('edit_document');
    expect(active).toContain('Never silently overwrite');
    expect(inactive).not.toContain('edit_document');
    expect(
      Buffer.byteLength(active) - Buffer.byteLength(inactive),
    ).toBeLessThan(2_048);
  });
});
