import { describe, expect, it } from 'vitest';
import { canonicalJson, csvEscape } from '../../src/modules/audit/csv.js';
import { validateAuditEvent } from '../../src/modules/audit/audit-event.js';

describe('F17 CSV discipline', () => {
  it('quotes RFC-4180 control characters', () => {
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('a"b')).toBe('"a""b"');
    expect(csvEscape('a\nb')).toBe('"a\nb"');
  });
  it('prefixes spreadsheet formulas before quoting', () => {
    expect(csvEscape('=cmd')).toBe("'=cmd");
    expect(csvEscape('+cmd')).toBe("'+cmd");
    expect(csvEscape('-2')).toBe("'-2");
    expect(csvEscape('@x')).toBe("'@x");
  });
  it('canonicalizes metadata JSON keys recursively', () => {
    expect(canonicalJson({ b: 2, a: { d: 1, c: 2 } })).toBe(
      '{"a":{"c":2,"d":1},"b":2}',
    );
  });
});

describe('F17 audit taxonomy application validation', () => {
  const base = {
    version: 1,
    eventId: '00000000-0000-4000-8000-000000000001',
    occurredAt: '2026-12-13T00:00:00Z',
    orgId: '00000000-0000-4000-8000-000000000002',
    actorUserId: '00000000-0000-4000-8000-000000000003',
  };
  it('accepts exact quota admission metadata', () => {
    expect(() =>
      validateAuditEvent({
        ...base,
        type: 'organization.quota_admission.v1',
        outcome: 'success',
        metadata: {
          outcome: 'warning',
          usageCredits: '0.80',
          monthlyCreditLimit: '1.00',
          ratioBasisPoints: 8000,
          thresholdBasisPoints: 8000,
        },
      }),
    ).not.toThrow();
  });
  it('rejects free-form content in export requested metadata', () => {
    expect(() =>
      validateAuditEvent({
        ...base,
        type: 'audit.export_requested.v1',
        outcome: 'success',
        metadata: {
          exportId: base.eventId,
          scope: 'organization',
          filterKinds: [],
          actorFilter: false,
          rowLimitVersion: 1,
          prompt: 'forbidden',
        },
      }),
    ).toThrow('Invalid audit event');
  });
});
