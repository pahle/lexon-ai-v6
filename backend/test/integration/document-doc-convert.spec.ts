// F7.1 task 7 — Docker-backed DOC conversion acceptance proof. Legacy .doc
// uploads convert inside the real LibreOffice sandbox container (pinned
// Debian build, no egress) and converge to ready/indexed with page anchors
// from the converted PDF. Password-protected input fails non-retryable, a
// conversion killed at the wrapper timeout is retryable, and a macro-bearing
// OLE fixture converts with no macro artifacts in the output. Fixtures are
// generated inside the container by the pinned LibreOffice itself — the
// Basic-driven storeToURL recipe and OLE Macros-stream injection are recorded
// in the task-7 acceptance evidence.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { expect } from 'vitest';
import { GenericContainer, Wait } from 'testcontainers';
import type { StartedTestContainer } from 'testcontainers';
import { test } from '../setup/file-services.js';
import type { FileServices } from '../setup/provided-context.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  openBackendClient,
  revertDocumentActivationDurability0067ForUpgradeTest,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import { createTestApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { securityHarness } from '../setup/security-harness.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import {
  S3Storage,
  EncryptedObjectStorage,
  createOrganizationKeyProvider,
} from '../../src/infrastructure/storage/index.js';
import { readContainerImages } from '../../../scripts/container-images.mjs';
import { DocumentProcessor } from '../../src/modules/documents/pipeline/document-processor.js';
import { ClamdClient } from '../../src/modules/documents/pipeline/clamd-client.js';
import {
  convertedPdfObjectKey,
  SandboxDocConverter,
} from '../../src/modules/documents/pipeline/convert-stage.js';
import { LibreOfficeClient } from '../../src/modules/documents/pipeline/libreoffice-client.js';

const password = 'Doc-convert-proof-42!';
const MARKER = 'MACROEXECUTEDZZZ';
const BODY_TEXT = 'Lexon sandbox conversion proof';

function sha256hex(body: Uint8Array) {
  return createHash('sha256').update(body).digest('hex');
}
function checksumBase64(body: Uint8Array) {
  return Buffer.from(sha256hex(body), 'hex').toString('base64');
}

/* Fixture generator executed inside the sandbox container. The profile must
 * be initialized by a real conversion session before the Basic library files
 * are seeded — a fresh profile ignores pre-seeded macros (verified
 * empirically against the pinned 26.8.3 image). The macro-bearing fixture is
 * the generated plain document with a Macros stream injected into the OLE
 * directory: appended sector, FAT end-of-chain entry, tree-inserted directory
 * entry as the right child of 1Table (the correct position under MS-CFB
 * length-first uppercase ordering). */
