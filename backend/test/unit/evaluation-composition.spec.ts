import { expect, it, vi } from 'vitest';
import {
  createEvaluationContext,
  prepareEvaluationInfrastructure,
  type EvaluationServices,
} from '../../src/evaluation/index.js';
import {
  acquireTestInfrastructure,
  createSeaweedS3Config,
} from '../../src/infrastructure/db/testing/test-infrastructure.js';
import { PRODUCTION_ENGINE_REGISTRATIONS } from '../../src/modules/chat/run-registry.js';

it('keeps production engine registries limited to approved product profiles', () => {
  expect(PRODUCTION_ENGINE_REGISTRATIONS.profiles.map(({ id }) => id)).toEqual([
    'chat',
    'project-chat',
    // F19: word_chat is an approved product profile served through the same
    // engine; capability gating confines its write surface to word runs.
    'word_chat',
    'tabular-chat',
    'subagent',
    'chat-title',
  ]);
  expect(PRODUCTION_ENGINE_REGISTRATIONS.contexts).toEqual([]);
  expect(PRODUCTION_ENGINE_REGISTRATIONS.tools.map(({ id }) => id)).toEqual([
    'ask_user',
    'deadline_calculator',
    'list_documents',
    'read_documents',
    'find_in_document',
    'search_documents',
    'read_chunk',
    'rename_chat',
    'propose_memory',
    // F14: edit_document registers unconditionally; effective capabilities
    // decide whether a run exposes the approval-gated write.
    'edit_document',
    // F19: registers unconditionally like edit_document — the word_chat-only
    // capability decides whether a run exposes the approval-gated insertion.
    'word_insertion',
    'list_workflows',
    'read_workflow',
    // F11: web research registers unconditionally — the capability seam,
    // not registration, gates model-surface visibility (spec S5).
    'web_search',
    'read_webpage',
    'delegate_subagent',
    // F21: skills tools register identically — effective-capability gating
    // in the run snapshot decides whether the model surface exposes them.
    'load_skill',
    'read_skill_reference',
  ]);
});

it('uses SeaweedFS accessKey credential syntax for generated S3 identities', () => {
  expect(
    JSON.parse(createSeaweedS3Config('fixture-key', 'fixture-secret')),
  ).toEqual({
    identities: [
      {
        name: 'test',
        credentials: [
          { accessKey: 'fixture-key', secretKey: 'fixture-secret' },
        ],
        actions: ['Admin', 'Read', 'Write', 'List', 'Tagging'],
      },
    ],
  });
});

it('shares one infrastructure acquisition until both project leases release', async () => {
  let acquisitions = 0;
  let releases = 0;
  const factory = async () => {
    acquisitions += 1;
    return {
      descriptor: {
        postgresUrl: 'postgresql://fixture.invalid/db',
        valkeyUrl: 'redis://fixture.invalid/0',
        seaweedS3Url: 'http://fixture.invalid',
      } satisfies EvaluationServices,
      release: async () => {
        releases += 1;
      },
    };
  };
  const first = await prepareEvaluationInfrastructure({ acquire: factory });
  const second = await prepareEvaluationInfrastructure({ acquire: factory });
  expect(acquisitions).toBe(1);
  await first.release();
  expect(releases).toBe(0);
  await second.release();
  expect(releases).toBe(1);
});

it('shares infrastructure state across separately loaded module graphs', async () => {
  let acquisitions = 0;
  let releases = 0;
  const factory = async () => {
    acquisitions += 1;
    return {
      descriptor: {
        postgresUrl: 'postgresql://fixture.invalid/db',
        valkeyUrl: 'redis://fixture.invalid/0',
        seaweedS3Url: 'http://fixture.invalid',
      },
      release: async () => {
        releases += 1;
      },
    };
  };
  const first = await acquireTestInfrastructure(factory);
  vi.resetModules();
  const secondModule =
    await import('../../src/infrastructure/db/testing/test-infrastructure.js');
  const second = await secondModule.acquireTestInfrastructure(factory);
  expect(acquisitions).toBe(1);
  await first.release();
  expect(releases).toBe(0);
  await second.release();
  expect(releases).toBe(1);
});

it('does not expose fixture setup messages, stacks, or causes at the public entry', async () => {
  const canaries =
    'bare-secret-canary Authorization: Bearer header-secret-canary server-detail-canary';
  vi.doMock('../../src/evaluation/evaluation-harness.js', () => ({
    createEvaluationHarness: async () => {
      throw new Error(canaries);
    },
  }));
  try {
    let caught: unknown;
    try {
      await createEvaluationContext({
        services: {
          postgresUrl: 'postgresql://fixture.invalid/db',
          valkeyUrl: 'redis://fixture.invalid/0',
          seaweedS3Url: 'http://fixture.invalid',
        },
        fixtureSet: 'deterministic',
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    const error = caught as Error & { cause?: unknown };
    expect(error.message).toBe('Deterministic evaluation setup failed');
    expect(error.stack).toBeUndefined();
    expect(error.cause).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain(canaries);
  } finally {
    vi.doUnmock('../../src/evaluation/evaluation-harness.js');
    vi.resetModules();
  }
});
