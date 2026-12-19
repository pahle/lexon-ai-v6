'use client';

import '@assistant-ui/react-markdown/styles/dot.css';
import {
  MarkdownTextPrimitive,
  memoizeMarkdownComponents,
} from '@assistant-ui/react-markdown';
import { useAuiState, type TextMessagePartProps } from '@assistant-ui/react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useChatAwaiting } from '@/components/chat/chat-runtime';
import {
  CitationInjectionContext,
  sortedCitations,
  sourceWithCitationMarkers,
  useCitationInjectedChildren,
  type OrderedCitation,
} from '@/components/chat/citation-markdown';
import { cn } from '@/lib/utils';
import {
  createContext,
  useContext,
  useSyncExternalStore,
  type ComponentPropsWithoutRef,
  type ReactNode,
  useCallback,
  useMemo,
} from 'react';

// Smoothing values (F4.2 G2). minCommitMs is tuned once against the G4 stress
// run (plan step 3.10); drainMs and minCommitMs start at the library defaults.
export const SMOOTH_REVEAL = { drainMs: 250, minCommitMs: 0 } as const;

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
function subscribeReducedMotion(onChange: () => void) {
  const query = window.matchMedia?.(REDUCED_MOTION);
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
}
function usePrefersReducedMotion() {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia?.(REDUCED_MOTION).matches ?? false,
    () => false,
  );
}

// True while the answer sits under an open edit: the Markdown wrapper sets
// its own text color, so the muted color has to be applied here to reach the
// rendered answer text.
export const AnswerDimmedContext = createContext(false);

// True while the thinking indicator is shown or the stream is reconnecting:
// the assistant-ui pulse dot (dot.css) is suppressed then. dot.css is
// unlayered, so it beats layered utilities; the important modifier wins.
export const HideAnswerPulseContext = createContext(false);

// B-22: the components maps are module constants so a streamed delta does not
// hand react-markdown new component identities and remount the rendered nodes
// (react-markdown #821/#849). memoizeMarkdownComponents additionally memoizes
// each component on its hast node, so unchanged parts skip the re-render.
// Dimmed variants live in a second constant: nothing in a map may close over
// per-render props.
type MarkdownComponentMap = NonNullable<
  Parameters<typeof memoizeMarkdownComponents>[0]
>;

function CitationChildren({ children }: { readonly children?: ReactNode }) {
  return <>{useCitationInjectedChildren(children)}</>;
}

function createMarkdownComponents(dimmed: boolean): MarkdownComponentMap {
  const muted = dimmed && 'text-muted-foreground';
  const markerMuted = dimmed && 'marker:text-muted-foreground';
  return {
    img: () => null,
    h1: ({ children }) => (
      <h1
        className={cn(
          'mt-1.5 mb-1 text-base leading-[1.75] font-semibold font-sans',
          muted,
        )}
      >
        <CitationChildren>{children}</CitationChildren>
      </h1>
    ),
    h2: ({ children }) => (
      <h2
        className={cn(
          'mt-1.5 mb-1 text-base leading-[1.75] font-semibold font-sans',
          muted,
        )}
      >
        <CitationChildren>{children}</CitationChildren>
      </h2>
    ),
    h3: ({ children }) => (
      <h3
        className={cn(
          'mt-1.5 mb-1 text-base leading-[1.75] font-semibold font-sans',
          muted,
        )}
      >
        <CitationChildren>{children}</CitationChildren>
      </h3>
    ),
    p: ({ children }: ComponentPropsWithoutRef<'p'>) => (
      <p className="mb-2">
        <CitationChildren>{children}</CitationChildren>
      </p>
    ),
    ul: ({ children }) => (
      <ul className="mb-2 ps-[22px] list-disc">
        <CitationChildren>{children}</CitationChildren>
      </ul>
    ),
    ol: ({ children }) => (
      <ol className="mb-2 ps-[22px] list-decimal">
        <CitationChildren>{children}</CitationChildren>
      </ol>
    ),
    strong: ({ children }) => (
      <strong className={cn('font-bold', muted)}>
        <CitationChildren>{children}</CitationChildren>
      </strong>
    ),
    li: ({ children }) => (
      <li className={cn('my-[3px]', markerMuted)}>
        <CitationChildren>{children}</CitationChildren>
      </li>
    ),
    blockquote: ({ children }) => (
      <blockquote className="border-border text-muted-foreground my-4 border-s-2 ps-4">
        <CitationChildren>{children}</CitationChildren>
      </blockquote>
    ),
    a: ({ children, href, ...attributes }: ComponentPropsWithoutRef<'a'>) =>
      href === undefined ? (
        <>{children}</>
      ) : (
        <a
          {...attributes}
          href={href}
          rel="noreferrer noopener"
          target="_blank"
          className={cn('underline underline-offset-2', muted)}
        >
          <CitationChildren>{children}</CitationChildren>
        </a>
      ),
  };
}
const markdownComponents = memoizeMarkdownComponents(
  createMarkdownComponents(false),
) as Components;
const markdownComponentsDimmed = memoizeMarkdownComponents(
  createMarkdownComponents(true),
) as Components;

