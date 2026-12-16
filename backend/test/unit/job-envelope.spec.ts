import { expect, it } from 'vitest';
import {
  parseJobEnvelope,
  type JobEnvelope,
} from '../../src/modules/platform/index.js';
import { isJobQueue } from '../../src/infrastructure/db/index.js';
const valid: JobEnvelope = {
  outboxId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001',
  type: 'platform.noop.v1',
  ctx: {
    orgId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    userId: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
  },
  payload: { probeId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002' },
};
it('validates a detached deeply immutable metadata envelope', () => {
  const input = structuredClone(valid);
  const job = parseJobEnvelope(input);
  expect(job).toEqual(valid);
  expect(job).not.toBe(input);
  expect(job.ctx).not.toBe(input.ctx);
  expect(job.payload).not.toBe(input.payload);
  expect(Object.isFrozen(job)).toBe(true);
  expect(Object.isFrozen(job.ctx)).toBe(true);
  expect(Object.isFrozen(job.payload)).toBe(true);
  expect(() => Object.assign(job.payload, { probeId: 'modified' })).toThrow(
    TypeError,
  );
  expect(
    Object.hasOwn(
      parseJobEnvelope({ ...valid, ctx: { orgId: valid.ctx.orgId } }).ctx,
      'userId',
    ),
  ).toBe(false);
  expect(
    parseJobEnvelope({ ...valid, ctx: { orgId: valid.ctx.orgId } }).ctx,
  ).toEqual({ orgId: valid.ctx.orgId });
});
it('rejects every invalid ID/type/payload/context without echoing values', () => {
  const invalid = [
    null,
    {},
    { ...valid, outboxId: 'secret-invalid' },
    { ...valid, type: 'other.v1' },
    { ...valid, ctx: { orgId: 'secret-org' } },
    { ...valid, ctx: { ...valid.ctx, userId: 'secret-user' } },
    { ...valid, payload: { probeId: 'secret-probe' } },
    { ...valid, payload: { ...valid.payload, document: 'secret' } },
    { ...valid, ctx: { ...valid.ctx, secret: 'secret' } },
    { ...valid, unexpected: 'secret' },
  ];
  for (const value of invalid)
    expect(() => parseJobEnvelope(value)).toThrow(/^Invalid job envelope$/);
});

it('validates versioned run step envelopes with K3 tenant context only', () => {
  const step = parseJobEnvelope({
    outboxId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003',
    type: 'run.advance.v1',
    ctx: { orgId: valid.ctx.orgId, userId: valid.ctx.userId },
    payload: {
      runId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000004',
      sequence: 2,
      expectedVersion: 3,
    },
  });
  expect(step.type).toBe('run.advance.v1');
  expect(() =>
    parseJobEnvelope({
      ...step,
      payload: { ...step.payload, modelId: 'caller-selected' },
    }),
  ).toThrow('Invalid job envelope');
  expect(() =>
    parseJobEnvelope({
      ...step,
      payload: { ...step.payload, sequence: Number.MAX_SAFE_INTEGER + 1 },
    }),
  ).toThrow('Invalid job envelope');
});

it('round-trips the document processing and cleanup envelopes with tenant context', () => {
  const documentVersionId = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000010';
  const process = parseJobEnvelope({
    outboxId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000011',
    type: 'document.process.v1',
    ctx: { orgId: valid.ctx.orgId, userId: valid.ctx.userId },
    payload: { documentVersionId },
  });
  expect(process.type).toBe('document.process.v1');
  expect(process.payload).toEqual({ documentVersionId });
  const cleanup = parseJobEnvelope({
    outboxId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000012',
    type: 'document.cleanup.v1',
    ctx: { orgId: valid.ctx.orgId, userId: valid.ctx.userId },
    payload: { documentId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000013' },
  });
  expect(cleanup.type).toBe('document.cleanup.v1');
  for (const bad of [
    { type: 'document.process.v1', payload: {} },
    { type: 'document.process.v1', payload: { documentVersionId: 'bad' } },
    {
      type: 'document.process.v1',
      payload: { documentVersionId, objectKey: 'secret' },
    },
    { type: 'document.cleanup.v1', payload: { documentId: 'bad' } },
  ])
    expect(() =>
      parseJobEnvelope({
        outboxId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000014',
        ctx: { orgId: valid.ctx.orgId, userId: valid.ctx.userId },
        ...bad,
      } as never),
    ).toThrow(/^Invalid job envelope$/);
});

it('accepts document as a job queue without changing the AI queue vocabulary', () => {
  expect(isJobQueue('document')).toBe(true);
  expect(isJobQueue('ai-interactive')).toBe(true);
  expect(isJobQueue('ai-batch')).toBe(true);
  expect(isJobQueue('other')).toBe(false);
});

it('accepts ids-only tabular extraction envelopes and rejects payload expansion', () => {
  const payload = {
    reviewId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000020',
    runId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000021',
    rowId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000022',
    generation: 1,
  };
  const job = parseJobEnvelope({
    outboxId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000023',
    type: 'tabular.extract.v1',
    ctx: { orgId: valid.ctx.orgId, userId: valid.ctx.userId },
    payload,
  });
  expect(job.payload).toEqual(payload);
  expect(JSON.stringify(job.payload)).not.toMatch(
    /question|documentText|extractedText|chunk/,
  );
  for (const expanded of [
    { ...payload, question: 'secret question' },
    { ...payload, documentText: 'secret document' },
    { ...payload, generation: 0 },
    { ...payload, generation: Number.MAX_SAFE_INTEGER + 1 },
  ])
    expect(() =>
      parseJobEnvelope({
        outboxId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000023',
        type: 'tabular.extract.v1',
        ctx: { orgId: valid.ctx.orgId, userId: valid.ctx.userId },
        payload: expanded,
      }),
    ).toThrow(/^Invalid job envelope$/);
});
