import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
export interface E2EDescriptor {
  project: string;
  operatorEnvironmentPath: string;
  apiUrl: string;
  publicUrl: string;
  frontendUrl: string;
  /** Compose files the stack started with (scripts/e2e.mjs); absent in old descriptors. */
  composeFiles?: string[];
}
export function descriptor(): E2EDescriptor {
  const input = process.env.LEXON_E2E_DESCRIPTOR;
  if (!input) throw new Error('Run pnpm test:e2e to start an isolated stack');
  const value = JSON.parse(input) as E2EDescriptor;
  if (!/^lexon-e2e-[a-f0-9]+(?:-[0-9]+)?$/.test(value.project))
    throw new Error('Invalid E2E project');
  return value;
}
export async function docker(args: string[]): Promise<string> {
  return (
    await promisify(execFile)('docker', args, {
      timeout: 30000,
      maxBuffer: 16 * 1024 * 1024,
    })
  ).stdout.trim();
}
export async function containerId(service: string): Promise<string> {
  const id = await docker([
    'ps',
    '-a',
    '--filter',
    `label=com.docker.compose.project=${descriptor().project}`,
    '--filter',
    `label=com.docker.compose.service=${service}`,
    '--format',
    '{{.ID}}',
  ]);
  if (!/^[a-f0-9]+$/.test(id))
    throw new Error('Missing or ambiguous E2E service');
  return id;
}

// cgroup v2 memory.peak: the kernel's own high-water mark — no sampler
// resolution to miss a spike between polls. Falls back to memory.current
// on kernels without the counter.
export async function cgroupPeakMemoryBytes(
  container: string,
): Promise<number | null> {
  try {
    const output = await docker([
      'exec',
      container,
      'sh',
      '-c',
      'cat /sys/fs/cgroup/memory.peak 2>/dev/null || cat /sys/fs/cgroup/memory.current',
    ]);
    const peak = /(\d+)/u.exec(output.trim())?.[1];
    return peak === undefined ? null : Number(peak);
  } catch {
    return null;
  }
}