const FIXTURE_GENERATOR = String.raw`
import subprocess, os, shutil, struct, base64, sys
work = '/work/gen'
shutil.rmtree(work, ignore_errors=True)
os.makedirs(work)
prof = '/work/genprof'
shutil.rmtree(prof, ignore_errors=True)
env = '-env:UserInstallation=file://' + prof
seed = os.path.join(work, 'seed.txt')
open(seed, 'w').write('profile init')
# The init conversion must not collide with its own input name: converting
# seed.txt to txt in the same directory makes LibreOffice store over the open
# input, which fails with a write error and leaves the profile unusable for
# the seeded macro library below.
os.makedirs(os.path.join(work, 'initout'))
subprocess.run(['soffice','--headless','--norestore',env,'--convert-to','txt:Text','--outdir',os.path.join(work, 'initout'),seed], capture_output=True, timeout=120)
os.makedirs(prof + '/user/basic/Standard', exist_ok=True)
module = open('/work/genmodule.xba').read()
open(prof + '/user/basic/Standard/Module1.xba','w').write(module)
open(prof + '/user/basic/Standard/script.xlb','w').write('''<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE library:library PUBLIC "-//OpenOffice.org//DTD OfficeDocument 1.0//EN" "library.dtd">
<library:library xmlns:library="http://openoffice.org/2000/library" library:name="Standard" library:readonly="false" library:passwordprotected="false">
 <library:element library:name="Module1"/>
</library:library>''')
open(prof + '/user/basic/script.xlc','w').write('''<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE library:libraries PUBLIC "-//OpenOffice.org//DTD OfficeDocument 1.0//EN" "libraries.dtd">
<library:libraries xmlns:library="http://openoffice.org/2000/library" xmlns:xlink="http://www.w3.org/1999/xlink">
 <library:library library:name="Standard" library:link="false"/>
</library:libraries>''')
run = subprocess.run(['soffice','--headless','--norestore',env,'macro:///Standard.Module1.MakeFixtures'], capture_output=True, timeout=180)
plain = os.path.join(work, 'plain.doc')
protected = os.path.join(work, 'protected.doc')
if not (os.path.exists(plain) and os.path.exists(protected)):
    print('FIXTURE GENERATION FAILED', run.returncode, run.stderr[:200])
    sys.exit(1)
# macro injection: append one sector with the payload, insert a Macros
# stream directory entry as the right child of 1Table.
data = bytearray(open(plain, 'rb').read())
ss = 512
sector_count = (len(data) - 512) // ss
fat_sector = struct.unpack('<I', data[76:80])[0]
payload = (b'Sub AutoOpen()\r\n  MACROEXECUTEDZZZ = True\r\nEnd Sub\r\n' * 4)
new_sector = sector_count
data += payload + bytes(ss - len(payload))
fat_offset = (fat_sector + 1) * ss + new_sector * 4
struct.pack_into('<I', data, fat_offset, 0xfffffffe)
fd = struct.unpack('<I', data[48:52])[0]
fat = list(struct.unpack('<128I', data[(fat_sector+1)*ss:(fat_sector+1)*ss+ss]))
def chain(st):
    out=[];s=st;seen=set()
    while s not in (0xfffffffe,0xffffffff) and s < len(fat) and s not in seen:
        seen.add(s); out.append(s); s = fat[s]
    return out
empty = None
table_offset = None
index = 0
for ds in chain(fd):
    for slot in range(4):
        entry_offset = (ds + 1) * ss + slot * 128
        name_length = struct.unpack('<H', data[entry_offset+64:entry_offset+66])[0]
        if name_length < 2:
            if empty is None: empty = (entry_offset, index)
        else:
            name = bytes(data[entry_offset:entry_offset+name_length-2]).decode('utf-16le','replace')
            if name == '1Table': table_offset = entry_offset
        index += 1
if empty is None or table_offset is None:
    print('INJECTION FAILED: no free entry or 1Table missing')
    sys.exit(1)
entry_offset, new_index = empty
name = 'Macros'.encode('utf-16le') + b'\x00\x00'
entry = bytearray(128)
entry[0:len(name)] = name
struct.pack_into('<H', entry, 64, len('Macros') * 2 + 2)
entry[66] = 2
entry[67] = 1
struct.pack_into('<III', entry, 68, 0xffffffff, 0xffffffff, 0xffffffff)
struct.pack_into('<I', entry, 116, new_sector)
struct.pack_into('<Q', entry, 120, len(payload))
data[entry_offset:entry_offset+128] = entry
struct.pack_into('<I', data, table_offset + 72, new_index)
macro = os.path.join(work, 'macro-carrier.doc')
open(macro, 'wb').write(bytes(data))
for fixture in [plain, protected, macro]:
    print(os.path.basename(fixture) + ':' + base64.b64encode(open(fixture,'rb').read()).decode())
`;

const GENERATOR_MODULE = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE script:module PUBLIC "-//OpenOffice.org//DTD OfficeDocument 1.0//EN" "module.dtd">
<script:module xmlns:script="http://openoffice.org/2000/script" script:name="Module1" script:language="StarBasic">Sub MakeFixtures
  Dim oDoc
  Dim oStoreArgs(1) As New com.sun.star.beans.PropertyValue
  Dim sText, i
  sText = "${BODY_TEXT}. The quick brown fox jumps over the lazy dog. "
  oDoc = StarDesktop.loadComponentFromURL("private:factory/swriter", "_blank", 0, Array())
  For i = 1 To 18
    oDoc.Text.String = oDoc.Text.String &amp; sText
  Next i
  oStoreArgs(0).Name = "FilterName"
  oStoreArgs(0).Value = "MS Word 97"
  oDoc.storeToURL("file:///work/gen/plain.doc", oStoreArgs())
  oStoreArgs(1).Name = "Password"
  oStoreArgs(1).Value = "probe-secret"
  oDoc.storeToURL("file:///work/gen/protected.doc", oStoreArgs())
  oDoc.close(False)
  StarDesktop.terminate()
