import type { RunProfile } from './run-contracts.js';
import {
  MEMORY_CONTEXT_BUDGET_BYTES,
  MEMORY_MATTER_CONTEXT_ID,
  MEMORY_PERSONAL_CONTEXT_ID,
} from '../memory/index.js';
import {
  SKILLS_CONTEXT_BUDGET_BYTES,
  SKILLS_CONTEXT_ID,
} from '../skills/index.js';
import { CHAT_INSTRUCTIONS } from './chat-instructions.js';
import { CHAT_TITLE_INSTRUCTIONS } from './chat-title-instructions.js';
import {
  SUBAGENT_CAPABILITIES,
  SUBAGENT_INSTRUCTIONS,
} from '../subagents/index.js';

const MODEL = 'openai/gpt-6-luna';
export const CHAT_HISTORY_CONTEXT_ID = 'chat-history';
export const PROJECT_CONTEXT_ID = 'project';
export const WORKFLOW_CONTEXT_ID = 'workflow';
export { SKILLS_CONTEXT_ID } from '../skills/index.js';
export const DOCUMENTS_CONTEXT_ID = 'documents';
export const TABULAR_CONTEXT_ID = 'tabular';
export const TABULAR_CONTEXT_BUDGET = 65_536;
export {
  MEMORY_CONTEXT_BUDGET_BYTES,
  MEMORY_MATTER_CONTEXT_ID,
  MEMORY_PERSONAL_CONTEXT_ID,
} from '../memory/index.js';
const DOCUMENTS_CONTEXT_BUDGET = 65_536;
const PROJECT_CONTEXT_BUDGET = 2_000;
const WORKFLOW_CONTEXT_BUDGET = 16_384;

