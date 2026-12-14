import type { RunProfile } from './run-contracts.js';
import {
  MEMORY_CONTEXT_BUDGET_BYTES,
  MEMORY_MATTER_CONTEXT_ID,
  MEMORY_PERSONAL_CONTEXT_ID,
} from '../memory/index.js';
import { CHAT_INSTRUCTIONS } from './chat-instructions.js';
import { CHAT_TITLE_INSTRUCTIONS } from './chat-title-instructions.js';

const MODEL = 'openai/gpt-6-luna';
export const CHAT_HISTORY_CONTEXT_ID = 'chat-history';
export const PROJECT_CONTEXT_ID = 'project';
export const WORKFLOW_CONTEXT_ID = 'workflow';
export const SKILLS_CONTEXT_ID = 'skills';
export const DOCUMENTS_CONTEXT_ID = 'documents';
export {
  MEMORY_CONTEXT_BUDGET_BYTES,
  MEMORY_MATTER_CONTEXT_ID,
  MEMORY_PERSONAL_CONTEXT_ID,
} from '../memory/index.js';
const DOCUMENTS_CONTEXT_BUDGET = 65_536;
const PROJECT_CONTEXT_BUDGET = 2_000;
const WORKFLOW_CONTEXT_BUDGET = 16_384;
// F21 S5: Tier-1 catalog plus up to 4 explicit skill attachments share one
// provider budget; zero emission when nothing is enabled or attached.
const SKILLS_CONTEXT_BUDGET = 24_000;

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
      [SKILLS_CONTEXT_ID]: SKILLS_CONTEXT_BUDGET,
    },
    capabilities: [
      'chat.ask',
      'chat.deadline',
      'chat.rename',
      'documents.retrieve',
      'memory.propose',
      'workflows.read',
      'webresearch.read',
      'skills.read',
    ],
    instructions: CHAT_INSTRUCTIONS,
    reasoning: {
      allowed: ['high', 'max'],
      default: 'high',
      outputLimits: { high: 16_384, max: 32_768 },
      runBudgets: { high: 360_448, max: 393_216 },
    },
    maxEstimatedInputTokens: 163_840,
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
      [SKILLS_CONTEXT_ID]: SKILLS_CONTEXT_BUDGET,
    },
    capabilities: [
      'chat.ask',
      'chat.deadline',
      'chat.rename',
      'documents.retrieve',
      'memory.propose',
      'workflows.read',
      'webresearch.read',
      'skills.read',
    ],
    instructions: CHAT_INSTRUCTIONS,
    reasoning: {
      allowed: ['high', 'max'],
      default: 'high',
      outputLimits: { high: 16_384, max: 32_768 },
      runBudgets: { high: 360_448, max: 393_216 },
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
  CHAT_PROFILES.title,
]);