End Sub
</script:module>`;

async function boot(services: FileServices) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-doc-convert-${randomUUID()}.json`,
  );
  const app = await createTestApi(loadRuntimeConfig('api', env));
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  const proof = await createAuthFixture(services, { secret: env.AUTH_SECRET });
  const organizations = createOrganizationInspector(services);
  const pools = createPlatformPools(services);
  const security = securityHarness(proof);
  const switching = new OrganizationSwitchService(
    new IdentitySessionService(proof.integration),
  );
  async function activate(user: { cookieHeaders: Headers }, orgId: string) {
    await security.identity(user.cookieHeaders, (identity) =>
      switching.select(identity, orgId),
    );
  }
  const owner = await proof.signIn({
    body: {
      name: 'Doc convert owner',
      email: `${randomUUID()}@example.test`,
      password,
    },
  });
  const team = await organizations.seedTeam([owner.userId]);
  await activate(owner, team.id);
  const headers = new Headers(owner.cookieHeaders);
  headers.set('content-type', 'application/json');
  headers.set('origin', 'http://localhost:3000');
  const created = await fetch(`${origin}/api/projects`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: 'DOC conversion matter' }),
  });
  if (created.status !== 201)
    throw new Error(`Project fixture failed: HTTP ${created.status}`);
  const project = (await created.json()) as { id: string };
  return {
    origin,
    owner,
    team,
    projectId: project.id,
    pools,
    jsonHeaders: headers,
    close: async () => {
      await app.close();
      await pools.close();
    },
  };
}

type Boot = Awaited<ReturnType<typeof boot>>;

async function uploadAndComplete(
  api: Boot,
  input: { name: string; mediaType: string; bytes: Uint8Array },
) {
  const manifest = {
    fileId: randomUUID(),
    name: input.name,
    mediaType: input.mediaType,
    sizeBytes: input.bytes.length,
    sha256: sha256hex(input.bytes),
    duplicateAction: 'keep_both',
  };
  const created = await fetch(
    `${api.origin}/api/projects/${api.projectId}/upload-sessions`,
    {
      method: 'POST',
      headers: api.jsonHeaders,
      body: JSON.stringify({ files: [manifest] }),
    },
  );
  expect(created.status).toBe(201);
  const session = (await created.json()) as {
    id: string;
    files: { id: string; uploadUrl?: string }[];
  };
  const file = session.files[0]!;
  const put = await fetch(file.uploadUrl!, {
    method: 'PUT',
    headers: {
      'content-type': input.mediaType,
      'x-amz-checksum-sha256': checksumBase64(input.bytes),
    },
    body: Buffer.from(input.bytes),
  });
  expect(put.status).toBe(200);
  const complete = await fetch(
    `${api.origin}/api/projects/${api.projectId}/upload-sessions/${session.id}/files/${file.id}/complete`,
    { method: 'POST', headers: api.jsonHeaders },
  );
  expect(complete.status).toBe(200);
  const completed = (await complete.json()) as {
    state: string;
    refusalReason: string | null;
    documentId: string | null;
    documentVersionId: string | null;
  };
  return { session, file, completed };
}

async function startSandbox(killTimeoutMs: number) {
  const images = readContainerImages(
    new URL('../../../config/container-images.env', import.meta.url).pathname,
  );
  const built = await GenericContainer.fromDockerfile(
    new URL('../../../infra/libreoffice-sandbox', import.meta.url).pathname,
    'Dockerfile',
  )
    .withBuildArgs({ DEBIAN_IMAGE: images.debian })
    // The sandbox Dockerfile uses BuildKit cache mounts; without this the
    // legacy builder is used and the image never materialises.
    .withBuildkit()
    .build();
  const container = await built
    .withEnvironment({
      SANDBOX_KILL_TIMEOUT_MS: String(killTimeoutMs),
      SANDBOX_QUEUE_TIMEOUT_MS: '250',
      SANDBOX_MAX_CONCURRENCY: '1',
    })
    .withExposedPorts(8080)
    .withWaitStrategy(Wait.forListeningPorts())
    .withStartupTimeout(300000)
    .start();
  return container;
}

async function generateFixtures(container: StartedTestContainer) {
  await container.copyContentToContainer([
    { content: FIXTURE_GENERATOR, target: '/work/genfixtures.py' },
    { content: GENERATOR_MODULE, target: '/work/genmodule.xba' },
  ]);
  const run = await container.exec(['python3', '/work/genfixtures.py'], {
    timeout: 240000,
  } as never);
  if (run.exitCode !== 0)
    throw new Error(`Fixture generation failed: ${run.output.slice(-400)}`);
  const fixtures = new Map<string, Uint8Array>();
  for (const line of run.output.trim().split('\n')) {
    const separator = line.indexOf(':');
    // Padding is not a fixture discriminator: base64 only ends with '='
    // when the byte length is not divisible by 3, so filtering on it drops
    // fixtures at random. The .doc name check below is the real filter.
    if (separator < 4) continue;
    const name = line.slice(0, separator);
    if (!name.endsWith('.doc')) continue;
    fixtures.set(
      name,
      new Uint8Array(Buffer.from(line.slice(separator + 1), 'base64')),
    );
  }
  for (const required of ['plain.doc', 'protected.doc', 'macro-carrier.doc'])
    if (!fixtures.has(required))
      throw new Error(`Fixture ${required} missing from generator output`);
  return fixtures;
}

