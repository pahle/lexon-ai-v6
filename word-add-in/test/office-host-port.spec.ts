import { describe, expect, it, vi } from 'vitest';
import {
  createOfficeHostPort,
  type OfficeHostDependencies,
} from '../src/office/office-host-port.js';

type FakeRange = {
  text: string;
  load: ReturnType<typeof vi.fn>;
  insertOoxml: ReturnType<typeof vi.fn>;
  insertText: ReturnType<typeof vi.fn>;
  insertComment: ReturnType<typeof vi.fn>;
};

function harness(options: {
  supported?: Record<string, boolean>;
  selectionText?: string;
  insertOoxmlError?: Error;
  initialChangeTrackingMode?: string;
  failSyncAt?: number;
  insertOoxmlMutationText?: string;
  insertTextError?: Error;
}) {
  const insertedRange = { insertComment: vi.fn() };
  const range: FakeRange = {
    text: options.selectionText ?? 'Payment is due within 7 days.',
    load: vi.fn(),
    insertOoxml: vi.fn(() => {
      if (options.insertOoxmlError) {
        if (options.insertOoxmlMutationText)
          range.text = options.insertOoxmlMutationText;
        throw options.insertOoxmlError;
      }
      return range;
    }),
    insertText: vi.fn(() => {
      if (options.insertTextError) throw options.insertTextError;
      return insertedRange;
    }),
    insertComment: vi.fn(),
  };
  let changeTrackingMode = options.initialChangeTrackingMode ?? 'Off';
  const trackingWrites: string[] = [];
  const document = {
    getSelection: () => range,
    get changeTrackingMode() {
      return changeTrackingMode;
    },
    set changeTrackingMode(value: string) {
      changeTrackingMode = value;
      trackingWrites.push(value);
    },
    load: vi.fn(),
  };
  let syncCount = 0;
  const context = {
    document,
    sync: vi.fn(async () => {
      syncCount += 1;
      if (syncCount === options.failSyncAt)
        throw Object.assign(new Error('sync failed'), {
          code: 'GeneralException',
        });
    }),
  };
  const run = vi.fn(
    async (operation: (value: typeof context) => Promise<void>) =>
      operation(context),
  );
  const isSetSupported = vi.fn(
    (name: string, version?: string) =>
      options.supported?.[`${name} ${version ?? '1.1'}`] ?? true,
  );
  const port = createOfficeHostPort({
    run: run as unknown as OfficeHostDependencies['run'],
    isSetSupported,
  });
  return {
    port,
    range,
    insertedRange,
    context,
    run,
    isSetSupported,
    trackingWrites,
  };
}

const input = {
  ooxml:
    '<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage" />',
  targetText: 'Payment is due within 7 days.',
  replacementText: 'Payment is due within 30 days.',
  commentText: 'Suggested by Lexon AI',
};

