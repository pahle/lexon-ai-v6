import { describe, expect, it } from 'vitest';
import { CHAT_PROFILES } from '../../src/modules/chat/chat-profiles.js';

// F19 task 9: the word_chat profile is a declarative clone of the chat
// engine — identical limits, identical reasoning enumeration, zero
// engine-level branches. Cookie-surface capabilities stay absent.
describe('word_chat run profile', () => {
  it('is registered with the same engine limits as chat', () => {
    const word = CHAT_PROFILES['word_chat'];
    const chat = CHAT_PROFILES['chat'];
    expect(word).toBeDefined();
    expect(word.id).toBe('word_chat');
    for (const key of [
      'tokenBudget',
      'maxOutputTokens',
      'maxIterations',
      'maxAttemptsPerStep',
      'maxEstimatedInputTokens',
    ] as const)
      expect(word[key]).toBe(chat[key]);
    expect(word.reasoning).toEqual(chat.reasoning);
  });

  it('excludes cookie-surface mutation capabilities', () => {
    const word = CHAT_PROFILES['word_chat'];
    expect(word.capabilities).not.toContain('chat.rename');
    expect(word.capabilities).not.toContain('chat.deadline');
    expect(word.capabilities).toContain('editor.write');
    expect(word.capabilities).toContain('documents.retrieve');
  });

  it('budgets the untrusted selection context at the adjudicated cap', () => {
    const word = CHAT_PROFILES['word_chat'];
    expect(word.contextBudgets['word-selection']).toBe(65_536);
  });
});
