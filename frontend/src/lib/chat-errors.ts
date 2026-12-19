import {
  ErrorResponseSchema,
  IdentityErrorCodeSchema,
  SafeErrorCodeSchema,
  SafeErrorMessages,
  type IdentityErrorCode,
  type SafeErrorCode,
} from '@lexon/contracts';

const fallbackCode = 'AI_INTERNAL' satisfies SafeErrorCode;
const WireErrorCodeSchema = SafeErrorCodeSchema.or(IdentityErrorCodeSchema);
type WireErrorCode = SafeErrorCode | IdentityErrorCode;

export class QuotaExceededClientError extends Error {
  readonly code = 'org_quota_exceeded' as const;
  constructor(readonly status: number) {
    super('Organization monthly credit limit reached');
    this.name = 'QuotaExceededClientError';
  }
}

export class ChatClientError extends Error {
  constructor(
    readonly code: WireErrorCode,
    readonly status: number,
  ) {
    super(
      (SafeErrorMessages as Record<string, string>)[code] ??
        'Unable to complete the request.',
    );
    this.name = 'ChatClientError';
  }
}

export async function chatClientError(
  response: Response,
): Promise<ChatClientError> {
  try {
    const parsed = ErrorResponseSchema.safeParse(await response.json());
    if (parsed.success) {
      if (parsed.data.error.code === 'org_quota_exceeded')
        return new QuotaExceededClientError(response.status) as never;
      const code = WireErrorCodeSchema.safeParse(parsed.data.error.code);
      if (code.success) return new ChatClientError(code.data, response.status);
    }
  } catch {
    // Use the fixed safe message below for malformed error responses.
  }
  return new ChatClientError(
    response.status === 401 ? 'AI_ACCESS_REVOKED' : fallbackCode,
    response.status,
  );
}

export function safeChatError(code: string | null | undefined): string {
  const parsed = SafeErrorCodeSchema.safeParse(code);
  return parsed.success
    ? SafeErrorMessages[parsed.data]
    : SafeErrorMessages.AI_INTERNAL;
}
