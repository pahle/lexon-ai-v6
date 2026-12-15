// F8 task 8 — r22 citation and retrieval visual states. The fixture uses the
// real upload-session and pipeline APIs in the compose stack; the scripted
// model then produces deterministic citation markers from the real retrieval
// results. Captures stay terminal-state only.
import { createHash, randomUUID } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { descriptor, containerId, docker } from './runtime-support.js';
import { captureBrandViews } from './brand-visual-support.js';
import { gotoWorkspace, sharedWorld } from './brand-visual-world.js';
import { authenticateApi } from './identity-support.js';
import { adilWorld, dewi, signInAs } from './matter-state-fixtures.js';
import {
  citationAgreementPdf,
  expectCitationJumpLanding,
  pagedTextPdf,
} from './citation-agreement-fixture.js';

const stack = () => descriptor();

function brokenPdf(): Buffer {
  return Buffer.from('%PDF-1.4\nnot a parseable pdf fixture');
}

async function api(
  page: Page,
  path: string,
  options: { method?: string; data?: unknown; expected?: number } = {},
) {
  const response = await page.request.fetch(`${stack().apiUrl}${path}`, {
    method: options.method ?? (options.data === undefined ? 'GET' : 'POST'),
    headers: { origin: stack().frontendUrl },
    ...(options.data === undefined ? {} : { data: options.data }),
  });
  expect(response.status()).toBe(options.expected ?? 200);
  return response;
}

async function psql(sql: string) {
  return docker([
    'exec',
    await containerId('postgres'),
    'sh',
    '-c',
    'export PGPASSWORD="$POSTGRES_PASSWORD"; exec psql -U postgres -d lexon -v ON_ERROR_STOP=1 -At -c "$0"',
    sql,
  ]);
}

async function createMatter(page: Page, name: string) {
  const response = await api(page, '/api/projects', {
    data: { name },
    expected: 201,
  });
  return ((await response.json()) as { id: string }).id;
}

async function uploadMatterPdf(
  page: Page,
  matterId: string,
  name: string,
  bytes: Buffer,
) {
  const digestHex = createHash('sha256').update(bytes).digest('hex');
  const digestBase64 = createHash('sha256').update(bytes).digest('base64');
  const fileId = randomUUID();
  const created = await api(page, `/api/projects/${matterId}/upload-sessions`, {
    data: {
      files: [
        {
          fileId,
          name,
          mediaType: 'application/pdf',
          sizeBytes: bytes.length,
          sha256: digestHex,
          duplicateAction: 'keep_both',
        },
      ],
    },
    expected: 201,
  });
  const session = (await created.json()) as {
    id: string;
    files: Array<{ id: string; uploadUrl?: string }>;
  };
  const uploadUrl = session.files.find((file) => file.id === fileId)?.uploadUrl;
  expect(uploadUrl).toBeTruthy();
  const put = await page.request.put(uploadUrl!, {
    data: bytes,
    headers: {
      'content-type': 'application/pdf',
      'x-amz-checksum-sha256': digestBase64,
    },
  });
  expect(put.status()).toBeGreaterThanOrEqual(200);
  expect(put.status()).toBeLessThan(300);
  const completed = await api(
    page,
    `/api/projects/${matterId}/upload-sessions/${session.id}/files/${fileId}/complete`,
    { method: 'POST', data: {} },
  );
  const file = (await completed.json()) as {
    documentId: string | null;
    documentVersionId: string | null;
  };
  expect(file.documentId).toBeTruthy();
  expect(file.documentVersionId).toBeTruthy();
  return { documentId: file.documentId!, versionId: file.documentVersionId! };
}

async function waitVersionStatus(versionId: string, status: string) {
  await expect
    .poll(
      () =>
        psql(
          `SELECT status FROM app.document_versions WHERE id='${versionId}'`,
        ),
      { timeout: 180_000, intervals: [500, 1_000, 2_000, 4_000] },
    )
    .toBe(status);
}

async function waitChatRunTerminal(chatId: string) {
  await expect
    .poll(
      () =>
        psql(
          `SELECT coalesce(bool_and(run.status IN ('completed', 'failed', 'cancelled')),false) FROM app.chat_runs link JOIN app.ai_runs run ON run.org_id=link.org_id AND run.id=link.run_id WHERE link.chat_id='${chatId}' AND link.kind='answer'`,
        ),
      { timeout: 120_000, intervals: [500, 1_000, 2_000, 4_000] },
    )
    .toBe('t');
}

