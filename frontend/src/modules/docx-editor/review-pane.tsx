import { useReview } from '@docx-editor.dev/pro/react';
import { CheckIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ReviewItemLike {
  readonly key: string;
  readonly kind: string;
  readonly revisionKind?: string | null;
  readonly author?: string;
  readonly text?: string;
}

/** Lexon chrome over EigenPal's review decisions. The vendor module remains
 * the canonical document writer; this pane only invokes its typed actions. */
export function ReviewPane() {
  const review = useReview({ pairReplacements: false });
  const revisions = review.items.filter(
    (item) => (item as ReviewItemLike).kind === 'revision',
  ) as readonly ReviewItemLike[];
  return (
    <section aria-label="Tracked changes" className="flex flex-col gap-3">
      <div>
        <h2 className="text-sm font-semibold">Tracked changes</h2>
        <p className="text-muted-foreground text-xs">
          Accept or reject each revision without changing the document outside
          the editor engine.
        </p>
      </div>
      {revisions.length === 0 ? (
        <p className="text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-sm">
          No pending tracked changes.
        </p>
      ) : (
        revisions.map((item) => (
          <article
            key={item.key}
            className="border-border bg-card rounded-xl border p-3"
          >
            <div className="text-muted-foreground flex flex-wrap gap-2 text-xs">
              <span className="text-foreground font-medium">
                {item.revisionKind ?? 'Revision'}
              </span>
              {item.author ? <span>{item.author}</span> : null}
            </div>
            {item.text ? (
              <p className="mt-2 line-clamp-3 text-sm">{item.text}</p>
            ) : null}
            <div className="mt-3 flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  review.reject(
                    review.items.find(
                      (candidate) =>
                        (candidate as ReviewItemLike).key === item.key,
                    )!,
                  )
                }
              >
                <XIcon aria-hidden /> Reject
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  review.accept(
                    review.items.find(
                      (candidate) =>
                        (candidate as ReviewItemLike).key === item.key,
                    )!,
                  )
                }
              >
                <CheckIcon aria-hidden /> Accept
              </Button>
            </div>
          </article>
        ))
      )}
    </section>
  );
}