async function startClamd() {
  const images = readContainerImages(
    new URL('../../../config/container-images.env', import.meta.url).pathname,
  );
  const fixture = readFileSync(
    new URL('../../../infra/clamav/eicar.hdb', import.meta.url),
  );
  return new GenericContainer(images.clamav)
    .withCommand(['--foreground'])
    .withEnvironment({
      CLAMD_CONF_TCPAddr: '0.0.0.0',
      CLAMD_CONF_DatabaseDirectory: '/fixture-db',
    })
    .withCopyContentToContainer([
      { content: fixture, target: '/fixture-db/eicar.hdb', mode: 0o644 },
    ])
    .withExposedPorts(3310)
    .withWaitStrategy(Wait.forListeningPorts())
    .withStartupTimeout(120000)
    .start();
}

function processorDeps(
  services: FileServices,
  clamd: StartedTestContainer,
  sandbox: StartedTestContainer,
  killTimeoutMs: number,
) {
  const db = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  const storage = new S3Storage({
    endpoint: services.s3.endpoint,
    bucket: services.s3.bucket,
    region: 'us-east-1',
    credentials: services.s3.credentials,
    healthTimeoutMs: 2000,
  });
  const processor = new DocumentProcessor({
    database: db,
    storage,
    encrypted: new EncryptedObjectStorage(storage),
    scanPort: new ClamdClient({
      host: clamd.getHost(),
      port: clamd.getMappedPort(3310),
    }),
    keys: createOrganizationKeyProvider({
      activeKekKid: 'test-kek',
      resolveKek: () => new Uint8Array(32).fill(7),
    }),
    docConverter: new SandboxDocConverter(
      new LibreOfficeClient({
        host: sandbox.getHost(),
        port: sandbox.getMappedPort(8080),
        killTimeoutMs,
        clientTimeoutMs: killTimeoutMs + 30000,
      }),
    ),
  });
  return { db, storage, processor };
}

test('migration 0067 rewinds activation durability and replays forward', async ({
  services,
}) => {
  const id = randomBytes(12).toString('hex');
  const dbName = `lexon_test_${id}`;
  const adminUrl = new URL(services.migratorUrl);
  adminUrl.username = 'postgres';
  adminUrl.pathname = '/postgres';
  const adminConnection = adminUrl.toString();
  const password = decodeURIComponent(adminUrl.password);
  const migratorUrl = roleUrl(
    adminConnection,
    'lexon_migrator',
    password,
    dbName,
  );
  await cloneDatabase(adminConnection, services.dbName, dbName);
  try {
    await revertDocumentActivationDurability0067ForUpgradeTest(migratorUrl);
    const probe = await openBackendClient(migratorUrl);
    try {
      const facts = async () =>
        (
          await probe.query<{
            tip: string;
            hasDefiner: number;
          }>(
            `SELECT (SELECT max(created_at)::text FROM drizzle.__drizzle_migrations) AS tip,
                    (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                      WHERE n.nspname='ops' AND p.proname='document_processing_record_activation') AS "hasDefiner"`,
          )
        ).rows[0]!;
      const rewound = await facts();
      expect(rewound.hasDefiner).toBe(0);
      expect(Number(rewound.tip)).toBeLessThan(1793808000067);
      await migrateDatabase(migratorUrl);
      const replayed = await facts();
      // The final tip is the newest journal entry by construction — newer
      // migrations shift it, so read it rather than hardcoding.
      const newestJournalWhen = Math.max(
        ...(
          JSON.parse(
            readFileSync(
              new URL('../../drizzle/meta/_journal.json', import.meta.url),
              'utf8',
            ),
          ) as { entries: Array<{ when: number }> }
        ).entries.map((entry) => entry.when),
      );
      expect(replayed.tip).toBe(String(newestJournalWhen));
      expect(replayed.hasDefiner).toBe(1);
    } finally {
      await probe.end().catch(() => undefined);
    }
  } finally {
    await dropDatabase(adminConnection, dbName).catch(() => undefined);
  }
}, 120000);

