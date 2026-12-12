// F20 task 4 / Spike S5 (spec Settlement S5): the executable disaster-
// restore drill. Real pgBackRest full backup into an off-site S3 bucket,
// real rclone-crypt object sync, total primary destruction, restore, and two
// mandatory deletion-ledger replay passes — with the RTO measured from
// disaster to fully verified convergence.
import { execFile } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  CreateBucketCommand,
  HeadObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { afterAll, expect, test } from 'vitest';
import {
  bootstrapDatabase,
  configureRuntimeRolePasswords,
  migrateDatabase,
  openBackendClient,
} from '../../src/infrastructure/db/testing/provision.js';
import { exportDeletionLedger } from '../../src/infrastructure/db/index.js';
import {
  EncryptedObjectStorage,
  S3Storage,
} from '../../src/infrastructure/storage/index.js';

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));

const suffix = `${process.pid}-${randomInt(100000)}`;
const name = (base: string) => `lexon-f20-s5-${base}-${suffix}`;
const networkName = name('net');
const scratchPromise = mkdtemp(join(tmpdir(), 'lexon-f20-s5-'));

async function docker(args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync('docker', args, {
      maxBuffer: 64 * 1024 * 1024,
    });
    return stdout.toString().trim();
  } catch (error) {
    const stderr = String((error as { stderr?: string | Buffer }).stderr ?? '');
    if (stderr) process.stdout.write(`[docker-stderr] ${stderr}\n`);
    throw error;
  }
}

const cleanup: Array<() => Promise<void>> = [];
afterAll(async () => {
  for (const step of cleanup.reverse()) await step().catch(() => undefined);
  await docker(['network', 'rm', networkName]).catch(() => undefined);
  await rm(await scratchPromise, { recursive: true, force: true }).catch(
    () => undefined,
  );
  await docker(['rmi', name('pg-image')]).catch(() => undefined);
}, 120000);

function trackContainer(container: string) {
  cleanup.push(async () => {
    await docker(['rm', '-f', '-v', container]).catch(() => undefined);
  });
}
function trackVolume(volume: string) {
  cleanup.push(async () => {
    await docker(['volume', 'rm', volume]).catch(() => undefined);
  });
}

async function hostPort(container: string, internal: number): Promise<number> {
  const out = await docker(['port', container, `${internal}/tcp`]);
  const match = out.match(/:(\d+)/);
  if (!match) throw new Error(`no port mapping for ${container}`);
  return Number(match[1]);
}

async function waitFor(
  probe: () => Promise<boolean>,
  timeoutMs: number,
  label: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await probe().catch(() => false)) return;
    if (Date.now() > deadline) {
      for (const container of await docker([
        'ps',
        '-a',
        '--filter',
        'name=lexon-f20-s5',
        '--format',
        '{{.Names}}',
      ])
        .then((out) => out.split('\n').filter(Boolean))
        .catch(() => [])) {
        const logs = await docker(['logs', '--tail', '25', container]).catch(
          () => '',
        );
        const stderr = await execFileAsync('docker', [
          'logs',
          '--tail',
          '25',
          container,
        ]).catch((error: { stderr?: string }) => ({
          stdout: '',
          stderr: String(error.stderr ?? ''),
        }));
        process.stdout.write(
          `[drill-debug] ${container}: ${logs}\n[drill-debug-err] ${container}: ${stderr.stderr ?? ''}\n`,
        );
      }
      throw new Error(`timeout waiting for ${label}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

const S3_CREDS = { accessKeyId: 'drill', secretAccessKey: 'drillsecret' };

function s3Client(port: number) {
  return new S3Client({
    endpoint: `http://127.0.0.1:${port}`,
    region: 'us-east-1',
    credentials: S3_CREDS,
    forcePathStyle: true,
    maxAttempts: 1,
  });
}

