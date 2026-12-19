import type { z } from 'zod';

export const REQUEST_TIMEOUT_MS = 10_000;

export interface RequestJsonOptions {
  readonly fetch?: typeof fetch | undefined;
  readonly method?: string;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal | undefined;
}

export interface ErrorCorrelation {
  readonly requestId?: string | undefined;
  readonly transport?: true | undefined;
}

type CorrelatedError = Error & {
  code?: string;
  status?: number | null;
  requestId?: string;
  transport?: true;
};

function writeErrorMetadata(
  error: Error,
  metadata: {
    code?: string;
    status?: number | null;
    requestId?: string;
    transport?: true;
  },
): Error {
  const target = error as CorrelatedError;
  if (metadata.code !== undefined) target.code = metadata.code;
  if (metadata.status !== undefined) target.status = metadata.status;
  if (metadata.requestId !== undefined) target.requestId = metadata.requestId;
  if (metadata.transport !== undefined) target.transport = metadata.transport;
  return target;
}

function transportFailure(error: Error): Error {
  return writeErrorMetadata(error, {
    code: 'NETWORK_OFFLINE',
    status: null,
    transport: true,
  });
}

function malformedFailure(error: Error, response: Response): Error {
  const requestId = response.headers.get('x-request-id');
  return writeErrorMetadata(error, {
    code: 'MALFORMED_RESPONSE',
    status: response.status,
    ...(requestId ? { requestId } : {}),
  });
}

/** Same-origin, uncached request with an optional JSON body and a timeout. */
export async function requestJson(
  url: string,
  options: RequestJsonOptions,
  unavailable: () => Error,
): Promise<Response> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  if (typeof navigator !== 'undefined' && navigator.onLine === false)
    throw transportFailure(unavailable());
  try {
    return await (options.fetch ?? globalThis.fetch)(url, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      signal: options.signal
        ? AbortSignal.any([options.signal, timeout])
        : timeout,
      headers: {
        ...(options.body !== undefined
          ? { 'content-type': 'application/json' }
          : {}),
        ...options.headers,
      },
      ...(options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
    });
  } catch {
    throw transportFailure(unavailable());
  }
}

export async function parseJsonResponse<T>(
  response: Response,
  schema: z.ZodType<T> | null,
  invalid: () => Error,
): Promise<T> {
  if (schema === null) return undefined as T;
  try {
    return schema.parse(await response.json());
  } catch {
    throw malformedFailure(invalid(), response);
  }
}