async function sendPrompt(page: Page, prompt: string) {
  await page.goto(`${stack().frontendUrl}/workspace`);
  const composer = page.getByRole('textbox', { name: 'Message input' });
  await composer.fill(prompt);
  await composer.press('Enter');
  await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/i);
  const chatId = new URL(page.url()).pathname.split('/').at(-1)!;
  await waitChatRunTerminal(chatId);
  return chatId;
}

async function openChat(page: Page, chatId: string) {
  await waitChatRunTerminal(chatId);
  await page.goto(`${stack().frontendUrl}/chats/${chatId}`);
  await expect(
    page.locator('[data-citation-pill], [data-search-activity]').first(),
  ).toBeVisible({
    timeout: 30_000,
  });
}

async function openPopover(page: Page, chatId: string) {
  await openChat(page, chatId);
  await page.locator('[data-citation-pill]').first().click();
  await expect(page.locator('[data-citation-popover]').first()).toBeVisible();
}

type BrowserRunStreamCapture = {
  runId: string;
  url: string;
  status: number;
  recovery: string | null;
  body: string;
  finishError: string | null;
  complete: boolean;
};

/**
 * Passively records the browser's per-run event responses. `response.body()`
 * is only available after the terminal frame closes the response, so failure
 * diagnostics wait briefly and still attach incomplete metadata if the stream
 * itself never settled.
 */
function observeBrowserRunStreams(page: Page) {
  const captures: BrowserRunStreamCapture[] = [];
  page.on('response', (response) => {
    const match = /\/api\/runs\/([0-9a-f-]{36})\/events(?:\?|$)/u.exec(
      response.url(),
    );
    if (!match) return;
    const capture: BrowserRunStreamCapture = {
      runId: match[1]!,
      url: response.url(),
      status: response.status(),
      recovery: response.headers()['x-lexon-stream-recovery-result'] ?? null,
      body: '',
      finishError: null,
      complete: false,
    };
    captures.push(capture);
    void (async () => {
      const finishError = await response.finished();
      if (finishError) capture.finishError = finishError.message;
      else capture.body = (await response.body()).toString('utf8');
    })()
      .catch((error: unknown) => {
        capture.finishError =
          error instanceof Error ? error.message : String(error);
      })
      .finally(() => {
        capture.complete = true;
      });
  });
  return captures;
}

/**
 * Failure-only boundary evidence for the intermittent citation UI flake. The
 * attachments answer different questions: whether durable citation rows exist,
 * whether the canonical chat tree exposes them, whether terminal stream
 * recovery exposes them, and whether the browser's original live stream carried
 * them. They are intentionally gathered only after a failure so the passing
 * visual path stays unchanged.
 */
async function attachCitationBoundaryDiagnostics(
  info: TestInfo,
  page: Page,
  chatId: string,
  label: string,
  browserStreamCaptures: readonly BrowserRunStreamCapture[],
) {
  const databaseRows = await psql(
    `SELECT coalesce(json_agg(row_to_json(x)),'[]'::json)::text
     FROM (
       SELECT link.run_id,
              m.id AS message_id,
              m.role,
              run.status AS run_status,
              run.error_code,
              run.final_output,
              mc.citation_seq,
              mc.status AS citation_status,
              mc.tier,
              mc.document_id,
              mc.document_title,
              mc.quote,
              mc.char_offset
       FROM app.chat_runs link
       JOIN app.ai_runs run ON run.org_id=link.org_id AND run.id=link.run_id
       JOIN app.chat_messages m
         ON m.org_id=link.org_id AND m.chat_id=link.chat_id AND m.run_id=link.run_id
       LEFT JOIN app.message_citations mc
         ON mc.org_id=m.org_id AND mc.message_id=m.id
       WHERE link.chat_id='${chatId}' AND link.kind='answer'
       ORDER BY link.run_id,mc.citation_seq
     ) x`,
  );
  await info.attach(`${label}-database-citations.json`, {
    body: databaseRows,
    contentType: 'application/json',
  });

  const canonicalResponse = await page.request.fetch(
    `${stack().apiUrl}/api/chats/${chatId}`,
    {
      headers: { origin: stack().frontendUrl },
      timeout: 10_000,
    },
  );
  await info.attach(`${label}-canonical-tree.json`, {
    body: JSON.stringify(
      {
        status: canonicalResponse.status(),
        etag: canonicalResponse.headers()['etag'] ?? null,
        body: await canonicalResponse.text(),
      },
      null,
      2,
    ),
    contentType: 'application/json',
  });

  const runId = (
    await psql(
      `SELECT coalesce(string_agg(run_id::text,','),'')
       FROM app.chat_runs WHERE chat_id='${chatId}' AND kind='answer'`,
    )
  ).trim();
  const liveCaptures = browserStreamCaptures.filter(
    (capture) => capture.runId === runId,
  );
  const captureDeadline = Date.now() + 2_000;
  while (
    Date.now() < captureDeadline &&
    liveCaptures.some((capture) => !capture.complete)
  )
    await new Promise((resolve) => setTimeout(resolve, 50));
  await info.attach(`${label}-browser-live-stream.json`, {
    body: JSON.stringify(liveCaptures, null, 2),
    contentType: 'application/json',
  });

  let streamBody: string;
  try {
    const streamResponse = runId
      ? await page.request.fetch(`${stack().apiUrl}/api/runs/${runId}/events`, {
          headers: {
            origin: stack().frontendUrl,
            accept: 'text/event-stream',
            'x-lexon-stream-recovery': 'snapshot',
          },
          timeout: 10_000,
        })
      : null;
    streamBody = streamResponse
      ? JSON.stringify(
          {
            status: streamResponse.status(),
            recovery:
              streamResponse.headers()['x-lexon-stream-recovery-result'] ??
              null,
            body: await streamResponse.text(),
          },
          null,
          2,
        )
      : 'No answer run id found for chat.';
  } catch (error) {
    streamBody = `Stream recovery probe failed: ${
      error instanceof Error ? error.message : String(error)
    }`;
  }
  await info.attach(`${label}-stream-recovery.txt`, {
    body: streamBody,
    contentType: 'text/plain',
  });
}

