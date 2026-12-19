import { describe, expect, it } from 'vitest';
import { IdentityErrorCodeSchema } from '../src/auth.js';
import { SafeErrorCodeSchema } from '../src/error.js';
import {
  CATEGORY_DEFAULT_ACTION,
  ClientErrorCodeSchema,
  ERROR_CODE_REGISTRY,
  ErrorActionSchema,
  ErrorCategorySchema,
  GENERIC_ERROR_CODES,
} from '../src/error-registry.js';
import type { ErrorRegistryEntry } from '../src/error-registry.js';

function safeErrorCodes(): readonly string[] {
  return SafeErrorCodeSchema.options.flatMap((schema) => schema.options);
}

describe('error registry', () => {
  it('registers every non-generic identity and safe error code', () => {
    const codes = [
      ...IdentityErrorCodeSchema.options,
      ...safeErrorCodes(),
    ].filter(
      (code) => !(GENERIC_ERROR_CODES as readonly string[]).includes(code),
    );
    for (const code of codes) expect(ERROR_CODE_REGISTRY).toHaveProperty(code);
  });

  it('does not register generic status-derived codes', () => {
    for (const code of GENERIC_ERROR_CODES)
      expect(ERROR_CODE_REGISTRY).not.toHaveProperty(code);
  });

  it('uses only valid categories and actions', () => {
    const entries: readonly ErrorRegistryEntry[] =
      Object.values(ERROR_CODE_REGISTRY);
    for (const entry of entries) {
      expect(ErrorCategorySchema.safeParse(entry.category).success).toBe(true);
      if (entry.action !== undefined)
        expect(ErrorActionSchema.safeParse(entry.action).success).toBe(true);
    }
  });

  it('provides exactly one valid default action for every category', () => {
    expect(Object.keys(CATEGORY_DEFAULT_ACTION).sort()).toEqual(
      [...ErrorCategorySchema.options].sort(),
    );
    for (const action of Object.values(CATEGORY_DEFAULT_ACTION))
      expect(ErrorActionSchema.safeParse(action).success).toBe(true);
  });

  it('registers every client-produced error code', () => {
    for (const code of ClientErrorCodeSchema.options)
      expect(ERROR_CODE_REGISTRY).toHaveProperty(code);
  });
});
