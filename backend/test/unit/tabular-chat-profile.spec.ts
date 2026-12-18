import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  CHAT_PROFILES,
  PRODUCTION_CHAT_PROFILES,
  TABULAR_CONTEXT_ID,
} from '../../src/modules/chat/chat-profiles.js';

describe('tabular-chat run profile registration', () => {
  it('registers a frozen tabular-chat profile mirroring chat with the tabular context and capability', () => {
    const profile = CHAT_PROFILES['tabular-chat'];
    expect(profile.id).toBe('tabular-chat');
    expect(profile.capabilities).toContain('tabular.read');
    expect(profile.contextBudgets[TABULAR_CONTEXT_ID]).toBeGreaterThan(0);
    expect(PRODUCTION_CHAT_PROFILES.map((entry) => entry.id)).toContain(
      'tabular-chat',
    );
    expect(Object.isFrozen(profile)).toBe(true);
    // Identical engine shape to chat apart from the tabular additions.
    const chat = CHAT_PROFILES.chat;
    expect(profile.tokenBudget).toBe(chat.tokenBudget);
    expect(profile.maxIterations).toBe(chat.maxIterations);
    expect(profile.queue).toBe(chat.queue);
    expect(profile.instructions).toBe(chat.instructions);
  });

  it('keeps the core engine free of tabular feature branches', () => {
    const engineFiles = [
      'step-executor.ts',
      'step-coordinator.ts',
      'run.service.ts',
      'run-registry.ts',
    ];
    for (const file of engineFiles) {
      const text = readFileSync(
        join(__dirname, '../../src/modules/chat', file),
        'utf8',
      );
      expect(text).not.toContain('tabular');
    }
  });

  it('keeps tabular wiring out of the engine directory scan beyond registered providers', () => {
    const chatFiles = readdirSync(join(__dirname, '../../src/modules/chat'));
    const offenders = chatFiles.filter(
      (file) => file.includes('tabular') && file.endsWith('.ts'),
    );
    expect(offenders).toEqual([]);
  });
});
