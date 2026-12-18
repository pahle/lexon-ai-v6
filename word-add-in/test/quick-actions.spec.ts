import { describe, expect, it } from 'vitest';
import { quickActionsFromWordResponse } from '../src/taskpane/quick-actions.js';

describe('Word quick-action response projection', () => {
  it('accepts only exact server-provided surface metadata', () => {
    expect(
      quickActionsFromWordResponse({
        items: [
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
          {
            id: '018f35d7-c1d3-72e8-9d38-f7ef61d10103',
            workflowId: '018f35d7-c1d3-72e8-9d38-f7ef61d10104',
            workflowTitle: 'Wrong surface',
            name: 'Web only',
            prompt: 'x',
            requiresDocument: false,
            enabled: true,
            sortOrder: 1,
            surface: 'web',
          },
        ],
      }),
    ).toEqual([
      {
        id: '018f35d7-c1d3-72e8-9d38-f7ef61d10101',
        label: 'Review contract risks',
        prompt: 'Review this contract for Indonesian law risks.',
        surfaces: ['word'],
      },
    ]);
  });
});