type CitationWorld = {
  orgId: string;
  agreementName: string;
  verifiedChat: string;
  unverifiedChat: string;
  ocrChat: string;
  multipleChat: string;
};

async function citationWorld(
  page: Page,
  playwright: Parameters<typeof adilWorld>[1],
  info: TestInfo,
): Promise<CitationWorld> {
  return sharedWorld(page, 'citations', async () => {
    const browserStreamCaptures = observeBrowserRunStreams(page);
    const { orgId } = await adilWorld(page, playwright);
    await signInAs(page, dewi);
    await api(page, '/api/organizations/active', {
      data: { organizationId: orgId },
    });
    await gotoWorkspace(page, 'Dewi');
    const matterId = await createMatter(page, 'Visual citations');
    const agreementName = 'visual-agreement.pdf';
    const scanName = 'visual-scan.pdf';
    const agreement = await uploadMatterPdf(
      page,
      matterId,
      agreementName,
      citationAgreementPdf(),
    );
    const scan = await uploadMatterPdf(
      page,
      matterId,
      scanName,
      pagedTextPdf([
        [
          'We the people affirm this scanned declaration.',
          'The agreement parties obligations are recorded in this scan.',
        ],
      ]),
    );
    await waitVersionStatus(agreement.versionId, 'ready');
    await waitVersionStatus(scan.versionId, 'ready');
    await psql(
      `UPDATE app.document_chunks SET ocr_low_confidence=true WHERE document_version_id='${scan.versionId}'`,
    );

    const verifiedChat = await sendPrompt(
      page,
      'What does the agreement say about the indemnification ceiling?',
    );
    await expect(page.locator('[data-citation-pill]').first()).toBeVisible({
      timeout: 60_000,
    });
    const unverifiedChat = await sendPrompt(
      page,
      'Summarize the payment protection in the agreement.',
    );
    try {
      await expect(
        page.locator('[data-citation-unverified]').first(),
      ).toBeVisible({ timeout: 60_000 });
    } catch (error) {
      try {
        await attachCitationBoundaryDiagnostics(
          info,
          page,
          unverifiedChat,
          'unverified-citation',
          browserStreamCaptures,
        );
      } catch {
        // Diagnostics must never mask the assertion failure they explain.
      }
      throw error;
    }
    const ocrChat = await sendPrompt(
      page,
      'What text appears in the scanned declaration?',
    );
    await expect(page.locator('[data-citation-pill]').first()).toBeVisible({
      timeout: 60_000,
    });
    const multipleChat = await sendPrompt(
      page,
      'Which warranties chain back through the earlier deeds?',
    );
    await expect(page.locator('[data-citation-pill]').first()).toBeVisible({
      timeout: 60_000,
    });
    return {
      orgId,
      agreementName,
      verifiedChat,
      unverifiedChat,
      ocrChat,
      multipleChat,
    };
  });
}

