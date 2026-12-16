// Public surface of the subagents module — cross-module consumers import from
// here only (the domain-public boundary rule).
export { SUBAGENT_INSTRUCTIONS } from './subagent-instructions.js';
export { SUBAGENT_CAPABILITIES } from './subagent-capabilities.js';
export {
  configureDelegateSubagentTool,
  createDelegateSubagentTool,
  type SubagentRunStarter,
} from './delegate-subagent-tool.js';
export { createDelegateSubagentTerminalHook } from './subagent-terminal.js';
export { projectSubagentRunStreams } from './subagent-stream-projector.js';
export {
  SubagentWebBudgets,
  subagentWebBudgetKeys,
  type SubagentWebBudgetConsumeInput,
  type SubagentWebBudgetOutcome,
  type SubagentWebBudgetsLike,
} from './web-budgets.js';
