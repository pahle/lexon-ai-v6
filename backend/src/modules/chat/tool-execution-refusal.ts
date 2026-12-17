/** Expected domain refusal raised by a transactional tool after approval.
 * The engine persists `refusal` as the failed operation result so the model
 * can continue with safe, content-free feedback; unexpected infrastructure
 * errors must use ordinary errors instead. */
export class ToolExecutionRefusalError extends Error {
  readonly refusal: { readonly refused: string };

  constructor(code: string) {
    if (!/^[a-z0-9][a-z0-9_]{0,63}$/.test(code))
      throw new Error('Invalid tool execution refusal code');
    super(code);
    this.name = 'ToolExecutionRefusalError';
    this.refusal = { refused: code };
  }
}
