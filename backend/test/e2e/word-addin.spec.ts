import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { authenticateApi } from './identity-support.js';
import { descriptor } from './runtime-support.js';

async function minimalDocx(text: string): Promise<Buffer> {
  const { zipSync, strToU8 } = await import('fflate');
  const xml = `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`;
  return Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8(
        '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
      '_rels/.rels': strToU8(
        '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      ),
      'word/document.xml': strToU8(xml),
    }),
  );
}

async function readSse(
  url: string,
  bearer: string,
  wanted: (event: Record<string, unknown>) => boolean,
) {
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${bearer}` },
  });
  expect(response.status).toBe(200);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop()!;
    for (const frame of frames) {
      const data = frame
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      if (!data) continue;
      const event = JSON.parse(data) as Record<string, unknown>;
      if (wanted(event)) {
        await reader.cancel();
        return event;
      }
    }
  }
  throw new Error('expected SSE event did not arrive');
}

test('F19 live bearer handoff, word insertion approval, package, outcome, and sign-out', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const stack = descriptor();
  const cookieHeaders = await authenticateApi(page.request, {
    name: 'F19 add-in identity',
  });
  const text = 'Either party may terminate this agreement at any time.';
  const mediaType =
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const bytes = await minimalDocx(text);
  const sha = createHash('sha256').update(bytes);
  const fileId = randomUUID();
  const createdUpload = await page.request.post(
    `${stack.apiUrl}/api/library/personal/files/upload-sessions`,
    {
      headers: cookieHeaders,
      data: {
        files: [
          {
            fileId,
            name: 'f19-source.docx',
            mediaType,
            sizeBytes: bytes.length,
            sha256: sha.digest('hex'),
            duplicateAction: 'keep_both',
          },
        ],
      },
    },
  );
  expect(createdUpload.status()).toBe(201);
  const upload = (await createdUpload.json()) as {
    id: string;
    files: Array<{ id: string; uploadUrl: string }>;
  };
  const put = await page.request.put(upload.files[0]!.uploadUrl, {
    data: bytes,
    headers: {
      'content-type': mediaType,
      'x-amz-checksum-sha256': createHash('sha256')
        .update(bytes)
        .digest('base64'),
    },
  });
  expect(put.ok()).toBe(true);
  const complete = await page.request.post(
    `${stack.apiUrl}/api/library/personal/files/upload-sessions/${upload.id}/files/${fileId}/complete`,
    { headers: cookieHeaders, data: {} },
  );
  expect(complete.status()).toBe(200);
  const documentId = ((await complete.json()) as { documentId: string })
    .documentId;
  await expect
    .poll(
      async () =>
        (
          await page.request.get(
            `${stack.apiUrl}/api/library/personal/files/documents?query=f19-source`,
            { headers: cookieHeaders },
          )
        )
          .json()
          .then(
            (body) =>
              (
                body as {
                  items?: Array<{ currentVersion?: { status?: string } }>;
                }
              ).items?.[0]?.currentVersion?.status,
          ),
      { timeout: 120_000 },
    )
    .toBe('ready');

  const operatorEnvironment = JSON.parse(
    readFileSync(stack.operatorEnvironmentPath, 'utf8'),
  ) as Record<string, string>;
  const addinOrigin = `https://${operatorEnvironment.LEXON_ADDIN_HOST}`;
  const state = randomBytes(32).toString('base64url');
  const ticketResponse = await page.request.post(
    `${stack.apiUrl}/api/word-addin/handoff-tickets`,
    { headers: cookieHeaders, data: { state } },
  );
  expect(ticketResponse.status()).toBe(201);
  const ticket = ((await ticketResponse.json()) as { ticket: string }).ticket;
  const exchanged = await fetch(`${stack.apiUrl}/api/word-addin/exchange`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-lexon-addin-version': '0.1.0',
      origin: addinOrigin,
    },
    body: JSON.stringify({ ticket, state, addinVersion: '0.1.0' }),
  });
  expect(exchanged.status).toBe(200);
  const session = (await exchanged.json()) as {
    bearerToken: string;
    refreshToken: string;
  };
  const headers = {
    authorization: `Bearer ${session.bearerToken}`,
    'content-type': 'application/json',
    'x-lexon-addin-version': '0.1.0',
  };
  const started = await fetch(`${stack.apiUrl}/api/word-addin/chat`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      message: `[f19-word-insertion:${documentId}] revise the notice period`,
      context: {
        selection: text,
        neighboringContext: '',
        documentFingerprint: 'e2e',
      },
      userMessageId: randomUUID(),
      requestId: randomUUID(),
    }),
  });
  expect(started.status).toBe(201);
  const run = (await started.json()) as { chatId: string; runId: string };
  const approval = await readSse(
    `${stack.apiUrl}/api/runs/${run.runId}/events`,
    session.bearerToken,
    (event) => event.type === 'approval-required',
  );
  const operation = approval.operation as {
    operationId: string;
    snapshotHash: string;
    toolName: string;
  };
  expect(operation.toolName).toBe('word_insertion');
  const decision = await fetch(
    `${stack.apiUrl}/api/runs/${run.runId}/operations/${operation.operationId}/decision`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        snapshotHash: operation.snapshotHash,
        action: 'approve',
      }),
    },
  );
  expect(decision.status).toBe(200);
  let pack: Response | null = null;
  await expect
    .poll(
      async () => {
        pack = await fetch(`${stack.apiUrl}/api/word-addin/insertion-package`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            runId: run.runId,
            operationId: operation.operationId,
          }),
        });
        return pack.status;
      },
      { timeout: 45_000, intervals: [250, 500, 1_000, 2_000] },
    )
    .toBe(200);
  const fragment = (await pack!.json()) as {
    ooxml: string;
    bytes: number;
    sha256: string;
  };
  expect(fragment.ooxml).toContain('w:document');
  expect(fragment.bytes).toBeGreaterThan(0);
  const outcomeBody = {
    runId: run.runId,
    operationId: operation.operationId,
    outcome: 'applied',
    method: 'ooxml_attributed',
  };
  for (const expected of ['recorded', 'duplicate']) {
    const outcome = await fetch(
      `${stack.apiUrl}/api/word-addin/insertion-outcome`,
      { method: 'POST', headers, body: JSON.stringify(outcomeBody) },
    );
    expect(outcome.status).toBe(200);
    expect((await outcome.json()).status).toBe(expected);
  }
  const conflict = await fetch(
    `${stack.apiUrl}/api/word-addin/insertion-outcome`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...outcomeBody,
        outcome: 'failed',
        failureCode: 'office_target_stale',
      }),
    },
  );
  expect(conflict.status).toBe(404);
  const signOut = await fetch(`${stack.apiUrl}/api/word-addin/sign-out`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ refreshToken: session.refreshToken }),
  });
  expect(signOut.status).toBe(200);
  const replay = await fetch(
    `${stack.apiUrl}/api/word-addin/insertion-package`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        runId: run.runId,
        operationId: operation.operationId,
      }),
    },
  );
  expect(replay.status).toBe(401);
});
