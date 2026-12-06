// F7 / prototype r19 — pages register their breadcrumb/header content into
// the shell topbar. The chat pages already draw theirs through the chat
// runtime; this context is the general mechanism for non-chat pages (the
// document detail page first: matter chip › document title + actions).
'use client';

import { createContext, type ReactNode } from 'react';

/** Registers header content; pass null to clear. The shell renders the
 * latest node after the sidebar trigger when no chat chrome owns the
 * header. The setter identity is stable for the shell's lifetime. */
export const ShellHeaderContext = createContext<(node: ReactNode) => void>(
  () => undefined,
);
