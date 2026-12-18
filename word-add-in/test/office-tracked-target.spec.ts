/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';
import {
  captureTrackedParagraphTarget,
  insertSuggestionIntoTrackedTarget,
  releaseTrackedParagraphTarget,
} from '../src/office/tracked-target.js';

const text = 'Either party may terminate this Agreement at any time.';

function paragraphHarness(count = 1) {
  const paragraph = {
    text,
    load: vi.fn(),
    track: vi.fn(),
    untrack: vi.fn(),
    insertOoxml: vi.fn(),
    insertText: vi.fn(() => ({ insertComment: vi.fn() })),
  };
  const selection = {
    text: count === 1 ? text.slice(0, 30) : `${text}\nSecond paragraph.`,
    paragraphs: {
      items: Array.from({ length: count }, () => paragraph),
      getFirst: () => paragraph,
      load: vi.fn(),
    },
    load: vi.fn(),
  };
  const document = {
    getSelection: vi.fn(() => selection),
    changeTrackingMode: 'Off',
    load: vi.fn(),
  };
  const context = { document, sync: vi.fn(async () => undefined) };
  const run = vi.fn((operation: (ctx: typeof context) => Promise<unknown>) =>
    operation(context),
  );
  const runWithObject = vi.fn(
    (_object: unknown, operation: (ctx: typeof context) => Promise<unknown>) =>
      operation(context),
  );
  return {
    paragraph,
    selection,
    context,
    host: {
      run,
      runWithObject,
      isSetSupported: () => true,
    } as unknown as import('../src/office/tracked-target.js').TrackedHost,
  };
}

