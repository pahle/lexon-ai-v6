import { describe, expect, it } from 'vitest';
import { projectWordQuickActions } from '../../src/modules/word-addin/addin-quick-actions.js';

describe('Word quick-action projection', () => {
  it('renders only server metadata, drops disabled rows, and marks the exact word surface', () => {
    expect(
      projectWordQuickActions([
        {
          id: '018f35d7-c1d3-72e8-9d38-f7ef61d10101',
          workflowId: '018f35d7-c1d3-72e8-9d38-f7ef61d10102',
          workflowTitle: 'Contract Risk Review',
          name: 'Review contract risks',
          prompt: 'Review this contract for Indonesian law risks.',
          requiresDocument: true,
          enabled: true,
          sortOrder: 0,
          instructions: 'PRIVILEGED SERVER INSTRUCTIONS MUST NOT LEAK',
        },
        {
          id: '018f35d7-c1d3-72e8-9d38-f7ef61d10103',
          workflowId: '018f35d7-c1d3-72e8-9d38-f7ef61d10104',
          workflowTitle: 'Disabled',
          name: 'Disabled action',
          prompt: null,
          requiresDocument: false,
          enabled: false,
          sortOrder: 1,
        },
      ]),
    ).toEqual([
      {
        id: '018f35d7-c1d3-72e8-9d38-f7ef61d10101',
        workflowId: '018f35d7-c1d3-72e8-9d38-f7ef61d10102',
        workflowTitle: 'Contract Risk Review',
        name: 'Review contract risks',
        prompt: 'Review this contract for Indonesian law risks.',
        requiresDocument: true,
        enabled: true,
        sortOrder: 0,
        surface: 'word',
      },
    ]);
  });
});
