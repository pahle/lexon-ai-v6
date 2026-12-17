export type OfficeInsertionMethod = 'ooxml_attributed' | 'office_js_fallback';

export interface OfficeSuggestionInput {
  readonly ooxml: string;
  readonly targetText: string;
  readonly replacementText: string;
  readonly commentText: string;
}

export type OfficeInsertionResult =
  | { readonly method: 'ooxml_attributed' }
  | {
      readonly method: 'office_js_fallback';
      readonly reason: 'insert_ooxml_unsupported' | 'insert_ooxml_failed';
    };

export interface OfficeHostError extends Error {
  readonly code: string;
}

export interface OfficeHostDependencies {
  readonly run: <T>(
    operation: (context: Word.RequestContext) => Promise<T>,
  ) => Promise<T>;
  readonly isSetSupported: (name: string, version?: string) => boolean;
}

function hostError(code: string, message: string): OfficeHostError {
  return Object.assign(new Error(message), { code });
}

function isCompatibilityFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  return (
    code === 'InvalidArgument' ||
    code === 'GeneralException' ||
    /invalid|not supported|cannot.*ooxml/i.test(error.message)
  );
}

export function createOfficeHostPort(host: OfficeHostDependencies): {
  insertSuggestion(
    input: OfficeSuggestionInput,
  ): Promise<OfficeInsertionResult>;
} {
  function verifyTarget(range: Word.Range, targetText: string) {
    if (range.text !== targetText) throw staleError;
  }

  const staleError = hostError(
    'office_target_stale',
    'The selected document text changed before Lexon could insert the suggestion.',
  );

  async function verifiedRange(
    context: Word.RequestContext,
    targetText: string,
  ) {
    const range = context.document.getSelection();
    range.load('text');
    await context.sync();
    verifyTarget(range, targetText);
    return range;
  }

  async function insertFallback(
    input: OfficeSuggestionInput,
    reason: 'insert_ooxml_unsupported' | 'insert_ooxml_failed',
  ): Promise<OfficeInsertionResult> {
    if (!host.isSetSupported('WordApi', '1.4'))
      throw hostError(
        'office_fallback_unsupported',
        'This Word host cannot create tracked changes and comments through Office.js.',
      );

    let previousMode: Word.Document['changeTrackingMode'] | undefined;
    let trackingChanged = false;
    let operationError: unknown;

    try {
      await host.run(async (context) => {
        context.document.load('changeTrackingMode');
        const range = context.document.getSelection();
        range.load('text');
        await context.sync();
        verifyTarget(range, input.targetText);
        previousMode = context.document.changeTrackingMode;
        if (previousMode === 'Off') {
          context.document.changeTrackingMode = 'TrackMineOnly';
          await context.sync();
          trackingChanged = true;
        }
      });

      await host.run(async (context) => {
        try {
          const range = await verifiedRange(context, input.targetText);
          const inserted = range.insertText(input.replacementText, 'Replace');
          inserted.insertComment(input.commentText);
          await context.sync();
        } catch (error) {
          if ((error as { code?: unknown }).code === 'office_target_stale')
            throw error;
          throw hostError(
            'office_fallback_insert_failed',
            'The fallback insertion failed; the document may require manual review.',
          );
        }
      });
    } catch (error) {
      operationError = error;
    }

    let restoreError: unknown;
    if (trackingChanged && previousMode !== undefined) {
      const restoreMode = previousMode;
      try {
        await host.run(async (context) => {
          context.document.changeTrackingMode = restoreMode;
          await context.sync();
        });
      } catch (error) {
        restoreError = error;
      }
    }

    if (restoreError)
      throw hostError(
        'office_restore_failed',
        'The fallback operation finished, but restoring the prior change-tracking mode failed.',
      );
    if (operationError) throw operationError;
    return { method: 'office_js_fallback', reason };
  }

  return {
    async insertSuggestion(input) {
      if (!host.isSetSupported('WordApi', '1.1'))
        return insertFallback(input, 'insert_ooxml_unsupported');
      try {
        await host.run(async (context) => {
          const range = await verifiedRange(context, input.targetText);
          range.insertOoxml(input.ooxml, 'Replace');
          await context.sync();
        });
        return { method: 'ooxml_attributed' };
      } catch (error) {
        if ((error as { code?: unknown }).code === 'office_target_stale')
          throw error;
        if (!isCompatibilityFailure(error)) throw error;
        const unchanged = await host
          .run(async (context) => {
            const range = context.document.getSelection();
            range.load('text');
            await context.sync();
            return range.text === input.targetText;
          })
          .catch(() => false);
        if (!unchanged)
          throw hostError(
            'office_insert_state_unknown',
            'The OOXML insertion failed after possibly altering the document; Lexon will not apply the fallback automatically.',
          );
        return insertFallback(input, 'insert_ooxml_failed');
      }
    },
  };
}

export function createBrowserOfficeHostPort() {
  return createOfficeHostPort({
    run: (operation) => Word.run(operation),
    isSetSupported: (name, version) =>
      Office.context.requirements.isSetSupported(name, version),
  });
}