type ZeroCoverageWorld = {
  orgId: string;
  zeroChat: string;
};

async function zeroCoverageWorld(page: Page): Promise<ZeroCoverageWorld> {
  return sharedWorld(page, 'citation-zero', async () => {
    const headers = await authenticateApi(page.request, {
      name: 'Visual Zero',
      email: 'visual-zero@example.test',
    });
    expect(
      (
        await page.request.post(
          `${stack().apiUrl}/api/identity/onboarding/complete`,
          { headers, data: {} },
        )
      ).status(),
    ).toBe(204);
    const created = await page.request.post(
      `${stack().apiUrl}/api/organizations`,
      {
        headers,
        data: { name: 'Visual Zero', slug: 'visual-zero' },
      },
    );
    expect(created.status()).toBe(201);
    const { id: orgId } = (await created.json()) as { id: string };
    await api(page, '/api/organizations/active', {
      data: { organizationId: orgId },
    });
    await gotoWorkspace(page, 'Visual');
    const matterId = await createMatter(page, 'Visual zero');
    const failed = await uploadMatterPdf(
      page,
      matterId,
      'visual-zero-failed.pdf',
      brokenPdf(),
    );
    await waitVersionStatus(failed.versionId, 'failed');
    const zeroChat = await sendPrompt(
      page,
      'Does the agreement have a force majeure clause?',
    );
    await expect(page.locator('[data-coverage-warning]')).toBeVisible({
      timeout: 60_000,
    });
    return { orgId, zeroChat };
  });
}

test('r22 citation, search activity, composer, and viewer states', async ({
  page,
  playwright,
}) => {
  test.setTimeout(600_000);
  const {
    orgId,
    agreementName,
    verifiedChat,
    unverifiedChat,
    ocrChat,
    multipleChat,
  } = await citationWorld(page, playwright, test.info());
  await signInAs(page, dewi);
  await api(page, '/api/organizations/active', {
    data: { organizationId: orgId },
  });
  await gotoWorkspace(page, 'Dewi');

  await captureBrandViews(page, 'chat-search-activity', {
    open: () => openChat(page, verifiedChat),
  });
  await captureBrandViews(page, 'chat-search-activity-expanded', {
    open: async () => {
      await openChat(page, verifiedChat);
      await page.locator('[data-search-activity]').first().click();
      await expect(page.locator('[data-search-activity-detail]')).toBeVisible();
    },
  });
  await captureBrandViews(page, 'chat-citation-verified', {
    open: () => openPopover(page, verifiedChat),
  });
  await captureBrandViews(page, 'document-viewer-citation-jump', {
    open: async () => {
      await openPopover(page, verifiedChat);
      await page
        .locator('[data-citation-popover]')
        .getByRole('link', { name: /Open .* at this citation/ })
        .click();
      await expect(page.locator('canvas').first()).toBeVisible({
        timeout: 30_000,
      });
      // The jump must actually jump: the multi-page agreement lands the
      // citation mid-document with the highlight wrapping one passage among
      // surrounding visible text — the geometry the capture is evidence of.
      await expectCitationJumpLanding(page);
    },
  });
  await captureBrandViews(page, 'chat-citation-unverified', {
    open: () => openPopover(page, unverifiedChat),
  });
  await captureBrandViews(page, 'chat-citation-ocr-warning', {
    open: () => openPopover(page, ocrChat),
  });
  await captureBrandViews(page, 'chat-citations-multiple', {
    open: () => openChat(page, multipleChat),
  });
  await captureBrandViews(page, 'chat-composer-document-selected', {
    open: async () => {
      await page.goto(`${stack().frontendUrl}/workspace`);
      await page.getByRole('button', { name: 'Attach a document' }).click();
      await page
        .getByRole('dialog', { name: 'Choose a document' })
        .getByRole('button', { name: new RegExp(agreementName) })
        .click();
      await expect(page.locator('[data-composer-document]')).toContainText(
        agreementName,
      );
      await page
        .getByRole('textbox', { name: 'Message input' })
        .fill(
          'List every payment obligation in this agreement, with the pasal references.',
        );
    },
  });
});

test('r22 zero-coverage warning state', async ({ page }) => {
  test.setTimeout(300_000);
  const { orgId, zeroChat } = await zeroCoverageWorld(page);
  await api(page, '/api/organizations/active', {
    data: { organizationId: orgId },
  });
  await gotoWorkspace(page, 'Visual');
  await captureBrandViews(page, 'chat-search-activity-zero-coverage', {
    open: () => openChat(page, zeroChat),
  });
});
