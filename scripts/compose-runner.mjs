import { spawn } from 'node:child_process';
import { root } from './compose-environment.mjs';
export function composeArgs(project, args, files = []) {
  if (!/^lexon-(?:dev|e2e-[a-f0-9]+(?:-[0-9]+)?)$/.test(project))
    throw new Error('Invalid Compose project');
  return [
    'compose',
    '--project-name',
    project,
    '--file',
    root + 'docker-compose.yml',
    ...files.flatMap((file) => ['--file', file]),
    ...args,
  ];
}
export function run(
  command,
  args,
  { env = process.env, quiet = false, capture = false, signal, timeoutMs } = {},
) {
  return new Promise((resolve, reject) => {
    const piped = quiet || capture;
    const child = spawn(command, args, {
      cwd: root,
      env,
      stdio: piped ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      signal,
    });
    let output = '';
    let errorOutput = '';
    const append = (current, chunk) => {
      const next = current + chunk;
      return next.length > 64 * 1024 ? next.slice(-64 * 1024) : next;
    };
    if (piped) {
      child.stdout.on('data', (chunk) => {
        output = append(output, chunk);
        if (capture && !quiet) process.stdout.write(chunk);
      });
      child.stderr.on('data', (chunk) => {
        errorOutput = append(errorOutput, chunk);
        if (capture && !quiet) process.stderr.write(chunk);
      });
    }
    const timer = timeoutMs
      ? setTimeout(() => child.kill('SIGTERM'), timeoutMs)
      : undefined;
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve(output);
      else {
        const detail = errorOutput || output;
        reject(
          new Error(
            `${command} failed (${signal ?? code})${detail ? `\n${detail}` : ''}`,
          ),
        );
      }
    });
  });
}
