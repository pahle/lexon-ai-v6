import { expect, it, vi } from 'vitest';
import { useEditFocusRestore } from '../src/components/assistant-ui/elements/use-edit-focus-restore.js';
import { render, settle, settleUntil } from './render.js';

// chat-thread:376 — the armed focus restore fired while the Edit button was
// still disabled (a server-active run), so focus() no-opped and the target
// stayed armed forever: keyboard focus was lost when the run ended.
it('focuses the armed Edit target once the button becomes enabled, then disarms', async () => {
  const button = document.createElement('button');
  button.disabled = true;
  document.body.append(button);
  const disarm = vi.fn();
  const findButton = () => button;

  const Probe = ({ canFocus }: { canFocus: boolean }) => {
    useEditFocusRestore({ armed: true, canFocus, findButton, disarm });
    return null;
  };

  const view = await render(<Probe canFocus={false} />);
  await settle();
  // Armed but disabled: the attempt must not fire — a disabled focus() is a
  // silent no-op, and firing once is how the target was lost.
  expect(document.activeElement).not.toBe(button);
  expect(disarm).not.toHaveBeenCalled();

  button.disabled = false;
  await view.rerender(<Probe canFocus={true} />);
  await settleUntil(() => document.activeElement === button);
  expect(disarm).toHaveBeenCalled();
  await view.unmount();
  button.remove();
});

it('focuses immediately when the armed target is already enabled', async () => {
  const button = document.createElement('button');
  document.body.append(button);
  const disarm = vi.fn();

  const Probe = () => {
    useEditFocusRestore({
      armed: true,
      canFocus: true,
      findButton: () => button,
      disarm,
    });
    return null;
  };

  const view = await render(<Probe />);
  await settleUntil(() => document.activeElement === button);
  expect(disarm).toHaveBeenCalled();
  await view.unmount();
  button.remove();
});

it('stays armed when the button is missing so a later render can retry', async () => {
  const disarm = vi.fn();
  const button = document.createElement('button');
  let mounted = false;

  const Probe = () => {
    useEditFocusRestore({
      armed: true,
      canFocus: true,
      findButton: () => (mounted ? button : null),
      disarm,
    });
    return null;
  };

  const view = await render(<Probe />);
  await settle();
  expect(disarm).not.toHaveBeenCalled();
  mounted = true;
  document.body.append(button);
  await view.rerender(<Probe />);
  await settleUntil(() => document.activeElement === button);
  expect(disarm).toHaveBeenCalled();
  await view.unmount();
  button.remove();
});
