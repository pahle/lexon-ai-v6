import { ProposeMemoryToolInputSchema } from '@lexon/contracts';
import type { TransactionalWriteToolDefinition } from '../chat/index.js';
import { MemoryProposalService } from './memory-proposal.service.js';

const proposals = new MemoryProposalService();

/** F9 S8 approval-gated transactional memory write. Validation happens while
 * the proposal row is being committed; execution repeats every authorization
 * and scope predicate inside the resume transaction immediately before the
 * write. Its result deliberately contains no content or reason echo. */
export const proposeMemoryTool: TransactionalWriteToolDefinition = {
  kind: 'write',
  id: 'propose_memory',
  version: 1,
  inputSchema: ProposeMemoryToolInputSchema,
  pauseKind: 'approval',
  timeoutMs: 5_000,
  maxInputBytes: 4_096,
  maxResultBytes: 1_024,
  capabilities: ['memory.propose'],
  maxPerRun: 2,
  idempotency: { mode: 'transactional' },
  async validateProposal(args, context) {
    return proposals.validateProposal(context.tenant, context.runId, args);
  },
  async execute(input, context) {
    return proposals.applyProposal(context.tenant, context.runId, input);
  },
};
