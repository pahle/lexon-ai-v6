export interface SupportDestination {
  readonly label: string;
  readonly href?: string | undefined;
}

/** Validates the configured support destination without adding user content. */
export function supportDestination(
  value: string | undefined = process.env.NEXT_PUBLIC_LEXON_SUPPORT_URL,
): SupportDestination {
  if (value) {
    try {
      const url = new URL(value);
      const protocol = url.protocol === 'mailto:' || url.protocol === 'https:';
      const hasSubject = /(?:^|[?&])subject=/i.test(value);
      if (protocol && !hasSubject)
        return { label: 'Contact support', href: value };
    } catch {
      // Invalid configuration falls back to the workspace administrator.
    }
  }
  return { label: 'Contact your workspace administrator' };
}
