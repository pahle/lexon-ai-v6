export function createSafeErrorCategory({
  IdentityError,
  TenantTransactionTimeoutError,
  HttpException,
}) {
  const safeAuthErrorCodes = new Set([
    'AUTH_REQUIRED',
    'AUTH_EMAIL_VERIFICATION_REQUIRED',
    'AUTH_2FA_REQUIRED',
    'AUTH_REAUTH_REQUIRED',
    'AUTH_RATE_LIMITED',
    'AUTH_UNAVAILABLE',
  ]);

  return function safeErrorCategory(error) {
    try {
      const seen = new Set();
      let current = error;
      for (let depth = 0; depth < 6 && current && !seen.has(current); depth++) {
        if (typeof current !== 'object') break;
        seen.add(current);
        if (
          current instanceof IdentityError &&
          safeAuthErrorCodes.has(current.code)
        )
          return `IdentityError:${current.code}`;
        if (current instanceof TenantTransactionTimeoutError)
          return 'TenantTransactionTimeoutError';
        if (current instanceof HttpException)
          return `HttpException:${current.getStatus()}`;
        if (
          'code' in current &&
          typeof current.code === 'string' &&
          /^[0-9A-Z]{5}$/u.test(current.code)
        )
          return `Postgres:${current.code}`;
        if (current.message === 'Query read timeout') return 'PgQueryTimeout';
        if (current.message === 'timeout expired') return 'PgConnectionTimeout';
        if (current.message === 'timeout exceeded when trying to connect')
          return 'PgPoolAcquireTimeout';
        current = 'cause' in current ? current.cause : undefined;
      }
    } catch {
      return 'OtherError';
    }
    return 'OtherError';
  };
}
