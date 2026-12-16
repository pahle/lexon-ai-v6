import { useReview } from '@docx-editor.dev/pro/react';
import { MessageSquareIcon } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';

interface CommentItemLike {
  readonly key: string;
  readonly kind: string;
  readonly author?: string;
  readonly text?: string;
  readonly resolved?: boolean;
}

export function CommentsPane() {
  const review = useReview({ pairReplacements: false });
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const comments = review.items.filter(
    (item) => (item as CommentItemLike).kind === 'comment',
  ) as readonly CommentItemLike[];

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
        <h2 className="text-sm font-semibold">Comments</h2>
        <p className="text-muted-foreground text-xs">
          Reply, resolve, or reopen comment threads.
        </p>
      </div>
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
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="mt-2"
                  onClick={() =>
                    item.resolved
                      ? review.reopen(vendorItem)
                      : review.resolve(vendorItem)
                  }
                >
                  {item.resolved ? 'Reopen' : 'Resolve'}
                </Button>
              ) : null}
            </article>
          );
        })
      )}
    </section>
  );
}
