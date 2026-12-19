import { expect, it, vi } from 'vitest';
import { createMattersClient } from '../src/lib/matters-api';

const projectId = '11111111-1111-4111-8111-111111111111';

it('sends the displayed chat count as the delete confirmation payload', async () => {
  const fetchMock = vi.fn<
    (url: unknown, init?: RequestInit) => Promise<Response>
  >(() => Promise.resolve(new Response(null, { status: 204 })));
  const client = createMattersClient({ baseUrl: '/api', fetch: fetchMock });
  await client.remove(projectId, { chatCount: 0 });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0]![0]).toBe(`/api/projects/${projectId}`);
  const init = fetchMock.mock.calls[0]![1] as RequestInit;
  expect(init.method).toBe('DELETE');
  expect(JSON.parse(String(init.body))).toEqual({ chatCount: 0 });
});
