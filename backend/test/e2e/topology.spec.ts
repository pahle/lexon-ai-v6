import { spawn } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { descriptor, docker, containerId } from './runtime-support.js';

/** Streams a docker command's stdout while looking for exact secret strings.
 * The browser bundle is intentionally larger than the small execFile buffer;
 * the scan keeps only a needle-sized tail, so bundle growth cannot weaken or
 * break the credential check. */
async function dockerStdoutContains(
  args: readonly string[],
  needles: readonly string[],
): Promise<boolean> {
  const boundedNeedles = needles.filter((needle) => needle.length > 0);
  if (boundedNeedles.length === 0) return false;
  const tailLength = Math.max(...boundedNeedles.map((needle) => needle.length));
  return await new Promise((resolve, reject) => {
    const child = spawn('docker', [...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdoutTail = '';
    let stderr = '';
    let found = false;
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('Timed out scanning docker output'));
    }, 30_000);
    child.stdout.on('data', (chunk: Buffer) => {
      const text = stdoutTail + chunk.toString('utf8');
      if (boundedNeedles.some((needle) => text.includes(needle))) found = true;
      stdoutTail = text.slice(-tailLength);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8').slice(0, 2000);
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(found);
      else
        reject(
          new Error(
            `docker exited ${code ?? 'without a code'} while scanning assets: ${stderr}`,
          ),
        );
    });
  });
}
const connectScript = `const {connect}=await import('node:net');const socket=connect({host:process.argv[1],port:Number(process.argv[2])});const timer=setTimeout(()=>{socket.destroy();process.exit(2);},1000);socket.once('connect',()=>{clearTimeout(timer);socket.destroy();process.exit(0);});socket.once('error',()=>{clearTimeout(timer);process.exit(1);});`;
test('document worker cannot reach controlled off-network IP while core dependencies remain healthy', async () => {
  const project = descriptor().project;
  for (const [service, networks] of [
    ['document-worker', ['core', 'sandbox']],
    ['frontend', ['edge']],
  ] as const) {
    const actual = JSON.parse(
      await docker([
        'inspect',
        '--format',
        '{{json .NetworkSettings.Networks}}',
        await containerId(service),
      ]),
    );
    expect(Object.keys(actual).sort()).toEqual(
      networks.map((name) => project + '_' + name).sort(),
    );
  }
  const control = await containerId('network-control');
  const ip = await docker([
    'inspect',
    '--format',
    `{{(index .NetworkSettings.Networks "${project}_egress").IPAddress}}`,
    control,
  ]);
  expect(ip).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
  await docker([
    'exec',
    await containerId('api'),
    'node',
    '--input-type=module',
    '-e',
    connectScript,
    ip,
    '7777',
  ]);
  let reachable = true;
  try {
    await docker([
      'exec',
      await containerId('document-worker'),
      'node',
      '--input-type=module',
      '-e',
      connectScript,
      ip,
      '7777',
    ]);
  } catch {
    reachable = false;
  }
  expect(reachable).toBe(false);
  await docker([
    'exec',
    await containerId('document-worker'),
    'node',
    'backend/dist/bootstrap/health-check.js',
    '--mode',
    'readiness',
  ]);
  for (const [host, port] of [
    ['postgres', '5432'],
    ['valkey', '6379'],
    ['seaweedfs', '8333'],
  ])
    await docker([
      'exec',
      await containerId('document-worker'),
      'node',
      '--input-type=module',
      '-e',
      connectScript,
      host!,
      port!,
    ]);
});
test('frontend env and browser assets contain no infrastructure credentials or chat route', async ({
  request,
}) => {
  const api = JSON.parse(
    await docker([
      'inspect',
      '--format',
      '{{json .Config.Env}}',
      await containerId('api'),
    ]),
  ) as string[];
  const credentials = api
    .filter((value) =>
      /^(DATABASE_APP_URL|VALKEY_.*_URL|S3_ACCESS_KEY|S3_SECRET_KEY)=/.test(
        value,
      ),
    )
    .map((value) => value.slice(value.indexOf('=') + 1));
  expect(credentials.length).toBeGreaterThan(3);
  const frontend = await containerId('frontend');
  const environment = JSON.parse(
    await docker(['inspect', '--format', '{{json .Config.Env}}', frontend]),
  ) as string[];
  expect(
    environment.some((value) =>
      /^(DATABASE_|VALKEY_|S3_|OPENROUTER_|.*API_KEY)/.test(value),
    ),
  ).toBe(false);
  const assetScript =
    "import{readdir}from'node:fs/promises';import{createReadStream}from'node:fs';import{once}from'node:events';const root='frontend/.next/static';async function walk(path){for(const entry of await readdir(path,{withFileTypes:true})){const name=path+'/'+entry.name;if(entry.isDirectory())await walk(name);else for await(const chunk of createReadStream(name)){if(!process.stdout.write(chunk))await once(process.stdout,'drain');}}}await walk(root);";
  const assetsContainCredential = await dockerStdoutContains(
    ['exec', frontend, 'node', '--input-type=module', '-e', assetScript],
    credentials,
  );
  expect(assetsContainCredential).toBe(false);
  expect(
    credentials.some((value) => environment.join('\n').includes(value)),
  ).toBe(false);
  const routes = await docker([
    'exec',
    frontend,
    'node',
    '--input-type=module',
    '-e',
    "import{readFile}from'node:fs/promises';process.stdout.write(await readFile('frontend/.next/server/app-paths-manifest.json','utf8'));",
  ]);
  expect(routes).not.toContain('/api/chat');
  expect(
    (
      await request.post(descriptor().frontendUrl + '/api/chat', { data: {} })
    ).status(),
  ).toBe(404);
});
