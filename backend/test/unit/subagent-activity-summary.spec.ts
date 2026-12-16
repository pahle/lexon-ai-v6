import { describe, expect, it } from 'vitest';
import { deriveSubagentActivitySummary } from '../../src/modules/subagents/subagent-activity-persistence.js';

function operation(
  toolName: string,
  status: string,
  result: {
    status?: string;
    beforeNeighbor?: boolean;
    afterNeighbor?: boolean;
  } = {},
) {
  return {
    toolName,
    status,
    resultStatus: result.status ?? 'ok',
    hasBeforeNeighbor: result.beforeNeighbor ?? false,
    hasAfterNeighbor: result.afterNeighbor ?? false,
  };
}

describe('deriveSubagentActivitySummary', () => {
  it('derives a bounded terminal document/web/brief summary from operation metadata only', () => {
    expect(
      deriveSubagentActivitySummary(
        [
          operation('search_documents', 'succeeded'),
          operation('read_chunk', 'succeeded', {
            beforeNeighbor: true,
            afterNeighbor: true,
          }),
          operation('read_chunk', 'succeeded'),
          operation('web_search', 'succeeded'),
          operation('read_webpage', 'succeeded'),
        ],
        'Returned brief text',
      ),
    ).toBe(
      'Searched documents, read 4 chunks, searched the web, read 1 page, wrote the brief',
    );
  });

  it('pluralizes a single chunk and omits unsuccessful or missing reads', () => {
    expect(
      deriveSubagentActivitySummary(
        [
          operation('read_chunk', 'succeeded'),
          operation('read_chunk', 'failed', {
            beforeNeighbor: true,
            afterNeighbor: true,
          }),
          operation('read_chunk', 'succeeded', { status: 'not_found' }),
        ],
        '',
      ),
    ).toBe('Read 1 chunk');
  });

  it('returns null when no bounded activity can be honestly derived', () => {
    expect(deriveSubagentActivitySummary([], '')).toBeNull();
    expect(
      deriveSubagentActivitySummary(
        [operation('deadline_calculator', 'succeeded')],
        '',
      ),
    ).toBeNull();
  });
});