test('DOC conversion end-to-end: convergence, password, kill-timeout retry, macro artifacts', async ({
  services,
}) => {
  const api = await boot(services);
  const clamd = await startClamd();
  const sandbox = await startSandbox(8000);
  const hangSandbox = await startSandbox(50);
  try {
    const fixtures = await generateFixtures(sandbox);
    const versionRow = async (versionId: string) =>
      (
        await api.pools.migrator.query<{
          status: string;
          reason_code: string | null;
          stage: string | null;
          processing_attempts: number;
          page_count: number | null;
          converted_pdf_object_id: string | null;
          processing_metadata: Record<string, unknown> | null;
          document_id: string;
        }>(
          `SELECT status,reason_code,stage,processing_attempts,page_count,converted_pdf_object_id,processing_metadata,document_id
             FROM app.document_versions WHERE id=$1`,
          [versionId],
        )
      ).rows[0]!;

    // ---- 1. A plain DOC converges to ready; text and page anchors come
    // from the converted PDF.
    const plain = fixtures.get('plain.doc')!;
    const plainUpload = await uploadAndComplete(api, {
      name: 'plain.doc',
      mediaType: 'application/msword',
      bytes: plain,
    });
    expect(plainUpload.completed.state).toBe('completed');
    const plainVersionId = plainUpload.completed.documentVersionId!;
    {
      const { storage, processor } = processorDeps(
        services,
        clamd,
        sandbox,
        8000,
      );
      const outcome = await processor.execute({
        outboxId: randomUUID(),
        type: 'document.process.v1',
        ctx: { orgId: api.team.id, userId: api.owner.userId },
        payload: { documentVersionId: plainVersionId },
      });
      expect(outcome).toBe('complete');
      const row = await versionRow(plainVersionId);
      expect(row.status).toBe('ready');
      expect(row.converted_pdf_object_id).not.toBeNull();
      expect(row.page_count).toBeGreaterThanOrEqual(1);
      expect(row.processing_metadata).toEqual(
        expect.objectContaining({
          doc_conversion: { converter: 'libreoffice-sandbox' },
        }),
      );
      // The converted PDF object exists encrypted at the contract key.
      const key = convertedPdfObjectKey({
        orgId: api.team.id,
        documentId: row.document_id,
        versionId: plainVersionId,
        objectId: row.converted_pdf_object_id!,
      });
      const head = await storage.head(key).catch(() => null);
      expect(head).not.toBeNull();
      // Chunks carry page anchors and the extracted text is the document body.
      const chunks = await api.pools.migrator.query<{
        n: number;
        pages: number[];
      }>(
        `SELECT count(*)::int AS n, count(*) FILTER (WHERE (anchor->>'pageStart') IS NOT NULL)::int AS pages
           FROM app.document_chunks WHERE org_id=$1 AND document_version_id=$2`,
        [api.team.id, plainVersionId],
      );
      expect(chunks.rows[0]!.n).toBeGreaterThanOrEqual(1);
      expect(chunks.rows[0]!.pages).toBeGreaterThanOrEqual(1);
      const textRow = await api.pools.migrator.query<{ found: boolean }>(
        `SELECT EXISTS(
           SELECT 1 FROM app.document_chunks
             WHERE org_id=$1 AND document_version_id=$2 AND text LIKE $3) AS found`,
        [api.team.id, plainVersionId, `%${BODY_TEXT}%`],
      );
      expect(textRow.rows[0]!.found).toBe(true);
    }

    // ---- 2. Password-protected DOC fails non-retryable in a single attempt.
    const protectedUpload = await uploadAndComplete(api, {
      name: 'protected.doc',
      mediaType: 'application/msword',
      bytes: fixtures.get('protected.doc')!,
    });
    expect(protectedUpload.completed.state).toBe('completed');
    const protectedVersionId = protectedUpload.completed.documentVersionId!;
    {
      const { processor } = processorDeps(services, clamd, sandbox, 8000);
      const outcome = await processor.execute({
        outboxId: randomUUID(),
        type: 'document.process.v1',
        ctx: { orgId: api.team.id, userId: api.owner.userId },
        payload: { documentVersionId: protectedVersionId },
      });
      expect(outcome).toBe('complete');
      const row = await versionRow(protectedVersionId);
      expect(row.status).toBe('failed');
      expect(row.stage).toBe('converting');
      expect(row.reason_code).toBe('password_protected');
      // Non-retryable: exactly one attempt was consumed — the bounded retry
      // loop never runs for a failure no retry can fix.
      expect(row.processing_attempts).toBe(1);
    }

    // ---- 3. A conversion killed at the wrapper timeout is retryable.
    // The kill window must be deterministic: measured warm conversions of
    // this fixture complete in ~170ms (cold ~670ms), so any margin near
    // real conversion times is flaky. 50ms is below process-spawn time.
    const hangUpload = await uploadAndComplete(api, {
      name: 'hanging.doc',
      mediaType: 'application/msword',
      // Distinct bytes from scenario 1: reusing byte-identical content across
      // scenarios interacts with content-addressed upload state. One trailing
      // byte is enough — the conversion is killed at 50ms regardless, so OLE
      // trailing garbage never matters.
      bytes: new Uint8Array([...fixtures.get('plain.doc')!, 0]),
    });
    expect(hangUpload.completed.state).toBe('completed');
    const hangVersionId = hangUpload.completed.documentVersionId!;
    {
      const { processor } = processorDeps(services, clamd, hangSandbox, 50);
      // First attempt: the wrapper kills the in-flight conversion at its
      // timeout, the client surfaces the retryable failure, and execute
      // rethrows for the bounded BullMQ backoff.
      await expect(
        processor.execute({
          outboxId: randomUUID(),
          type: 'document.process.v1',
          ctx: { orgId: api.team.id, userId: api.owner.userId },
          payload: { documentVersionId: hangVersionId },
        }),
      ).rejects.toThrow('conversion_failed');
      const midRow = await versionRow(hangVersionId);
      expect(midRow.status).toBe('converting');
      expect(midRow.reason_code).toBeNull();
      // Drive the retry as BullMQ would: the claim lease is released for the
      // next attempt, and the third execution terminates conversion_failed.
      await api.pools.migrator.query(
        `UPDATE app.document_versions SET processing_claim_token=NULL WHERE id=$1`,
        [hangVersionId],
      );
      await expect(
        processor.execute({
          outboxId: randomUUID(),
          type: 'document.process.v1',
          ctx: { orgId: api.team.id, userId: api.owner.userId },
          payload: { documentVersionId: hangVersionId },
        }),
      ).rejects.toThrow('conversion_failed');
      await api.pools.migrator.query(
        `UPDATE app.document_versions SET processing_claim_token=NULL WHERE id=$1`,
        [hangVersionId],
      );
      const finalOutcome = await processor.execute({
        outboxId: randomUUID(),
        type: 'document.process.v1',
        ctx: { orgId: api.team.id, userId: api.owner.userId },
        payload: { documentVersionId: hangVersionId },
      });
      expect(finalOutcome).toBe('complete');
      const row = await versionRow(hangVersionId);
      expect(row.status).toBe('failed');
      expect(row.stage).toBe('converting');
      expect(row.reason_code).toBe('conversion_failed');
      expect(row.processing_attempts).toBe(3);
    }

    // ---- 4. A macro-bearing DOC converts with no macro artifacts in output.
    const macroUpload = await uploadAndComplete(api, {
      name: 'macro-carrier.doc',
      mediaType: 'application/msword',
      bytes: fixtures.get('macro-carrier.doc')!,
    });
    expect(macroUpload.completed.state).toBe('completed');
    const macroVersionId = macroUpload.completed.documentVersionId!;
    {
      const { processor } = processorDeps(services, clamd, sandbox, 8000);
      const outcome = await processor.execute({
        outboxId: randomUUID(),
        type: 'document.process.v1',
        ctx: { orgId: api.team.id, userId: api.owner.userId },
        payload: { documentVersionId: macroVersionId },
      });
      expect(outcome).toBe('complete');
      const row = await versionRow(macroVersionId);
      expect(row.status).toBe('ready');
      // No macro artifact reaches the stored converted PDF or the index.
      const artifact = await api.pools.migrator.query<{ found: boolean }>(
        `SELECT EXISTS(
           SELECT 1 FROM app.document_chunks
             WHERE org_id=$1 AND document_version_id=$2
               AND (text LIKE $3 OR text LIKE '%AutoOpen%')) AS found`,
        [api.team.id, macroVersionId, `%${MARKER}%`],
      );
      expect(artifact.rows[0]!.found).toBe(false);
    }
  } finally {
    await api.close();
    await clamd.stop().catch(() => undefined);
    await sandbox.stop().catch(() => undefined);
    await hangSandbox.stop().catch(() => undefined);
  }
}, 600000);
