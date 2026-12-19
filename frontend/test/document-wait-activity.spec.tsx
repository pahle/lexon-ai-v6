import { expect, it } from 'vitest';
import { DocumentWaitActivityRow } from '../src/components/chat/document-wait-activity';
import { render } from './render';

const operationId = '55555555-5555-4555-8555-555555555555';

it('renders a truthful muted waiting row without plumbing text', async () => {
  const view = await render(
    <DocumentWaitActivityRow
      activity={{
        operationId,
        state: 'started',
        documents: [{ displayName: 'Perjanjian-Sewa.pdf' }],
      }}
    />,
  );
  const row = view.container.querySelector('[data-document-wait-activity]');
  expect(row).toBeTruthy();
  expect(row?.textContent).toContain('Waiting for document');
  expect(row?.className).toContain('text-muted-foreground');
  expect(row?.textContent).not.toMatch(/INSTREAM|quarantine|object key|poll/i);
  await view.unmount();
});

it('renders the persisted terminal outcome truthfully', async () => {
  const view = await render(
    <DocumentWaitActivityRow
      activity={{
        operationId,
        state: 'done',
        elapsedMs: 1200,
        documents: [
          {
            displayName: 'Perjanjian-Sewa.pdf',
            outcome: 'timed_out',
          },
        ],
      }}
      defaultOpen
    />,
  );
  const row = view.container.querySelector('[data-document-wait-activity]');
  expect(row?.textContent).toContain('Document not ready');
  expect(view.container.textContent).toContain(
    'Not ready when the answer started',
  );
  expect(view.container.textContent).not.toContain('timed_out');
  await view.unmount();
});

it('does not overstate a mixed multi-document outcome', async () => {
  const view = await render(
    <DocumentWaitActivityRow
      activity={{
        operationId,
        state: 'done',
        documents: [
          { displayName: 'ready.pdf', outcome: 'ready' },
          { displayName: 'slow.pdf', outcome: 'timed_out' },
        ],
      }}
    />,
  );
  const row = view.container.querySelector('[data-document-wait-activity]');
  expect(row?.textContent).toContain('Some documents not ready');
  expect(row?.textContent).not.toContain('Documents not ready');
  await view.unmount();
});
