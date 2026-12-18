/* eslint-disable @typescript-eslint/no-explicit-any */
export interface TrackedHost {
  run<T>(operation: (context: any) => Promise<T>): Promise<T>;
  runWithObject<T>(
    object: unknown,
    operation: (context: any) => Promise<T>,
  ): Promise<T>;
  isSetSupported(name: string, version?: string): boolean;
}

export interface TrackedParagraphTarget {
  paragraph: any;
  text: string;
  fingerprint: string;
}

export interface TrackedInsertionInput {
  ooxml: string;
  replacementText: string;
  commentText: string;
}

export class OfficeTargetError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'OfficeTargetError';
  }
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function invalidObjectPath(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'InvalidObjectPath'
  );
}

export async function captureTrackedParagraphTarget(
  host: TrackedHost,
): Promise<TrackedParagraphTarget> {
  return host.run(async (context) => {
    const selection = context.document.getSelection();
    selection.load('text');
    selection.paragraphs.load('items');
    await context.sync();
    if (selection.paragraphs.items.length !== 1) {
      throw new OfficeTargetError(
        'office_target_not_single_paragraph',
        'Selections spanning multiple paragraphs or document structures cannot be insertion targets.',
      );
    }
    const paragraph = selection.paragraphs.getFirst();
    paragraph.load('text');
    await context.sync();
    paragraph.track();
    await context.sync();
    return {
      paragraph,
      text: paragraph.text,
      fingerprint: await sha256Hex(paragraph.text),
    };
  });
}

export async function insertSuggestionIntoTrackedTarget(
  host: TrackedHost,
  target: TrackedParagraphTarget,
  input: TrackedInsertionInput,
): Promise<{
  method: 'ooxml_attributed' | 'office_js_fallback';
  reason?: string;
}> {
  try {
    return await host.runWithObject(target.paragraph, async (context) => {
      target.paragraph.load('text');
      await context.sync();
      if (target.paragraph.text !== target.text) {
        throw new OfficeTargetError(
          'office_target_stale',
          'The tracked target changed after approval; insertion was not attempted.',
        );
      }
      if (!host.isSetSupported('WordApi', '1.1')) {
        return fallbackInsert(
          host,
          context,
          target,
          input,
          'insert_ooxml_unsupported',
        );
      }
      try {
        target.paragraph.insertOoxml(input.ooxml, 'Replace');
        await context.sync();
        return { method: 'ooxml_attributed' as const };
      } catch (error) {
        target.paragraph.load('text');
        try {
          await context.sync();
        } catch {
          throw error;
        }
        if (target.paragraph.text !== target.text) {
          throw new OfficeTargetError(
            'office_insert_state_unknown',
            'The insertion call failed after possible mutation; no fallback was attempted.',
          );
        }
        return fallbackInsert(
          host,
          context,
          target,
          input,
          'insert_ooxml_failed',
        );
      }
    });
  } catch (error) {
    if (invalidObjectPath(error)) {
      throw new OfficeTargetError(
        'office_target_lost',
        'The tracked insertion target is no longer valid; select the paragraph again.',
      );
    }
    throw error;
  }
}

async function fallbackInsert(
  host: TrackedHost,
  context: any,
  target: TrackedParagraphTarget,
  input: TrackedInsertionInput,
  reason: string,
): Promise<{ method: 'office_js_fallback'; reason: string }> {
  if (!host.isSetSupported('WordApi', '1.4')) {
    throw new OfficeTargetError(
      'office_fallback_unsupported',
      'This Word host cannot provide tracked fallback insertion with a provenance comment.',
    );
  }
  context.document.load('changeTrackingMode');
  await context.sync();
  const prior = context.document.changeTrackingMode;
  // Insertion and restoration are distinct phases mirroring the reference
  // host-port semantics: a restoration failure after possible insertion is
  // the spec's mixed state, never a raw or plain failure.
  let insertionError: unknown = null;
  try {
    context.document.changeTrackingMode = 'TrackMineOnly';
    await context.sync();
    const inserted = target.paragraph.insertText(
      input.replacementText,
      'Replace',
    );
    inserted.insertComment(input.commentText);
    await context.sync();
  } catch (error) {
    insertionError = error;
  }
  let restoreError: unknown = null;
  try {
    context.document.changeTrackingMode = prior;
    await context.sync();
  } catch (error) {
    restoreError = error;
  }
  if (restoreError) {
    throw Object.assign(
      new OfficeTargetError(
        'office_restore_failed',
        'Insertion may have completed while restoring change tracking failed.',
      ),
      { insertionMethod: 'office_js_fallback' as const },
    );
  }
  if (insertionError) {
    if ((insertionError as { code?: unknown })?.code) throw insertionError;
    throw new OfficeTargetError(
      'office_fallback_insert_failed',
      'The fallback insertion failed; the document may require manual review.',
    );
  }
  return { method: 'office_js_fallback', reason };
}

export async function releaseTrackedParagraphTarget(
  host: TrackedHost,
  target: TrackedParagraphTarget,
): Promise<void> {
  await host.runWithObject(target.paragraph, async (context) => {
    target.paragraph.untrack();
    await context.sync();
  });
}
