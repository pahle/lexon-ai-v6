import {
  useCommentDraftRequest,
  useDocxEditor,
  useEditorCommand,
} from '@docx-editor.dev/react';
import { useReview } from '@docx-editor.dev/pro/react';
import { MessageSquareIcon } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { Button } from '@/components/ui/button';

interface CommentItemLike {
  readonly key: string;
  readonly id?: string;
  readonly parentId?: string;
  readonly parentRevisionId?: string;
  readonly replyIds?: readonly string[];
  readonly kind: string;
  readonly author?: string;
  readonly text?: string;
  readonly resolved?: boolean;
}

export function CommentsPane() {
  const review = useReview({ pairReplacements: false });
  const editor = useDocxEditor();
  const addComment = useEditorCommand('review.addComment');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [newCommentOpen, setNewCommentOpen] = useState(false);
  const [newComment, setNewComment] = useState('');
  const selectionPin = useRef<unknown | null>(null);

  const releaseSelectionPin = useCallback(() => {
    if (selectionPin.current !== null) {
      editor?.releaseSelection(selectionPin.current as never);
      selectionPin.current = null;
    }
  }, [editor]);

  function closeNewComment() {
    releaseSelectionPin();
    setNewCommentOpen(false);
    setNewComment('');
  }

  useCommentDraftRequest(() => {
    selectionPin.current = editor?.retainSelection() ?? null;
    setNewCommentOpen(true);
  });
  useEffect(() => releaseSelectionPin, [releaseSelectionPin]);
  const allComments = review.items.filter(
    (item) => (item as CommentItemLike).kind === 'comment',
  ) as readonly CommentItemLike[];
  const commentIdentities = new Set(
    allComments.flatMap((item) =>
      item.id && item.id !== item.key ? [item.id, item.key] : [item.key],
    ),
  );
  const isReply = (item: CommentItemLike) =>
    (item.parentId !== undefined && commentIdentities.has(item.parentId)) ||
    (item.parentRevisionId !== undefined &&
      review.items.some(
        (candidate) =>
          (candidate as CommentItemLike).id === item.parentRevisionId ||
          (candidate as CommentItemLike).key === item.parentRevisionId,
      ));
  const comments = allComments.filter((item) => !isReply(item));
  const commentByIdentity = new Map(
    allComments.flatMap((item) =>
      item.id && item.id !== item.key
        ? [[item.id, item] as const, [item.key, item] as const]
        : [[item.key, item] as const],
    ),
  );
  const repliesFor = (thread: CommentItemLike) => {
    if (thread.replyIds && thread.replyIds.length > 0)
      return thread.replyIds
        .map((id) => commentByIdentity.get(id))
        .filter((item): item is CommentItemLike => item !== undefined);
    const rootKeys = new Set(
      thread.id && thread.id !== thread.key
        ? [thread.id, thread.key]
        : [thread.key],
    );
    return allComments.filter(
      (item) =>
        item !== thread &&
        ((item.parentId !== undefined && rootKeys.has(item.parentId)) ||
          (item.parentRevisionId !== undefined &&
            rootKeys.has(item.parentRevisionId))),
    );
  };

  function submitNewComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = newComment.trim();
    if (!text) return;
    if (review.comment(text)) closeNewComment();
  }

  function submit(event: FormEvent<HTMLFormElement>, itemKey: string) {
    event.preventDefault();
    const text = (drafts[itemKey] ?? '').trim();
    if (!text) return;
    const item = review.items.find(
      (candidate) => (candidate as CommentItemLike).key === itemKey,
    );
    if (!item) return;
    if (review.reply(item, text))
      setDrafts((current) => ({ ...current, [itemKey]: '' }));
  }

  return (
    <section aria-label="Comments" className="flex flex-col gap-3">
      <div>
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Comments</h2>
            <p className="text-muted-foreground text-xs">
              Comment on the selected text, then reply, resolve, or reopen
              threads.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!addComment.isEnabled}
            title={addComment.disabledReason ?? 'Add comment'}
            onClick={() => addComment.execute()}
          >
            Add comment
          </Button>
        </div>
      </div>
      {newCommentOpen ? (
        <form
          aria-label="New comment"
          className="border-border bg-card flex flex-col gap-2 rounded-xl border p-3"
          onSubmit={submitNewComment}
        >
          <textarea
            aria-label="New comment"
            className="border-input bg-background min-h-20 rounded-lg border px-2 py-1.5 text-sm"
            value={newComment}
            onChange={(event) => setNewComment(event.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={closeNewComment}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm">
              Comment
            </Button>
          </div>
        </form>
      ) : null}
      {comments.length === 0 ? (
        <p className="text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-sm">
          No comments yet.
        </p>
      ) : (
        comments.map((item) => {
          const vendorItem = review.items.find(
            (candidate) => (candidate as CommentItemLike).key === item.key,
          );
          return (
            <article
              key={item.key}
              className="border-border bg-card rounded-xl border p-3"
            >
              <div className="flex items-center gap-2 text-xs">
                <MessageSquareIcon className="size-3.5" aria-hidden />
                <b>{item.author ?? 'Comment'}</b>
                {item.resolved ? (
                  <span className="text-muted-foreground">Resolved</span>
                ) : null}
              </div>
              {item.text ? <p className="mt-2 text-sm">{item.text}</p> : null}
              {repliesFor(item).map((reply) => (
                <div
                  key={reply.key}
                  className="border-border mt-2 border-l-2 pl-3 text-sm"
                >
                  <div className="text-muted-foreground text-xs">
                    {reply.author ?? 'Reply'}
                  </div>
                  {reply.text ? <p className="mt-1">{reply.text}</p> : null}
                </div>
              ))}
              <form
                className="mt-3 flex gap-2"
                onSubmit={(event) => submit(event, item.key)}
              >
                <input
                  className="border-input bg-background min-h-8 min-w-0 flex-1 rounded-lg border px-2 text-sm"
                  aria-label="Reply"
                  value={drafts[item.key] ?? ''}
                  onChange={(event) =>
                    setDrafts((current) => ({
                      ...current,
                      [item.key]: event.target.value,
                    }))
                  }
                />
                <Button type="submit" size="sm" variant="outline">
                  Reply
                </Button>
              </form>
              {vendorItem ? (
                <div className="mt-2 flex gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      item.resolved
                        ? review.reopen(vendorItem)
                        : review.resolve(vendorItem)
                    }
                  >
                    {item.resolved ? 'Reopen' : 'Resolve'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    onClick={() => review.remove(vendorItem)}
                  >
                    Delete
                  </Button>
                </div>
              ) : null}
            </article>
          );
        })
      )}
    </section>
  );
}
