import 'reflect-metadata';
import { Controller, Get, Module, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { NestFactory } from '@nestjs/core';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAddinOriginGate } from '../../src/modules/word-addin/addin-origin-gate.js';

// F19 task 7: narrow route-inventory CORS and versioned add-in client
// enforcement. Only the exact add-in origin, only on designated machine
// routes, with only the required headers — never credentials, never the web
// origin, never wildcard or prefix-wide allowance.

const ADDIN_ORIGIN = 'https://addin.lexon.example';
const WEB_ORIGIN = 'https://app.lexon.example';

@Controller()
class ProbeController {
  @Post('word-addin/exchange')
  exchange(@Res({ passthrough: true }) response: Response) {
    response.status(200).json({ ok: true });
  }
  @Post('word-addin/handoff-tickets')
  handoff(@Res({ passthrough: true }) response: Response) {
    response.status(200).json({ ok: true });
  }
  @Get('chats')
  chats(@Res({ passthrough: true }) response: Response) {
    response.status(200).json({ ok: true });
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

async function boot() {
  const app = await NestFactory.create(ProbeModule, { logger: false });
  app.use(
    createAddinOriginGate({
      addinOrigin: ADDIN_ORIGIN,
      minimumVersion: '0.1.0',
      currentVersion: '0.1.0',
    }),
  );
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  return { server: { close: () => app.close() }, origin };
}

// Map the probe paths onto real inventory shapes in the gate config — the
// gate itself defines the inventory; the probes here only register under
// those exact paths.
function preflight(
  origin: string,
  path: string,
  headers: Record<string, string>,
) {
  return fetch(`${origin}${path}`, {
    method: 'OPTIONS',
    headers: {
      origin: ADDIN_ORIGIN,
      'access-control-request-method':
        headers['access-control-request-method'] ?? 'POST',
      'access-control-request-headers':
        headers['access-control-request-headers'] ??
        'authorization,content-type,x-lexon-addin-version',
      ...headers,
    },
  });
}

test('preflight accepts the exact add-in origin on inventory routes only', async ({
  services,
}) => {
  void services;
  const { server, origin } = await boot();
  try {
    // Use a real inventory path: the gate defines them; probe-inventory is
    // NOT in the inventory and must be rejected even for the exact origin.
    const accepted = await preflight(origin, '/api/word-addin/exchange', {});
    expect(accepted.status).toBe(204);
    expect(accepted.headers.get('access-control-allow-origin')).toBe(
      ADDIN_ORIGIN,
    );
    expect(accepted.headers.get('access-control-allow-credentials')).toBeNull();
    const allowedHeaders = (
      accepted.headers.get('access-control-allow-headers') ?? ''
    ).toLowerCase();
    for (const required of [
      'authorization',
      'content-type',
      'x-lexon-addin-version',
      'last-event-id',
    ])
      expect(allowedHeaders).toContain(required);

    for (const path of [
      '/api/word-addin/handoff-tickets',
      '/api/other-route',
      '/api/chats/anything-at-all/extraneous',
    ]) {
      const rejected = await preflight(origin, path, {});
      expect(rejected.status, path).toBe(403);
      expect(rejected.headers.get('access-control-allow-origin')).toBeNull();
    }
  } finally {
    server.close();
  }
});

test('preflight rejects web origin, null origin, and subdomain tricks', async ({
  services,
}) => {
  void services;
  const { server, origin } = await boot();
  try {
    for (const badOrigin of [
      WEB_ORIGIN,
      'null',
      'https://evil.lexon.example',
      'https://addin.lexon.example.evil.example',
      'http://addin.lexon.example',
    ]) {
      const response = await fetch(`${origin}/api/word-addin/exchange`, {
        method: 'OPTIONS',
        headers: {
          origin: badOrigin,
          'access-control-request-method': 'POST',
        },
      });
      expect(response.status, badOrigin).toBe(403);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
    }
  } finally {
    server.close();
  }
});

test('version header enforcement on machine endpoints', async ({
  services,
}) => {
  void services;
  const { server, origin } = await boot();
  try {
    const call = (version: string | null) =>
      fetch(`${origin}/api/word-addin/exchange`, {
        method: 'POST',
        headers: {
          origin: ADDIN_ORIGIN,
          'content-type': 'application/json',
          ...(version ? { 'x-lexon-addin-version': version } : {}),
        },
        body: '{}',
      });
    // Missing and malformed versions are uniform hard failures.
    for (const version of [null, 'garbage', '1.x', '']) {
      const response = await call(version);
      expect(response.status, String(version)).toBe(426);
      const body = (await response.json()) as { error?: { code?: string } };
      expect(body.error?.code).toBe('addin_upgrade_required');
    }
    // Incompatible (below minimum) — same typed failure.
    const ancient = await call('0.0.1');
    expect(ancient.status).toBe(426);
    // Current version passes the gate (downstream 404/405 from the probe
    // harness proves the gate did not block it).
    const current = await call('0.1.0');
    expect(current.status).toBe(200);
    expect(current.headers.get('access-control-allow-origin')).toBe(
      ADDIN_ORIGIN,
    );
  } finally {
    server.close();
  }
});

test('actual responses carry allow-origin only for the exact origin on gated routes', async ({
  services,
}) => {
  void services;
  const { server, origin } = await boot();
  try {
    const good = await fetch(`${origin}/api/word-addin/exchange`, {
      method: 'POST',
      headers: {
        origin: ADDIN_ORIGIN,
        'x-lexon-addin-version': '0.1.0',
        'content-type': 'application/json',
      },
      body: '{}',
    });
    expect(good.headers.get('access-control-allow-origin')).toBe(ADDIN_ORIGIN);
    const bad = await fetch(`${origin}/api/word-addin/exchange`, {
      method: 'POST',
      headers: {
        origin: WEB_ORIGIN,
        'x-lexon-addin-version': '0.1.0',
        'content-type': 'application/json',
      },
      body: '{}',
    });
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
  } finally {
    server.close();
  }
});

test('shared inventory routes validate presented add-in versions but never gate unversioned traffic', async ({
  services,
}) => {
  void services;
  const { server, origin } = await boot();
  try {
    const call = (headers: Record<string, string>) =>
      fetch(`${origin}/api/chats`, { method: 'GET', headers });
    // Web browser traffic: no bearer, no version header — passes the gate
    // untouched (the 200 is the probe controller proving downstream reach).
    const web = await call({ origin: WEB_ORIGIN });
    expect(web.status).toBe(200);
    // Same-origin server-to-server or cookie channel without any origin:
    // also passes — the version contract never binds non-bearer callers.
    const cookie = await call({});
    expect(cookie.status).toBe(200);
    // Bearer WITHOUT the version header passes: platform bearer sessions
    // legitimately use the shared routes and never carry add-in versioning —
    // the contract only binds callers that identify themselves as add-ins.
    const platformBearer = await call({
      authorization: 'Bearer machine-token',
    });
    expect(platformBearer.status).toBe(200);
    // Bearer presenting a malformed add-in version: an add-in identifying
    // itself is held to the compatibility contract — uniform 426.
    const belowMinimum = await call({
      authorization: 'Bearer machine-token',
      'x-lexon-addin-version': '0.0.1',
    });
    expect(belowMinimum.status).toBe(426);
    const malformed = await call({
      authorization: 'Bearer machine-token',
      'x-lexon-addin-version': 'garbage',
    });
    expect(malformed.status).toBe(426);
    // Bearer with the current version passes.
    const current = await call({
      authorization: 'Bearer machine-token',
      'x-lexon-addin-version': '0.1.0',
    });
    expect(current.status).toBe(200);
  } finally {
    server.close();
  }
});
