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
}) {
  const range: FakeRange = {
    text: options.selectionText ?? 'Payment is due within 7 days.',
    load: vi.fn(),
    insertOoxml: vi.fn(() => {
      if (options.insertOoxmlError) throw options.insertOoxmlError;
      return range;
    }),
    insertText: vi.fn(() => range),
    insertComment: vi.fn(),
  };
  const context = {
    document: {
      getSelection: () => range,
      changeTrackingMode: 'Off',
    },
    sync: vi.fn(async () => undefined),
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
  return { port, range, context, run, isSetSupported };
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
    const { port, range, context } = harness({
      supported: { 'WordApi 1.1': false, 'WordApi 1.4': true },
    });
    await expect(port.insertSuggestion(input)).resolves.toEqual({
      method: 'office_js_fallback',
      reason: 'insert_ooxml_unsupported',
    });
    expect(context.document.changeTrackingMode).toBe('TrackMineOnly');
    expect(range.insertText).toHaveBeenCalledWith(
      input.replacementText,
      'Replace',
    );
    expect(range.insertComment).toHaveBeenCalledWith('Suggested by Lexon AI');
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

  it('reports fallback unavailability when the host lacks WordApi 1.4 comments and change tracking', async () => {
    const { port } = harness({
      supported: { 'WordApi 1.1': false, 'WordApi 1.4': false },
    });
    await expect(port.insertSuggestion(input)).rejects.toMatchObject({
      code: 'office_fallback_unsupported',
    });
  });
});
