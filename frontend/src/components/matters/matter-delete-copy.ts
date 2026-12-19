export function matterDeleteDescription(input: {
  readonly name: string;
  readonly chatCount: number;
  readonly legalHoldActive?: boolean;
}) {
  const chats = `${input.chatCount} ${input.chatCount === 1 ? 'chat' : 'chats'}`;
  const legalHold =
    input.legalHoldActive === true
      ? 'A legal hold is active on this matter or one of its documents. Lift the hold before deleting it.'
      : 'Deletion is blocked while a legal hold is active on the matter or any of its documents.';
  return `“${input.name}” and its ${chats} will be permanently deleted for everyone. Every document, folder, and document version in the matter will also be permanently deleted. ${legalHold} This cannot be undone.`;
}
