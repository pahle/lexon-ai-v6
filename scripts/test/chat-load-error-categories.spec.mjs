import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSafeErrorCategory } from '../../backend/test/load/error-categories.mjs';

class IdentityError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
class TenantTransactionTimeoutError extends Error {}
class HttpException extends Error {
  constructor(status) {
    super(`status ${status}`);
    this.status = status;
  }
  getStatus() {
    return this.status;
  }
}

const categorize = createSafeErrorCategory({
  IdentityError,
  TenantTransactionTimeoutError,
  HttpException,
});

test('nested pg pool acquire timeouts are categorized instead of hidden as OtherError', () => {
  const cause = new Error('timeout exceeded when trying to connect');
  const error = new Error('tenant transaction failed', { cause });
  assert.equal(categorize(error), 'PgPoolAcquireTimeout');
});

test('nested tenant transaction timeouts and SQLSTATE causes remain categorized', () => {
  assert.equal(
    categorize(
      new Error('wrapper', { cause: new TenantTransactionTimeoutError() }),
    ),
    'TenantTransactionTimeoutError',
  );
  const sqlstate = Object.assign(new Error('database failure'), {
    code: 'XX999',
  });
  assert.equal(
    categorize(new Error('wrapper', { cause: sqlstate })),
    'Postgres:XX999',
  );
});

test('safe auth and HTTP categories survive wrapping without leaking messages', () => {
  assert.equal(
    categorize(
      new Error('wrapper', { cause: new IdentityError('AUTH_RATE_LIMITED') }),
    ),
    'IdentityError:AUTH_RATE_LIMITED',
  );
  assert.equal(
    categorize(new Error('wrapper', { cause: new HttpException(503) })),
    'HttpException:503',
  );
});

test('cause cycles terminate as OtherError', () => {
  const first = new Error('first');
  const second = new Error('second', { cause: first });
  first.cause = second;
  assert.equal(categorize(first), 'OtherError');
});