describe('tracked-single-paragraph target resolution', () => {
  it('tracks exactly the containing paragraph and stores its fingerprint', async () => {
    const { host, paragraph } = paragraphHarness();
    const target = await captureTrackedParagraphTarget(host);
    expect(target.text).toBe(text);
    expect(target.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(paragraph.track).toHaveBeenCalledOnce();
    expect(target.paragraph).toBe(paragraph);
  });

  it('rejects multi-paragraph structural selections as insertion targets', async () => {
    const { host, paragraph } = paragraphHarness(2);
    await expect(captureTrackedParagraphTarget(host)).rejects.toMatchObject({
      code: 'office_target_not_single_paragraph',
    });
    expect(paragraph.track).not.toHaveBeenCalled();
  });

  it('inserts through the Word.run object overload and never trusts current selection', async () => {
    const { host, paragraph, context } = paragraphHarness();
    const target = await captureTrackedParagraphTarget(host);
    const result = await insertSuggestionIntoTrackedTarget(host, target, {
      ooxml:
        '<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage" />',
      replacementText: 'Replacement',
      commentText: 'Suggested by Lexon AI',
    });
    expect(result).toEqual({ method: 'ooxml_attributed' });
    expect(host.runWithObject).toHaveBeenCalledWith(
      paragraph,
      expect.any(Function),
    );
    expect(paragraph.insertOoxml).toHaveBeenCalledWith(
      expect.stringContaining('pkg:package'),
      'Replace',
    );
    expect(context.document.getSelection).toHaveBeenCalledTimes(1);
  });

  it('fails closed when the tracked paragraph text drifts', async () => {
    const { host, paragraph } = paragraphHarness();
    const target = await captureTrackedParagraphTarget(host);
    paragraph.text = 'Locally changed text.';
    await expect(
      insertSuggestionIntoTrackedTarget(host, target, {
        ooxml:
          '<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage" />',
        replacementText: 'Replacement',
        commentText: 'Suggested by Lexon AI',
      }),
    ).rejects.toMatchObject({ code: 'office_target_stale' });
    expect(paragraph.insertOoxml).not.toHaveBeenCalled();
  });

  it('maps invalidated tracked handles to reselection instead of document search', async () => {
    const { host, paragraph } = paragraphHarness();
    const target = await captureTrackedParagraphTarget(host);
    (host.runWithObject as any).mockImplementationOnce(() => {
      throw Object.assign(new Error('object gone'), {
        code: 'InvalidObjectPath',
      });
    });
    await expect(
      insertSuggestionIntoTrackedTarget(host, target, {
        ooxml:
          '<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage" />',
        replacementText: 'Replacement',
        commentText: 'Suggested by Lexon AI',
      }),
    ).rejects.toMatchObject({ code: 'office_target_lost' });
    expect(paragraph.insertOoxml).not.toHaveBeenCalled();
  });

  it('releases tracked handles on terminal paths', async () => {
    const { host, paragraph } = paragraphHarness();
    const target = await captureTrackedParagraphTarget(host);
    await releaseTrackedParagraphTarget(host, target);
    expect(paragraph.untrack).toHaveBeenCalledOnce();
  });
  it('falls back with the exact provenance comment when OOXML insertion fails compatibly', async () => {
    const { host, paragraph, context } = paragraphHarness();
    const insertComment = vi.fn();
    paragraph.insertOoxml.mockImplementation(() => {
      throw new Error('insertOoxml unsupported in this host');
    });
    paragraph.insertText.mockReturnValue({ insertComment } as never);
    const target = await captureTrackedParagraphTarget(host);
    const result = await insertSuggestionIntoTrackedTarget(host, target, {
      ooxml: '<pkg:package />',
      replacementText: 'Replacement',
      commentText: 'Suggested by Lexon AI',
    });
    expect(result).toEqual({
      method: 'office_js_fallback',
      reason: 'insert_ooxml_failed',
    });
    expect(paragraph.insertText).toHaveBeenCalledWith('Replacement', 'Replace');
    expect(insertComment).toHaveBeenCalledWith('Suggested by Lexon AI');
    expect(context.document.changeTrackingMode).toBe('Off');
  });

  it('restores a pre-existing change-tracking mode after fallback insertion', async () => {
    const { host, paragraph, context } = paragraphHarness();
    context.document.changeTrackingMode = 'TrackAll';
    paragraph.insertOoxml.mockImplementation(() => {
      throw new Error('compat');
    });
    const target = await captureTrackedParagraphTarget(host);
    await insertSuggestionIntoTrackedTarget(host, target, {
      ooxml: '<pkg:package />',
      replacementText: 'Replacement',
      commentText: 'Suggested by Lexon AI',
    });
    expect(context.document.changeTrackingMode).toBe('TrackAll');
  });

  it('does not fall back when failed OOXML insertion may have altered the target', async () => {
    const { host, paragraph } = paragraphHarness();
    paragraph.insertOoxml.mockImplementation(() => {
      paragraph.text = 'Partially mutated text.';
      throw new Error('insert failed after mutation');
    });
    const target = await captureTrackedParagraphTarget(host);
    await expect(
      insertSuggestionIntoTrackedTarget(host, target, {
        ooxml: '<pkg:package />',
        replacementText: 'Replacement',
        commentText: 'Suggested by Lexon AI',
      }),
    ).rejects.toMatchObject({ code: 'office_insert_state_unknown' });
    expect(paragraph.insertText).not.toHaveBeenCalled();
  });

  it('reports fallback unavailability when the host lacks tracked comments', async () => {
    const { host, paragraph } = paragraphHarness();
    host.isSetSupported = ((_name: string, version?: string) =>
      version !== '1.4') as never;
    paragraph.insertOoxml.mockImplementation(() => {
      throw new Error('compat');
    });
    const target = await captureTrackedParagraphTarget(host);
    await expect(
      insertSuggestionIntoTrackedTarget(host, target, {
        ooxml: '<pkg:package />',
        replacementText: 'Replacement',
        commentText: 'Suggested by Lexon AI',
      }),
    ).rejects.toMatchObject({ code: 'office_fallback_unsupported' });
    expect(paragraph.insertText).not.toHaveBeenCalled();
  });

  it('types fallback insertion failure and still restores the prior tracking mode', async () => {
    const { host, paragraph, context } = paragraphHarness();
    context.document.changeTrackingMode = 'TrackAll';
    paragraph.insertOoxml.mockImplementation(() => {
      throw new Error('compat');
    });
    paragraph.insertText.mockImplementation(() => {
      throw new Error('insertText failed');
    });
    const target = await captureTrackedParagraphTarget(host);
    await expect(
      insertSuggestionIntoTrackedTarget(host, target, {
        ooxml: '<pkg:package />',
        replacementText: 'Replacement',
        commentText: 'Suggested by Lexon AI',
      }),
    ).rejects.toMatchObject({ code: 'office_fallback_insert_failed' });
    expect(context.document.changeTrackingMode).toBe('TrackAll');
  });

  it('reports mixed state with the fallback method when tracking restoration fails after insertion', async () => {
    const { host, paragraph, context } = paragraphHarness();
    paragraph.insertOoxml.mockImplementation(() => {
      throw new Error('compat');
    });
    let calls = 0;
    context.sync.mockImplementation(async () => {
      calls += 1;
      // Capture syncs three times; insertion then syncs for both staleness
      // re-checks, mode load, TrackMineOnly apply, insertion, and restore.
      if (calls === 9) throw new Error('restore sync failed');
    });
    const target = await captureTrackedParagraphTarget(host);
    await expect(
      insertSuggestionIntoTrackedTarget(host, target, {
        ooxml: '<pkg:package />',
        replacementText: 'Replacement',
        commentText: 'Suggested by Lexon AI',
      }),
    ).rejects.toMatchObject({
      code: 'office_restore_failed',
      insertionMethod: 'office_js_fallback',
    });
  });
});