/** Skill loading is rendered as activity metadata, never as answer prose.
 * Older or misbehaving streams may nevertheless commit a plumbing line; strip
 * only whole lines with those exact prefixes so legitimate legal text survives. */
export function stripSkillPlumbingLines(text: string): string {
  return text.replace(
    /^[ \t]*(?:Loaded skill|Load skill)\b[^\n]*(?:\n|$)/gm,
    '',
  );
}

type MarkdownProps = Partial<TextMessagePartProps> & {
  readonly source?: string;
};

export function MarkdownText(props: MarkdownProps) {
  return props.source === undefined ? (
    <LiveMarkdownText {...props} />
  ) : (
    <MarkdownBody {...props} smooth={false} />
  );
}

function LiveMarkdownText(props: MarkdownProps) {
  // Only the live message is revealed gradually; history renders in full.
  // When the run ends smoothing turns off, so the full text appears.
  const live = useAuiState((state) => state.message.status?.type === 'running');
  const reducedMotion = usePrefersReducedMotion();
  const smooth = live && !reducedMotion ? SMOOTH_REVEAL : false;
  const parts = useAuiState((state) => state.message.parts);
  const part = useAuiState((state) => state.part);
  const citations = useMemo(
    () =>
      parts.flatMap((messagePart) =>
        messagePart.type === 'data' && messagePart.name === 'citation'
          ? [messagePart.data]
          : [],
      ),
    [parts],
  );
  const baseOffset = useMemo(() => {
    const index = parts.indexOf(part as never);
    if (index < 0) return 0;
    return parts
      .slice(0, index)
      .reduce(
        (total, messagePart) =>
          total + (messagePart.type === 'text' ? messagePart.text.length : 0),
        0,
      );
  }, [parts, part]);
  const localCitations = useMemo(() => {
    const end = baseOffset + (props.text?.length ?? Number.MAX_SAFE_INTEGER);
    return citations
      .filter(
        (citation) =>
          citation.position >= baseOffset && citation.position <= end,
      )
      .map((citation) => ({
        ...citation,
        position: citation.position - baseOffset,
      }));
  }, [citations, baseOffset, props.text]);
  const orderedCitations = useMemo(
    () => sortedCitations(localCitations),
    [localCitations],
  );
  const preprocess = useCallback(
    (text: string) =>
      stripSkillPlumbingLines(sourceWithCitationMarkers(text, localCitations)),
    [localCitations],
  );
  return (
    <MarkdownBody
      {...props}
      smooth={smooth}
      citationPreprocess={preprocess}
      citationOrdered={orderedCitations}
    />
  );
}

function withoutMessagePartProps(props: MarkdownProps): MarkdownProps {
  const next = { ...props };
  delete next.type;
  delete next.text;
  delete next.status;
  return next;
}

function MarkdownBody({
  source,
  smooth,
  citationPreprocess,
  citationOrdered = [],
  ...props
}: MarkdownProps & {
  readonly smooth: false | typeof SMOOTH_REVEAL;
  readonly citationPreprocess?: (text: string) => string;
  readonly citationOrdered?: readonly OrderedCitation[];
}) {
  const dimmed = useContext(AnswerDimmedContext);
  const hidePulse = useContext(HideAnswerPulseContext);
  // While the run waits on the owner the stream stays open, so assistant-ui
  // still reports 'running' on the held-open text part and on the empty part
  // it synthesizes behind the tool row. Neither is streaming: the caret reads
  // data-status, which here must say 'requires-action' instead.
  const paused = useChatAwaiting()?.paused ?? false;
  const wrapperClass = `aui-md ${dimmed ? 'text-muted-foreground' : 'text-foreground'} max-w-none flex flex-col gap-3${hidePulse ? ' after:content-none! [&_*]:after:content-none!' : ''}`;
  const components = dimmed ? markdownComponentsDimmed : markdownComponents;
  if (source !== undefined)
    return (
      <div className={wrapperClass}>
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
          {source}
        </ReactMarkdown>
      </div>
    );
  // MarkdownTextPrimitive reads the live text from assistant-ui context. The
  // raw `text` prop supplied by MessagePrimitive.Parts must not be forwarded:
  // the primitive spreads unknown props after its preprocessed text, so a raw
  // text prop would overwrite the citation-marker rewrite before parsing.
  return (
    <CitationInjectionContext.Provider value={citationOrdered}>
      <MarkdownTextPrimitive
        {...withoutMessagePartProps(props)}
        {...(citationPreprocess ? { preprocess: citationPreprocess } : {})}
        remarkPlugins={[remarkGfm]}
        components={components}
        className={wrapperClass}
        containerProps={
          paused
            ? ({
                'data-status': 'requires-action',
              } as ComponentPropsWithoutRef<'div'>)
            : undefined
        }
        smooth={smooth}
        defer
      />
    </CitationInjectionContext.Provider>
  );
}