export const CHAT_PROFILES = Object.freeze({
  chat: Object.freeze({
    id: 'chat',
    version: 1,
    allowedModels: [MODEL],
    defaultModel: MODEL,
    queue: 'ai-interactive',
    priority: 1,
    maxIterations: 6,
    tokenBudget: 360_448,
    maxOutputTokens: 16_384,
    maxAttemptsPerStep: 2,
    contextBudgets: {
      [CHAT_HISTORY_CONTEXT_ID]: 131_072,
      [DOCUMENTS_CONTEXT_ID]: DOCUMENTS_CONTEXT_BUDGET,
      [MEMORY_PERSONAL_CONTEXT_ID]: MEMORY_CONTEXT_BUDGET_BYTES,
      [WORKFLOW_CONTEXT_ID]: WORKFLOW_CONTEXT_BUDGET,
      [SKILLS_CONTEXT_ID]: SKILLS_CONTEXT_BUDGET_BYTES,
    },
    capabilities: [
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
    ],
    instructions: CHAT_INSTRUCTIONS,
    reasoning: {
      allowed: ['high', 'max'],
      default: 'high',
      outputLimits: { high: 16_384, max: 32_768 },
      runBudgets: { high: 360_448, max: 393_216 },
    },
    maxEstimatedInputTokens: 163_840,
    childBounds: { maxDepth: 1, tokenBudget: 900_000 },
  } satisfies RunProfile),
  // F6 §9: identical engines/tools/limits to `chat` plus the `project`
  // context entry — the registry selects it purely by contextBudgets, so the
  // engine keeps zero project branches. Only project-bound chats may run it
  // (capability gate); standalone chats stay on `chat`.
  'project-chat': Object.freeze({
    id: 'project-chat',
    version: 1,
    allowedModels: [MODEL],
    defaultModel: MODEL,
    queue: 'ai-interactive',
    priority: 1,
    maxIterations: 6,
    tokenBudget: 360_448,
    maxOutputTokens: 16_384,
    maxAttemptsPerStep: 2,
    contextBudgets: {
      [CHAT_HISTORY_CONTEXT_ID]: 131_072,
      [PROJECT_CONTEXT_ID]: PROJECT_CONTEXT_BUDGET,
      [DOCUMENTS_CONTEXT_ID]: DOCUMENTS_CONTEXT_BUDGET,
      [MEMORY_MATTER_CONTEXT_ID]: MEMORY_CONTEXT_BUDGET_BYTES,
      [MEMORY_PERSONAL_CONTEXT_ID]: MEMORY_CONTEXT_BUDGET_BYTES,
      [WORKFLOW_CONTEXT_ID]: WORKFLOW_CONTEXT_BUDGET,
      [SKILLS_CONTEXT_ID]: SKILLS_CONTEXT_BUDGET_BYTES,
    },
    capabilities: [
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
    ],
    instructions: CHAT_INSTRUCTIONS,
    reasoning: {
      allowed: ['high', 'max'],
      default: 'high',
      outputLimits: { high: 16_384, max: 32_768 },
      runBudgets: { high: 360_448, max: 393_216 },
    },
    maxEstimatedInputTokens: 163_840,
    childBounds: { maxDepth: 1, tokenBudget: 900_000 },
  } satisfies RunProfile),
  // F19 task 9 (spec §4.7): identical engine/tools/limits to `chat` — the
  // registry selects purely by profile id and the engine keeps zero word
  // branches. Differences are declarative only: the untrusted word selection
  // context entry replaces web-only concerns, cookie-surface capabilities
  // (rename/deadline — web chat mutations) are absent, and reasoning controls
  // reuse the existing run-profile enumeration unchanged.
  word_chat: Object.freeze({
    id: 'word_chat',
    version: 1,
    allowedModels: [MODEL],
    defaultModel: MODEL,
    queue: 'ai-interactive',
    priority: 1,
    maxIterations: 6,
    tokenBudget: 360_448,
    maxOutputTokens: 16_384,
    maxAttemptsPerStep: 2,
    contextBudgets: {
      [CHAT_HISTORY_CONTEXT_ID]: 131_072,
      [DOCUMENTS_CONTEXT_ID]: DOCUMENTS_CONTEXT_BUDGET,
      [MEMORY_PERSONAL_CONTEXT_ID]: MEMORY_CONTEXT_BUDGET_BYTES,
      [SKILLS_CONTEXT_ID]: SKILLS_CONTEXT_BUDGET_BYTES,
      // Untrusted nonce-fenced selection + neighboring context — the
      // adjudicated 64 KiB serialized cap, budgeted explicitly.
      'word-selection': 65_536,
    },
    capabilities: [
      'chat.ask',
      'documents.retrieve',
      'memory.propose',
      'workflows.read',
      'webresearch.read',
      'skills.read',
      'editor.write',
      'word.insertion',
    ],
    instructions: CHAT_INSTRUCTIONS,
    reasoning: {
      allowed: ['high', 'max'],
      default: 'high',
      outputLimits: { high: 16_384, max: 32_768 },
      runBudgets: { high: 360_448, max: 393_216 },
    },
    maxEstimatedInputTokens: 163_840,
    childBounds: { maxDepth: 1, tokenBudget: 900_000 },
  } satisfies RunProfile),
  // F13: identical engine/tools/limits to `chat` plus the `tabular` context
  // entry and the feature-gated `tabular.read` capability — the registry
  // selects purely by contextBudgets/capabilities, keeping the core engine
  // free of F13 branches. Only review-bound chats may run it.
  'tabular-chat': Object.freeze({
    id: 'tabular-chat',
    version: 1,
    allowedModels: [MODEL],
    defaultModel: MODEL,
    queue: 'ai-interactive',
    priority: 1,
    maxIterations: 6,
    tokenBudget: 360_448,
    maxOutputTokens: 16_384,
    maxAttemptsPerStep: 2,
    contextBudgets: {
      [CHAT_HISTORY_CONTEXT_ID]: 131_072,
      [DOCUMENTS_CONTEXT_ID]: DOCUMENTS_CONTEXT_BUDGET,
      [MEMORY_PERSONAL_CONTEXT_ID]: MEMORY_CONTEXT_BUDGET_BYTES,
      [WORKFLOW_CONTEXT_ID]: WORKFLOW_CONTEXT_BUDGET,
      [SKILLS_CONTEXT_ID]: SKILLS_CONTEXT_BUDGET_BYTES,
      [TABULAR_CONTEXT_ID]: TABULAR_CONTEXT_BUDGET,
    },
    capabilities: [
      'chat.ask',
      'chat.deadline',
      'chat.rename',
      'documents.retrieve',
      'memory.propose',
      'workflows.read',
      'webresearch.read',
      'subagents.delegate',
      'skills.read',
      'tabular.read',
    ],
    instructions: CHAT_INSTRUCTIONS,
    reasoning: {
      allowed: ['high', 'max'],
      default: 'high',
      outputLimits: { high: 16_384, max: 32_768 },
      runBudgets: { high: 360_448, max: 393_216 },
    },
    maxEstimatedInputTokens: 163_840,
    childBounds: { maxDepth: 1, tokenBudget: 900_000 },
  } satisfies RunProfile),
  subagent: Object.freeze({
    id: 'subagent',
    version: 1,
    allowedModels: [MODEL],
    defaultModel: MODEL,
    queue: 'ai-interactive',
    priority: 2,
    maxIterations: 35,
    tokenBudget: 900_000,
    maxOutputTokens: 16_384,
    maxAttemptsPerStep: 2,
    contextBudgets: {
      [DOCUMENTS_CONTEXT_ID]: DOCUMENTS_CONTEXT_BUDGET,
      [WORKFLOW_CONTEXT_ID]: WORKFLOW_CONTEXT_BUDGET,
    },
    capabilities: [...SUBAGENT_CAPABILITIES],
    instructions: SUBAGENT_INSTRUCTIONS,
    reasoning: {
      allowed: ['low', 'medium', 'high', 'max'],
      default: 'medium',
      outputLimits: {
        low: 4_096,
        medium: 8_192,
        high: 16_384,
        max: 32_768,
      },
      runBudgets: {
        low: 150_000,
        medium: 400_000,
        high: 900_000,
        max: 900_000,
      },
    },
    maxEstimatedInputTokens: 163_840,
  } satisfies RunProfile),
  title: Object.freeze({
    id: 'chat-title',
    version: 1,
    allowedModels: [MODEL],
    defaultModel: MODEL,
    queue: 'ai-batch',
    priority: 5,
    maxIterations: 1,
    tokenBudget: 16_384,
    maxOutputTokens: 512,
    maxAttemptsPerStep: 2,
    contextBudgets: {},
    capabilities: [],
    instructions: CHAT_TITLE_INSTRUCTIONS,
    reasoning: {
      allowed: ['none'],
      default: 'none',
      outputLimits: { none: 512 },
      runBudgets: { none: 16_384 },
    },
  } satisfies RunProfile),
});

export const PRODUCTION_CHAT_PROFILES: readonly RunProfile[] = Object.freeze([
  CHAT_PROFILES.chat,
  CHAT_PROFILES['project-chat'],
  // F19: word_chat is a first-class production profile — the add-in typed
  // input adapter selects it by id through the single run engine.
  CHAT_PROFILES.word_chat,
  CHAT_PROFILES['tabular-chat'],
  CHAT_PROFILES.subagent,
  CHAT_PROFILES.title,
]);
