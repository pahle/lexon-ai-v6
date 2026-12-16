import { useReview } from '@docx-editor.dev/pro/react';
import { useEffect } from 'react';
import { CheckIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ReviewItemLike {
  readonly key: string;
  readonly kind: string;
  readonly revisionKind?: string | null;
  readonly author?: string;
  readonly text?: string;
  readonly item?: {
    readonly addresses?: readonly {
      readonly id: string;
      readonly author: string;
      readonly date?: string | undefined;
    }[];
    readonly ranges?: readonly { readonly partName: string }[];
  };
}

export interface EditorRevisionAnchorLike {
  readonly partName: string;
  readonly revisions: readonly {
    readonly kind: string;
    readonly id: string;
    readonly author: string;
    readonly date?: string | undefined;
  }[];
}

export function reviewItemMatchesAnchor(
  item: ReviewItemLike,
  anchor: EditorRevisionAnchorLike,
) {
  if (item.kind !== 'revision') return false;
  const addresses = item.item?.addresses ?? [];
  const ranges = item.item?.ranges ?? [];
  if (!ranges.some((range) => range.partName === anchor.partName)) return false;
  const tuplesMatch = anchor.revisions.every((revision) =>
    addresses.some(
      (address) =>
        address.id === revision.id &&
        address.author === revision.author &&
        address.date === revision.date,
    ),
  );
  if (!tuplesMatch) return false;
  const anchorKinds = new Set(
    anchor.revisions.map((revision) => revision.kind),
  );
  if (item.revisionKind === 'replace')
    return anchorKinds.has('insert') && anchorKinds.has('delete');
  return anchorKinds.size === 1 && item.revisionKind === [...anchorKinds][0];
}

export type ReviewJumpHandler = (anchor: EditorRevisionAnchorLike) => boolean;

/** Lexon chrome over EigenPal's review decisions. The vendor module remains
 * the canonical document writer; this pane only invokes its typed actions. */
export function ReviewPane({
  registerJumpHandler,
}: {
  readonly registerJumpHandler?: (handler: ReviewJumpHandler | null) => void;
}) {
  const review = useReview({ pairReplacements: true });
  useEffect(() => {
    if (!registerJumpHandler) return undefined;
    registerJumpHandler((anchor) => {
      const item = review.items.find((candidate) =>
        reviewItemMatchesAnchor(candidate as ReviewItemLike, anchor),
      ) as ReviewItemLike | undefined;
      return item
        ? review.setActive(item.key as never, { announce: true } as never)
        : false;
    });
    return () => registerJumpHandler(null);
  }, [registerJumpHandler, review]);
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
        <>
          {revisions.map((item) => (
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
          ))}
          <div className="border-border bg-card flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
            <p className="text-muted-foreground text-xs">
              Apply a decision to every pending revision in this document.
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  for (const item of revisions) review.reject(item as never);
                }}
              >
                Reject all
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  for (const item of revisions) review.accept(item as never);
                }}
              >
                Accept all
              </Button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