async function startSeaweed(container: string): Promise<number> {
  await docker([
    'run',
    '-d',
    '--name',
    container,
    '--network',
    networkName,
    '-p',
    `127.0.0.1:0:8333`,
    'chrislusf/seaweedfs:4.51',
    'server',
    '-s3',
    '-dir=/data',
    '-ip.bind=0.0.0.0',
    '-master.volumeSizeLimitMB=64',
    '-volume.max=32',
  ]);
  trackContainer(container);
  const port = await hostPort(container, 8333);
  await waitFor(
    async () => {
      try {
        await s3Client(port).send(new CreateBucketCommand({ Bucket: 'probe' }));
        return true;
      } catch {
        return false;
      }
    },
    60000,
    `${container} s3`,
  );
  return port;
}

async function makeBucket(port: number, bucket: string) {
  await s3Client(port)
    .send(new CreateBucketCommand({ Bucket: bucket }))
    .catch(() => undefined);
}

async function pgQuery(url: string, text: string, values?: unknown[]) {
  const client = await openBackendClient(url);
  try {
    return await client.query(text, values);
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function pgTx(
  url: string,
  statements: Array<[string, unknown[]?]>,
): Promise<void> {
  const client = await openBackendClient(url);
  try {
    await client.query('BEGIN');
    for (const [text, values] of statements) await client.query(text, values);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end().catch(() => undefined);
  }
}

test(
  'Spike S5: pgBackRest + rclone-crypt restore drill converges with replay inside the RTO',
  { timeout: 1500000 },
  async () => {
    const scratch = await scratchPromise;
    const ledgerPath = join(scratch, 'deletion-ledger.jsonl');

    // Backend build is needed for the real replay CLI invocation.
    await execFileAsync('pnpm', ['--filter', '@lexon/backend', 'build'], {
      cwd: repoRoot,
      maxBuffer: 16 * 1024 * 1024,
    });

    await docker(['network', 'create', networkName]);

    // Build the real infra/postgres image (pgbackrest 2.60.1 pinned).
    const imagesEnv = await readFile(
      join(repoRoot, 'config/container-images.env'),
      'utf8',
    );
    const postgresImage = imagesEnv
      .match(/^POSTGRES_IMAGE=(.+)$/m)?.[1]
      ?.trim();
    if (!postgresImage) throw new Error('POSTGRES_IMAGE pin missing');
    await execFileAsync(
      'docker',
      [
        'build',
        '--build-arg',
        `POSTGRES_IMAGE=${postgresImage}`,
        '-t',
        name('pg-image'),
        'infra/postgres',
      ],
      { cwd: repoRoot, maxBuffer: 64 * 1024 * 1024 },
    );

    // --- Off-site and primary storage -------------------------------------
    const offsitePort = await startSeaweed(name('offsite-s3'));
    await makeBucket(offsitePort, 'pgbackrest-repo');
    await makeBucket(offsitePort, 'objects-offsite');
    // pgBackRest repo1-type=s3 always speaks TLS (there is no plain-HTTP
    // mode; repo1-storage-verify-tls=n only disables certificate
    // verification), so the pinned Caddy image terminates TLS in front of
    // the plain-HTTP SeaweedFS gateway on the isolated drill network.
    const caddyImage = imagesEnv.match(/^CADDY_IMAGE=(.+)$/m)?.[1]?.trim();
    if (!caddyImage) throw new Error('CADDY_IMAGE pin missing');
    // Caddy terminates TLS with a drill-local self-signed certificate: its
    // internal CA cannot issue for a hostless ':8443' site and pgBackRest
    // does not reliably send SNI, so an explicit cert/key pair is the only
    // shape that handshakes for every client.
    const offload = name('offsite-s3-tls');
    await docker([
      'run',
      '--rm',
      '-v',
      `${scratch}:/certwork`,
      '--entrypoint',
      'openssl',
      name('pg-image'),
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      '/certwork/offsite-key.pem',
      '-out',
      '/certwork/offsite-cert.pem',
      '-days',
      '2',
      '-subj',
      `/CN=${offload}`,
      '-addext',
      `subjectAltName=DNS:${offload}`,
    ]);
    const offloadCaddyfile = join(scratch, 'offsite.Caddyfile');
    await writeFile(
      offloadCaddyfile,
      [
        '{',
        '\tadmin off',
        '}',
        '',
        ':8443 {',
        '\ttls /etc/caddy/offsite-cert.pem /etc/caddy/offsite-key.pem',
        `\treverse_proxy ${name('offsite-s3')}:8333`,
        '}',
        '',
      ].join('\n'),
      { mode: 0o644 },
    );
    await docker([
      'run',
      '-d',
      '--name',
      offload,
      '--network',
      networkName,
      '-v',
      `${offloadCaddyfile}:/etc/caddy/Caddyfile:ro`,
      '-v',
      `${join(scratch, 'offsite-cert.pem')}:/etc/caddy/offsite-cert.pem:ro`,
      '-v',
      `${join(scratch, 'offsite-key.pem')}:/etc/caddy/offsite-key.pem:ro`,
      caddyImage,
    ]);
    trackContainer(offload);
    const primaryS3Port = await startSeaweed(name('primary-s3'));
    await makeBucket(primaryS3Port, 'lexon-objects');

    // --- pgBackRest configuration -----------------------------------------
    const pgbackrestConf = join(scratch, 'pgbackrest.conf');
    await writeFile(
      pgbackrestConf,
      [
        '[global]',
        'repo1-type=s3',
        'repo1-path=/pgbackrest',
        'repo1-s3-bucket=pgbackrest-repo',
        `repo1-s3-endpoint=${name('offsite-s3-tls')}`,
        'repo1-s3-port=8443',
        'repo1-s3-region=us-east-1',
        `repo1-s3-key=${S3_CREDS.accessKeyId}`,
        `repo1-s3-key-secret=${S3_CREDS.secretAccessKey}`,
        'repo1-s3-uri-style=path',
        'repo1-storage-verify-tls=n',
        'repo1-cipher-type=aes-256-cbc',
        'repo1-cipher-pass=drillcipherpass',
        'repo1-retention-full-type=time',
        'repo1-retention-full=35',
        'start-fast=y',
        'process-max=2',
        'log-level-console=warn',
        '',
        '[lexon]',
        'pg1-path=/var/lib/postgresql/data',
        '',
      ].join('\n'),
      { mode: 0o644 },
    );

    // --- Primary postgres ---------------------------------------------------
    const pgVolume = name('pgdata');
    await docker(['volume', 'create', pgVolume]);
    trackVolume(pgVolume);
    const primaryPg = name('primary-pg');
    await docker([
      'run',
      '-d',
      '--name',
      primaryPg,
      '--network',
      networkName,
      '-e',
      'POSTGRES_PASSWORD=drilladmin',
      '-p',
      '127.0.0.1:0:5432',
      '-v',
      `${pgVolume}:/var/lib/postgresql/data`,
      '-v',
      `${pgbackrestConf}:/etc/pgbackrest/pgbackrest.conf:ro`,
      name('pg-image'),
      'postgres',
      '-c',
      'wal_level=replica',
      '-c',
      'archive_mode=on',
      // Archiving starts disabled (the default empty archive_command) and is
      // enabled with ALTER SYSTEM only after stanza-create: a failing
      // archive_command during initdb's bootstrap shutdown hangs pg_ctl and
      // the server never finishes initializing.
      '-c',
      'archive_timeout=60',
    ]);
    trackContainer(primaryPg);
    const primaryPgPort = await hostPort(primaryPg, 5432);
    const adminUrl = `postgresql://postgres:drilladmin@127.0.0.1:${primaryPgPort}/postgres`;
    await waitFor(
      async () => {
        try {
          await pgQuery(adminUrl, 'SELECT 1');
          return true;
        } catch {
          return false;
        }
      },
      120000,
      'primary postgres',
    );

    // --- Real bootstrap + migrations ---------------------------------------
    const migratorPassword = 'drillmigrator';
    await bootstrapDatabase({
      adminUrl,
      databaseName: 'lexon',
      migratorPassword,
    });
    const migratorUrl = `postgresql://lexon_migrator:${migratorPassword}@127.0.0.1:${primaryPgPort}/lexon`;
    await migrateDatabase(migratorUrl);
    await configureRuntimeRolePasswords(migratorUrl, {
      appPassword: 'drillapp',
      authPassword: 'drillauth',
    });
    const appUrl = `postgresql://lexon_app:drillapp@127.0.0.1:${primaryPgPort}/lexon`;

    // --- Seed two orgs and documents ----------------------------------------
    const orgA = randomUUID();
    const orgB = randomUUID();
    const userA = randomUUID();
    const userB = randomUUID();
    const projectA = randomUUID();
    for (const [org, user, tag] of [
      [orgA, userA, 'a'],
      [orgB, userB, 'b'],
    ] as const) {
      await pgTx(migratorUrl, [
        [
          `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
           VALUES ($1,'Drill',$2,true,clock_timestamp(),clock_timestamp(),true,false)`,
          [user, `drill-${tag}-${randomUUID()}@example.test`],
        ],
        [
          `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
           VALUES ($1,'Drill team',$2,clock_timestamp(),'team','active')`,
          [org, `drill-${randomUUID()}`],
        ],
        [
          `INSERT INTO auth.member(organization_id,user_id,role,created_at)
           VALUES ($1,$2,'owner',clock_timestamp())`,
          [org, user],
        ],
      ]);
    }
    await pgQuery(
      migratorUrl,
      `INSERT INTO app.projects(org_id,id,owner_user_id,name,created_at,updated_at)
       VALUES ($1,$2,$3,'Drill matter',clock_timestamp(),clock_timestamp())`,
      [orgA, projectA, userA],
    );

    const seedDocument = async (label: string) => {
      const documentId = randomUUID();
      const versionId = randomUUID();
      const objectKey = `active/${orgA}/${documentId}/${versionId}/original/${versionId}`;
      await pgQuery(
        migratorUrl,
        `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
         VALUES ($1,$2,$3,$4,$5,1)`,
        [orgA, documentId, projectA, userA, label],
      );
      await pgQuery(
        migratorUrl,
        `INSERT INTO app.document_versions(
           org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
           object_key,status,created_by_user_id,ocr_state)
         VALUES ($1,$2,$3,1,$4,'application/pdf',3,decode($5,'hex'),$6,'ready',$7,'done')`,
        [orgA, versionId, documentId, label, 'ab'.repeat(32), objectKey, userA],
      );
      await pgQuery(
        migratorUrl,
        'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
        [orgA, documentId, versionId],
      );
      await pgQuery(
        migratorUrl,
        `INSERT INTO app.document_chunks
           (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no,ocr_low_confidence)
         VALUES ($1,$2,0,$3,'lexon_indonesian',
           to_tsvector('app.lexon_indonesian'::regconfig,$3),$4::jsonb,1,false)`,
        [orgA, versionId, `drill chunk ${label}`, '[]'],
      );
      return { documentId, versionId, objectKey };
    };

    const surviving = await seedDocument('surviving.pdf');
    const deleted = await seedDocument('deleted.pdf');

    // --- Real encrypted multi-segment objects in primary S3 ------------------
    const dekId = randomUUID();
    const dek = new Uint8Array(32).map((_, index) => (index * 7) % 256);
    const storage = new EncryptedObjectStorage(
      new S3Storage({
        endpoint: `http://127.0.0.1:${primaryS3Port}`,
        region: 'us-east-1',
        credentials: S3_CREDS,
        bucket: 'lexon-objects',
      }),
    );
    const plaintextLength = 3 * 64 * 1024 + 123; // >160 KiB, 4 segments
    const survivingPlaintext = new Uint8Array(plaintextLength).map(
      (_, index) => (index * 31 + 7) % 251,
    );
    const objectIdFor = (versionId: string) => versionId;
    await storage.writeActive({
      key: surviving.objectKey,
      orgId: orgA,
      objectId: objectIdFor(surviving.versionId),
      plaintextLength,
      plaintext: survivingPlaintext,
      dekId,
      dek,
    });
    await storage.writeActive({
      key: deleted.objectKey,
      orgId: orgA,
      objectId: objectIdFor(deleted.versionId),
      plaintextLength,
      plaintext: survivingPlaintext,
      dekId,
      dek,
    });

    // --- Real backups ---------------------------------------------------------
    await docker([
      'exec',
      '-u',
      'postgres',
      primaryPg,
      'pgbackrest',
      '--config=/etc/pgbackrest/pgbackrest.conf',
      '--stanza=lexon',
      'stanza-create',
    ]);
    await pgQuery(
      adminUrl,
      `ALTER SYSTEM SET archive_command = 'pgbackrest --config=/etc/pgbackrest/pgbackrest.conf --stanza=lexon archive-push %p'`,
    );
    await pgQuery(adminUrl, 'SELECT pg_reload_conf()');
    await docker([
      'exec',
      '-u',
      'postgres',
      primaryPg,
      'pgbackrest',
      '--config=/etc/pgbackrest/pgbackrest.conf',
      '--stanza=lexon',
      'backup',
      '--type=full',
    ]);
    await pgQuery(adminUrl, 'SELECT pg_switch_wal()');
    await waitFor(
      async () => {
        const info = await docker([
          'exec',
          '-u',
          'postgres',
          primaryPg,
          'pgbackrest',
          '--config=/etc/pgbackrest/pgbackrest.conf',
          '--stanza=lexon',
          'info',
        ]).catch(() => '');
        return info.includes('full backup');
      },
      90000,
      'pgbackrest full backup',
    );

    // rclone sync primary -> crypt offsite
    const rcloneConf = join(scratch, 'rclone.conf');
    const obscure = async (value: string) => {
      const child = execFile('docker', [
        'run',
        '--rm',
        '--user',
        '1000:1000',
        '--read-only',
        '--cap-drop',
        'ALL',
        '--security-opt',
        'no-new-privileges:true',
        '-i',
        'rclone/rclone:1.76.0',
        'obscure',
        '-',
      ]);
      const chunks: Buffer[] = [];
      child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk));
      child.stdin?.end(value);
      await new Promise<void>((resolve, reject) => {
        child.on('close', (code) =>
          code === 0 ? resolve() : reject(new Error('rclone obscure failed')),
        );
        child.on('error', reject);
      });
      return Buffer.concat(
        chunks.map((chunk) =>
          typeof chunk === 'string' ? Buffer.from(chunk) : chunk,
        ),
      )
        .toString('utf8')
        .trim();
    };
    const cryptPass = await obscure('drillcryptpass');
    const cryptSalt = await obscure('drillcryptsalt');
    await writeFile(
      rcloneConf,
      [
        '[source]',
        'type = s3',
        'provider = Other',
        `endpoint = http://${name('primary-s3')}:8333`,
        `access_key_id = ${S3_CREDS.accessKeyId}`,
        `secret_access_key = ${S3_CREDS.secretAccessKey}`,
        '',
        '[offsite]',
        'type = s3',
        'provider = Other',
        `endpoint = http://${name('offsite-s3')}:8333`,
        `access_key_id = ${S3_CREDS.accessKeyId}`,
        `secret_access_key = ${S3_CREDS.secretAccessKey}`,
        '',
        '[offsite-crypt]',
        'type = crypt',
        'remote = offsite:objects-offsite',
        'filename_encryption = standard',
        'directory_name_encryption = true',
        `password = ${cryptPass}`,
        `password2 = ${cryptSalt}`,
        '',
      ].join('\n'),
      { mode: 0o644 },
    );
    const rclone = async (args: string[]) => {
      await docker([
        'run',
        '--rm',
        '--network',
        networkName,
        '--user',
        '1000:1000',
        '--read-only',
        '--cap-drop',
        'ALL',
        '--security-opt',
        'no-new-privileges:true',
        '--tmpfs',
        '/tmp:size=8388608,uid=1000,gid=1000',
        '-v',
        `${rcloneConf}:/config/rclone/rclone.conf:ro`,
        'rclone/rclone:1.76.0',
        ...args,
      ]);
    };
    await rclone([
      'sync',
      'source:lexon-objects',
      'offsite-crypt:',
      '--fast-list',
      '-v',
    ]);

    // --- Post-backup deletion + ledger export ---------------------------------
    {
      const lane = await openBackendClient(appUrl);
      try {
        await lane.query('BEGIN');
        await lane.query(`SELECT set_config('app.org_id',$1,true)`, [orgA]);
        await lane.query(`SELECT set_config('app.user_id',$1,true)`, [userA]);
        const result = await lane.query(
          'SELECT ops.document_mark_deleted($1,$2,$3) AS r',
          [orgA, userA, deleted.documentId],
        );
        expect(result.rows[0]?.r).toBe('deleted');
        await lane.query('COMMIT');
      } finally {
        await lane.end().catch(() => undefined);
      }
    }
    const exported = await exportDeletionLedger({
      migratorUrl,
      outputPath: ledgerPath,
    });
    expect(exported.count).toBe(1);

    // === DISASTER: total primary loss. RTO clock starts here. ==============
    const restoreStartedAt = Date.now();
    await docker(['rm', '-f', '-v', primaryPg]);
    await docker(['rm', '-f', '-v', name('primary-s3')]);
    await docker(['volume', 'rm', pgVolume]).catch(() => undefined);

    // Objects restore into fresh SeaweedFS via real rclone crypt remote.
    const restoredS3 = name('restored-s3');
    const restoredS3Port = await startSeaweed(restoredS3);
    await makeBucket(restoredS3Port, 'lexon-objects');
    const rcloneRestoreConf = join(scratch, 'rclone-restore.conf');
    await writeFile(
      rcloneRestoreConf,
      (await readFile(rcloneConf, 'utf8')).replace(
        `endpoint = http://${name('primary-s3')}:8333`,
        `endpoint = http://${restoredS3}:8333`,
      ),
      { mode: 0o644 },
    );
    await docker(['rm', '-f', name('primary-s3')]).catch(() => undefined);
    await docker([
      'run',
      '--rm',
      '--network',
      networkName,
      '--user',
      '1000:1000',
      '--read-only',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges:true',
      '--tmpfs',
      '/tmp:size=8388608,uid=1000,gid=1000',
      '-v',
      `${rcloneRestoreConf}:/config/rclone/rclone.conf:ro`,
      'rclone/rclone:1.76.0',
      'sync',
      'offsite-crypt:',
      'source:lexon-objects',
      '--fast-list',
      '-v',
    ]);

    // Database restore into a fresh data dir via real pgbackrest restore.
    const pgRestoreVolume = name('pgdata-restored');
    await docker(['volume', 'create', pgRestoreVolume]);
    trackVolume(pgRestoreVolume);
    await docker([
      'run',
      '--rm',
      '--network',
      networkName,
      '-v',
      `${pgRestoreVolume}:/var/lib/postgresql/data`,
      '-v',
      `${pgbackrestConf}:/etc/pgbackrest/pgbackrest.conf:ro`,
      '--entrypoint',
      'sh',
      name('pg-image'),
      '-c',
      'pgbackrest --config=/etc/pgbackrest/pgbackrest.conf --stanza=lexon --type=immediate restore',
    ]);
    const restoredPg = name('restored-pg');
    await docker([
      'run',
      '-d',
      '--name',
      restoredPg,
      '--network',
      networkName,
      '-e',
      'POSTGRES_PASSWORD=drilladmin',
      '-p',
      '127.0.0.1:0:5432',
      '-v',
      `${pgRestoreVolume}:/var/lib/postgresql/data`,
      '-v',
      `${pgbackrestConf}:/etc/pgbackrest/pgbackrest.conf:ro`,
      name('pg-image'),
      'postgres',
      // pgBackRest restores write recovery settings into postgresql.auto.conf
      // and the default recovery_target_action=pause would leave the restored
      // cluster read-only; promote at the consistency point instead.
      '-c',
      'recovery_target_action=promote',
    ]);
    trackContainer(restoredPg);
    const restoredPgPort = await hostPort(restoredPg, 5432);
    const restoredAdminUrl = `postgresql://postgres:drilladmin@127.0.0.1:${restoredPgPort}/postgres`;
    await waitFor(
      async () => {
        try {
          await pgQuery(restoredAdminUrl, 'SELECT 1');
          return true;
        } catch {
          return false;
        }
      },
      120000,
      'restored postgres',
    );
    await pgQuery(restoredAdminUrl, 'SELECT pg_promote()').catch(
      () => undefined,
    );
    const restoredMigratorUrl = `postgresql://lexon_migrator:${migratorPassword}@127.0.0.1:${restoredPgPort}/lexon`;

    // Sanity: the restore resurrected the post-backup-deleted document.
    const resurrected = await pgQuery(
      restoredMigratorUrl,
      'SELECT count(*)::int AS n FROM app.documents WHERE org_id=$1 AND id=$2',
      [orgA, deleted.documentId],
    );
    expect(resurrected.rows[0]?.n).toBe(1);

    // Mandatory deletion-ledger replay CLI — twice.
    const runReplay = async () => {
      const { stdout } = await execFileAsync(
        'node',
        [
          'backend/dist/infrastructure/db/deletion-ledger-command.js',
          'replay',
          '--input',
          ledgerPath,
        ],
        {
          cwd: repoRoot,
          env: {
            ...process.env,
            DATABASE_MIGRATOR_URL: restoredMigratorUrl,
            S3_ENDPOINT: `http://127.0.0.1:${restoredS3Port}`,
            S3_REGION: 'us-east-1',
            S3_ACCESS_KEY: S3_CREDS.accessKeyId,
            S3_SECRET_KEY: S3_CREDS.secretAccessKey,
            S3_BUCKET: 'lexon-objects',
          },
          maxBuffer: 16 * 1024 * 1024,
        },
      ).catch((error: unknown) => {
        const stderr = String(
          (error as { stderr?: string | Buffer }).stderr ?? '',
        );
        throw new Error(`replay CLI failed: ${stderr.slice(0, 2000)}`);
      });
      return JSON.parse(stdout.toString().trim()) as Record<string, number>;
    };
    const first = await runReplay();
    expect(first.documentsDeleted).toBe(1);
    const second = await runReplay();
    expect(second.documentsDeleted).toBe(0);
    expect(second.objectsDeleted).toBe(0);

    const rtoSeconds = (Date.now() - restoreStartedAt) / 1000;
    process.stdout.write(
      `[SPIKE-S5-RTO] restore_drill_rto_seconds=${rtoSeconds.toFixed(1)}\n`,
    );

    // --- Invariant 1: surviving rows intact, RLS isolation -------------------
    const survivorCount = await pgQuery(
      restoredMigratorUrl,
      'SELECT count(*)::int AS n FROM app.documents WHERE org_id=$1 AND id=$2',
      [orgA, surviving.documentId],
    );
    expect(survivorCount.rows[0]?.n).toBe(1);
    const rls = await pgQuery(
      restoredMigratorUrl,
      `SELECT c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
       FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='app' AND c.relname='documents'`,
    );
    expect(rls.rows[0]).toMatchObject({ enabled: true, forced: true });
    const orgBUrl = `postgresql://lexon_app:drillapp@127.0.0.1:${restoredPgPort}/lexon`;
    const crossTenant = await openBackendClient(orgBUrl);
    try {
      await crossTenant.query('BEGIN');
      await crossTenant.query(`SELECT set_config('app.org_id',$1,true)`, [
        orgB,
      ]);
      await crossTenant.query(`SELECT set_config('app.user_id',$1,true)`, [
        userB,
      ]);
      const rows = await crossTenant.query(
        'SELECT count(*)::int AS n FROM app.documents WHERE org_id=$1',
        [orgA],
      );
      expect(rows.rows[0]?.n).toBe(0);
      await crossTenant.query('COMMIT');
    } finally {
      await crossTenant.end().catch(() => undefined);
    }
    const noTenant = await openBackendClient(orgBUrl);
    try {
      const rows = await noTenant.query(
        'SELECT count(*)::int AS n FROM app.documents',
      );
      expect(rows.rows[0]?.n).toBe(0);
    } finally {
      await noTenant.end().catch(() => undefined);
    }

    // --- Invariant 2: encrypted object decrypts, full + range ----------------
    const restoredStorage = new EncryptedObjectStorage(
      new S3Storage({
        endpoint: `http://127.0.0.1:${restoredS3Port}`,
        region: 'us-east-1',
        credentials: S3_CREDS,
        bucket: 'lexon-objects',
      }),
    );
    const fullRead = await restoredStorage.readActive({
      key: surviving.objectKey,
      orgId: orgA,
      objectId: objectIdFor(surviving.versionId),
      dekId,
      dek,
    });
    expect(Buffer.from(fullRead).equals(Buffer.from(survivingPlaintext))).toBe(
      true,
    );
    const rangeRead = await restoredStorage.readActive({
      key: surviving.objectKey,
      orgId: orgA,
      objectId: objectIdFor(surviving.versionId),
      dekId,
      dek,
      range: { start: 60000, endInclusive: 72000 },
    });
    expect(
      Buffer.from(rangeRead).equals(
        Buffer.from(survivingPlaintext.subarray(60000, 72001)),
      ),
    ).toBe(true);

    // --- Invariant 3: deleted document fully purged after replay -------------
    const counts = await pgQuery(
      restoredMigratorUrl,
      `SELECT
         (SELECT count(*)::int FROM app.documents WHERE org_id=$1 AND id=$2) AS docs,
         (SELECT count(*)::int FROM app.document_versions WHERE org_id=$1 AND document_id=$2) AS versions`,
      [orgA, deleted.documentId],
    );
    expect(counts.rows[0]).toMatchObject({ docs: 0, versions: 0 });
    const chunksCount = await pgQuery(
      restoredMigratorUrl,
      `SELECT count(*)::int AS n FROM app.document_chunks
       WHERE org_id=$1 AND document_version_id=$2`,
      [orgA, deleted.versionId],
    );
    expect(chunksCount.rows[0]?.n).toBe(0);
    const head = await s3Client(restoredS3Port)
      .send(
        new HeadObjectCommand({
          Bucket: 'lexon-objects',
          Key: deleted.objectKey,
        }),
      )
      .then(() => 'present')
      .catch((error: { name?: string }) =>
        error.name === 'NotFound' || error.name === 'NoSuchKey'
          ? 'absent'
          : 'error',
      );
    expect(head).toBe('absent');

    // --- Invariant 5: RTO -----------------------------------------------------
    expect(rtoSeconds).toBeLessThan(28800);
  },
);