describe('OfficeHostPort insertion harness', () => {
  it('replaces the verified target range with attributed OOXML', async () => {
    const { port, range, context } = harness({});
    await expect(port.insertSuggestion(input)).resolves.toEqual({
      method: 'ooxml_attributed',
    });
    expect(range.insertOoxml).toHaveBeenCalledWith(input.ooxml, 'Replace');
    expect(range.insertText).not.toHaveBeenCalled();
    expect(context.sync).toHaveBeenCalled();
  });

  it('falls back to tracked Office.js text plus the required comment when OOXML is unsupported', async () => {
    const { port, range, insertedRange, context } = harness({
      supported: { 'WordApi 1.1': false, 'WordApi 1.4': true },
    });
    await expect(port.insertSuggestion(input)).resolves.toEqual({
      method: 'office_js_fallback',
      reason: 'insert_ooxml_unsupported',
    });
    expect(context.document.load).toHaveBeenCalledWith('changeTrackingMode');
    expect(context.document.changeTrackingMode).toBe('Off');
    expect(range.insertText).toHaveBeenCalledWith(
      input.replacementText,
      'Replace',
    );
    expect(insertedRange.insertComment).toHaveBeenCalledWith(
      'Suggested by Lexon AI',
    );
    expect(range.insertComment).not.toHaveBeenCalled();
  });

  it('restores a pre-existing change-tracking mode after fallback insertion', async () => {
    const { port, context } = harness({
      supported: { 'WordApi 1.1': false, 'WordApi 1.4': true },
      initialChangeTrackingMode: 'TrackAll',
    });
    await expect(port.insertSuggestion(input)).resolves.toMatchObject({
      method: 'office_js_fallback',
    });
    expect(context.document.changeTrackingMode).toBe('TrackAll');
  });

  it('uses the same fallback after an insertion compatibility failure', async () => {
    const { port, range } = harness({
      insertOoxmlError: Object.assign(new Error('invalid'), {
        code: 'InvalidArgument',
      }),
    });
    await expect(port.insertSuggestion(input)).resolves.toEqual({
      method: 'office_js_fallback',
      reason: 'insert_ooxml_failed',
    });
    expect(range.insertOoxml).toHaveBeenCalledOnce();
    expect(range.insertText).toHaveBeenCalledOnce();
  });

  it('fails closed as stale without mutating when the target text changed', async () => {
    const { port, range } = harness({ selectionText: 'Changed locally.' });
    await expect(port.insertSuggestion(input)).rejects.toMatchObject({
      code: 'office_target_stale',
    });
    expect(range.insertOoxml).not.toHaveBeenCalled();
    expect(range.insertText).not.toHaveBeenCalled();
  });

  it('does not mutate change tracking when the fallback target is stale', async () => {
    const { port, range, context } = harness({
      supported: { 'WordApi 1.1': false, 'WordApi 1.4': true },
      selectionText: 'Changed locally.',
    });
    await expect(port.insertSuggestion(input)).rejects.toMatchObject({
      code: 'office_target_stale',
    });
    expect(range.insertText).not.toHaveBeenCalled();
    expect(context.document.changeTrackingMode).toBe('Off');
  });

  it('does not fall back when failed OOXML insertion may have altered the target', async () => {
    const { port, range } = harness({
      insertOoxmlError: Object.assign(new Error('invalid'), {
        code: 'InvalidArgument',
      }),
      insertOoxmlMutationText: 'Payment is due within 30 days.',
    });
    await expect(port.insertSuggestion(input)).rejects.toMatchObject({
      code: 'office_insert_state_unknown',
    });
    expect(range.insertText).not.toHaveBeenCalled();
  });

  it('attempts restoration even when the tracking-mode change batch itself fails', async () => {
    const { port, context, trackingWrites } = harness({
      supported: { 'WordApi 1.1': false, 'WordApi 1.4': true },
      failSyncAt: 2,
    });
    await expect(port.insertSuggestion(input)).rejects.toThrow('sync failed');
    expect(trackingWrites).toEqual(['TrackMineOnly', 'Off']);
    expect(context.sync).toHaveBeenCalledTimes(3);
  });

  it('restores change tracking even when fallback text insertion itself fails', async () => {
    const { port, context } = harness({
      supported: { 'WordApi 1.1': false, 'WordApi 1.4': true },
      insertTextError: new Error('insert failed'),
    });
    await expect(port.insertSuggestion(input)).rejects.toMatchObject({
      code: 'office_fallback_insert_failed',
    });
    expect(context.document.changeTrackingMode).toBe('Off');
  });

  it('reports a mixed state when insertion succeeds but tracking-mode restoration fails', async () => {
    const { port, range } = harness({
      supported: { 'WordApi 1.1': false, 'WordApi 1.4': true },
      failSyncAt: 5,
    });
    await expect(port.insertSuggestion(input)).rejects.toMatchObject({
      code: 'office_restore_failed',
    });
    expect(range.insertText).toHaveBeenCalledOnce();
  });

  it('reports fallback unavailability when the host lacks WordApi 1.4 comments and change tracking', async () => {
    const { port } = harness({
      supported: { 'WordApi 1.1': false, 'WordApi 1.4': false },
    });
    await expect(port.insertSuggestion(input)).rejects.toMatchObject({
      code: 'office_fallback_unsupported',
    });
  });
});
