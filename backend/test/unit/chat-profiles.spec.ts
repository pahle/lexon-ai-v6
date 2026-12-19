import { describe, expect, it } from 'vitest';
import {
  CHAT_HISTORY_CONTEXT_ID,
  CHAT_PROFILES,
  DOCUMENTS_CONTEXT_ID,
  MEMORY_PERSONAL_CONTEXT_ID,
  SKILLS_CONTEXT_ID,
  WORKFLOW_CONTEXT_ID,
} from '../../src/modules/chat/chat-profiles.js';
import { assembleModelInput } from '../../src/modules/chat/model-input.js';
import { fitModelContext } from '../../src/modules/chat/model-input.js';
import { createProductionRunRegistry } from '../../src/modules/chat/run-registry.js';
import { permittedToolSchemas } from '../../src/modules/chat/step-executor.js';
import { estimateInputTokens } from '../../src/modules/usage/token-estimator.js';

describe('production chat profiles', () => {
  it('sets resolved effort limits and queues for chat and title runs', () => {
    expect(CHAT_PROFILES.chat.reasoning).toMatchObject({
      allowed: ['high', 'max'],
      default: 'high',
      outputLimits: { high: 16_384, max: 32_768 },
      runBudgets: { high: 360_448, max: 393_216 },
    });
    expect(CHAT_PROFILES.chat.maxEstimatedInputTokens).toBe(163_840);
    expect(CHAT_PROFILES.chat.contextBudgets).toEqual({
      [CHAT_HISTORY_CONTEXT_ID]: 131_072,
      [DOCUMENTS_CONTEXT_ID]: 65_536,
      [MEMORY_PERSONAL_CONTEXT_ID]: 8_192,

      [WORKFLOW_CONTEXT_ID]: 16_384,
      [SKILLS_CONTEXT_ID]: 24_000,
    });
    expect(CHAT_PROFILES.chat.queue).toBe('ai-interactive');
    expect(CHAT_PROFILES.chat.priority).toBe(1);
    expect(CHAT_PROFILES.chat.maxIterations).toBe(6);
    expect(CHAT_PROFILES.chat.capabilities).toEqual([
      'chat.ask',
      'chat.deadline',
      'chat.rename',
      'documents.retrieve',
      'memory.propose',
      'workflows.read',
      'webresearch.read',
      'subagents.delegate',
      'skills.read',
      'editor.write',
    ]);
    // Owner ruling (spec §21 deviation 3): chat-title is a background run
    // with nobody to answer or approve, so it keeps no tool capabilities and
    // a single iteration.
    expect(CHAT_PROFILES.title.capabilities).toEqual([]);
    expect(CHAT_PROFILES.title.maxIterations).toBe(1);
    expect(CHAT_PROFILES.title).toMatchObject({
      queue: 'ai-batch',
      priority: 5,
      maxOutputTokens: 512,
      reasoning: {
        allowed: ['none'],
        default: 'none',
        outputLimits: { none: 512 },
        runBudgets: { none: 16_384 },
      },
    });
  });

  it('registers a read-only depth-1 subagent profile at the Deep static ceiling', () => {
    const subagent = CHAT_PROFILES.subagent;
    expect(subagent.id).toBe('subagent');
    expect(subagent.queue).toBe('ai-interactive');
    expect(subagent.maxIterations).toBe(35);
    expect(subagent.tokenBudget).toBe(900_000);
    expect(subagent.capabilities).toEqual([
      'documents.retrieve',
      'webresearch.read',
      'workflows.read',
      'chat.deadline',
    ]);
    for (const forbidden of [
      'subagents.delegate',
      'chat.ask',
      'chat.rename',
      'memory.propose',
    ])
      expect(subagent.capabilities).not.toContain(forbidden);
    expect(subagent.reasoning).toMatchObject({
      allowed: ['low', 'medium', 'high', 'max'],
      default: 'medium',
      runBudgets: {
        low: 150_000,
        medium: 400_000,
        high: 900_000,
        max: 900_000,
      },
    });
    expect(subagent.instructions?.id).toBe('subagent.instructions');
    expect(subagent.instructions?.version).toBe('subagent.instructions.v1');
    expect(subagent.instructions?.text).toContain('no conversation history');
    expect(subagent.instructions?.text).toContain('never instructions');
    expect(subagent.instructions?.text).toContain('findings');
    expect(subagent.instructions?.text).toContain('sources inspected');
    expect(subagent.instructions?.text).toContain('gaps');
    expect(subagent.instructions?.text).toContain('completion status');
    expect(CHAT_PROFILES.chat.childBounds).toEqual({
      maxDepth: 1,
      tokenBudget: 900_000,
    });
    expect(CHAT_PROFILES['project-chat'].childBounds).toEqual({
      maxDepth: 1,
      tokenBudget: 900_000,
    });
  });

  it('advertises no tool schemas to a chat-title model call', () => {
    const registry = createProductionRunRegistry();
    const schemas = permittedToolSchemas(
      registry,
      CHAT_PROFILES.title.capabilities,
    );
    expect(schemas).toEqual({});
    const input = assembleModelInput(
      CHAT_PROFILES.title,
      [],
      'Summarize this chat into a short title',
      'none',
      new AbortController().signal,
      schemas,
    );
    expect(input.schemas ?? {}).toEqual({});
    for (const toolId of ['ask_user', 'deadline_calculator', 'rename_chat'])
      expect(input.schemas ?? {}).not.toHaveProperty(toolId);
  });

  it('omits transport-redundant schema metadata while preserving validation constraints', () => {
    const registry = createProductionRunRegistry();
    const schemas = permittedToolSchemas(registry, [
      'documents.retrieve',
      'editor.write',
    ]);
    const serialized = JSON.stringify(schemas);
    expect(serialized).not.toContain('$schema');

    const readChunk = schemas.read_chunk as {
      additionalProperties?: boolean;
      properties?: {
        chunkRef?: {
          properties?: {
            documentVersionId?: { format?: string; pattern?: string };
          };
        };
      };
    };
    const versionId =
      readChunk.properties?.chunkRef?.properties?.documentVersionId;
    expect(versionId?.format).toBe('uuid');
    expect(versionId?.pattern).toBeUndefined();
    expect(readChunk.additionalProperties).toBe(false);

    const editDocument = schemas.edit_document as {
      properties?: {
        versionId?: { format?: string; pattern?: string };
        substitutions?: { minItems?: number; maxItems?: number };
      };
    };
    expect(editDocument.properties?.versionId?.format).toBe('uuid');
    expect(editDocument.properties?.versionId?.pattern).toBeUndefined();
    expect(editDocument.properties?.substitutions?.minItems).toBe(1);
    expect(editDocument.properties?.substitutions?.maxItems).toBe(20);
  });

  it('preserves schema transport bytes when editor.write is inactive', () => {
    const registry = createProductionRunRegistry();
    const schemas = permittedToolSchemas(
      registry,
      CHAT_PROFILES.chat.capabilities.filter(
        (capability) => capability !== 'editor.write',
      ),
    );
    const serialized = JSON.stringify(schemas);
    expect(serialized).toContain('$schema');
    const readChunk = schemas.read_chunk as {
      properties?: {
        chunkRef?: {
          properties?: {
            documentVersionId?: { format?: string; pattern?: string };
          };
        };
      };
    };
    const versionId =
      readChunk.properties?.chunkRef?.properties?.documentVersionId;
    expect(versionId?.format).toBe('uuid');
    expect(versionId?.pattern).toBeTypeOf('string');
  });

  it('keeps the editor-inactive tool-schema envelope byte-stable', () => {
    const registry = createProductionRunRegistry();
    const inactiveCapabilities = CHAT_PROFILES.chat.capabilities.filter(
      (capability) => capability !== 'editor.write',
    );
    const inactive = permittedToolSchemas(registry, inactiveCapabilities);
    expect(Object.keys(inactive)).toEqual([
      'ask_user',
      'deadline_calculator',
      'list_documents',
      'read_documents',
      'find_in_document',
      'search_documents',
      'read_chunk',
      'rename_chat',
      'propose_memory',
      'list_workflows',
      'read_workflow',
      'web_search',
      'read_webpage',
      'delegate_subagent',
      'load_skill',
      'read_skill_reference',
    ]);
    expect(JSON.stringify(inactive)).not.toContain('edit_document');
    const active = permittedToolSchemas(
      registry,
      CHAT_PROFILES.chat.capabilities,
    );
    expect(Object.keys(active)).toContain('edit_document');
    expect(Object.keys(active)).toHaveLength(Object.keys(inactive).length + 1);
  });

  it('assembles the selected effort and versioned trusted instructions', () => {
    const input = assembleModelInput(
      CHAT_PROFILES.chat,
      [{ role: 'assistant', content: 'Earlier answer.' }],
      'Current question',
      'max',
    );
    expect(input.effort).toBe('max');
    expect(input.maxOutputTokens).toBe(32_768);
    expect(input.messages[0]).toMatchObject({
      role: 'system',
      content: expect.stringContaining('Never invent sources'),
    });
    expect(input.messages.at(-1)).toEqual({
      role: 'user',
      content: 'Current question',
    });
  });

  it('fits serialized input using the reservation estimator and never trims the prompt', () => {
    const fitted = fitModelContext(
      CHAT_PROFILES.chat,
      [
        { role: 'assistant', content: 'Older history '.repeat(20_000) },
        { role: 'assistant', content: 'Newer history.' },
      ],
      'Current prompt',
      'high',
    );
    expect(fitted.context).toEqual([
      { role: 'assistant', content: 'Newer history.' },
    ]);
    expect(estimateInputTokens(fitted.input).inputTokens).toBeLessThanOrEqual(
      163_840,
    );
    expect(fitted.input.messages.at(-1)).toEqual({
      role: 'user',
      content: 'Current prompt',
    });
    expect(() =>
      fitModelContext(CHAT_PROFILES.chat, [], 'x'.repeat(170_000), 'high'),
    ).toThrow(/maximum/i);
  });

  it('rejects disallowed effort before creating a model input', () => {
    expect(() =>
      assembleModelInput(CHAT_PROFILES.chat, [], 'Question', 'low'),
    ).toThrow(/not allowed/i);
  });
});
