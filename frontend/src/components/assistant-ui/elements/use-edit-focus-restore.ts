import { useEffect } from 'react';

/**
 * Fires an armed edit-focus restore exactly once it can land: the target is
 * only focused when the message's Edit button is focusable. While the run is
 * active the button renders `disabled` — `focus()` on a disabled button is a
 * silent no-op — so the attempt must wait for `canFocus` to flip true rather
 * than fire once and leave the target armed forever (chat-thread:376).
 */
export function useEditFocusRestore(options: {
  /** Whether a restore is armed for this message. */
  armed: boolean;
  /** Whether the Edit button is currently focusable (not disabled). */
  canFocus: boolean;
  /** Finds the message's Edit button in the DOM. */
  findButton: () => HTMLButtonElement | null;
  /** Disarms the target once focus landed. */
  disarm: () => void;
}): void {
  const { armed, canFocus, findButton, disarm } = options;
  useEffect(() => {
    if (!armed || !canFocus) return;
    requestAnimationFrame(() => {
      const button = findButton();
      button?.focus();
      if (button === document.activeElement) disarm();
    });
  }, [armed, canFocus, findButton, disarm]);
}
