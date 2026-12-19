import { ErrorResponseSchema, SafeErrorMessages } from '@lexon/contracts';
import type { ErrorCorrelation } from './request-json';

function safeMessage(code: string): string {
  return Object.prototype.hasOwnProperty.call(SafeErrorMessages, code)
    ? SafeErrorMessages[code as keyof typeof SafeErrorMessages]
    : SafeErrorMessages.AI_INTERNAL;
}

export class QuotaExceededClientError extends Error {
  readonly code = 'org_quota_exceeded' as const;
  readonly requestId?: string;
  readonly transport?: true;

  constructor(
    readonly status: number | null,
    metadata: ErrorCorrelation = {},
  ) {
    super('Organization monthly credit limit reached');
    this.name = 'QuotaExceededClientError';
    if (metadata.requestId !== undefined) this.requestId = metadata.requestId;
    if (metadata.transport !== undefined) this.transport = metadata.transport;
  }
}

export class ChatClientError extends Error {
  readonly requestId?: string;
  readonly transport?: true;

  constructor(
    readonly code: string,
    readonly status: number | null,
    metadata: ErrorCorrelation = {},
  ) {
    super(
      code === 'NETWORK_OFFLINE'
        ? 'You are offline. Check your connection and try again.'
        : code === 'MALFORMED_RESPONSE'
          ? 'The server returned an invalid response.'
          : safeMessage(code),
    );
    this.name = 'ChatClientError';
    if (metadata.requestId !== undefined) this.requestId = metadata.requestId;
    if (metadata.transport !== undefined) this.transport = metadata.transport;
  }
}

function correlation(requestId: string | null): ErrorCorrelation {
  return requestId === null ? {} : { requestId };
}

export async function chatClientError(
  response: Response,
): Promise<ChatClientError> {
  const headerRequestId = response.headers.get('x-request-id');
  try {
    const parsed = ErrorResponseSchema.safeParse(await response.json());
    if (parsed.success) {
      const metadata = correlation(parsed.data.requestId ?? headerRequestId);
      if (parsed.data.error.code === 'org_quota_exceeded')
        return new QuotaExceededClientError(response.status, metadata) as never;
      return new ChatClientError(
        parsed.data.error.code,
        response.status,
        metadata,
      );
    }
  } catch {
    // Use the fixed safe malformed-response fallback below.
  }
  return new ChatClientError(
    'MALFORMED_RESPONSE',
    response.status,
    correlation(headerRequestId),
  );
}

export function safeChatError(code: string | null | undefined): string {
  return code ? safeMessage(code) : SafeErrorMessages.AI_INTERNAL;
}
