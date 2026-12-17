import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ChatDetailSchema } from '@lexon/contracts';
import {
  activeRunFrames,
  answer,
  assistantMessage,
  assistantMessageId,
  chatId,
  deepThinkingQuestion,
  expectSolidDestructiveButton,
  fileNames,
  reasoning,
  runId,
  timestamp,
  userMessage,
  userMessageId,
  editDocumentCard,
} from './chat-state-fixtures.js';
import {
  brandViewId,
  isBrandViewPixelLocked,
  isBrandViewSvgSnapshotted,
  snapshotIndicatorSvg,
  assertSvgSnapshotsMatched,
  runBrandAxe,
  runBrandAxeOnHeldClock,
  rethrowLiveStepperError,
  startHeldClockStepper,
  captureBrandViews,
  brandFixedTime,
  type BrandViewport,
} from './brand-visual-support.js';
import {
  closeMenu,
  expectResting,
  gotoWorkspace,
  openMobileSheet,
} from './brand-visual-world.js';
import {
  answerStart,
  calm,
  messageOf,
  openThread,
  reasoningToggle,
  settleAnimations,
  hoverWhenParked,
  startChatStates,
} from './brand-visual-chat-support.js';
import { openMenuReliably } from './visual-support.js';
import { hideDevOverlayOnLoad } from './brand-visual-support.js';

// F4.1 visual set, chat group: the chat thread states and the thinking
// indicator frames.

test.beforeEach(({ page }) => hideDevOverlayOnLoad(page));

test('new chat, Deep thinking, and a starter prompt', async ({
  page,
  playwright,
}) => {
  await startChatStates(page, playwright);
  const openNewChat = async (viewport: BrandViewport) => {
    await gotoWorkspace(page, 'Ayu');
    await expectResting(page, viewport);
    if (viewport === 'desktop')
      await expect(
        page
          .getByRole('group', { name: 'Recent chats' })
          .getByRole('link', { name: fileNames.default, exact: true }),
      ).toBeVisible();
    await expect(
      page.getByRole('group', { name: 'Quick actions' }),
    ).toBeVisible();
  };
  await captureBrandViews(page, 'chat-new', { open: openNewChat });

  let undoHover: (() => void) | undefined;
  await captureBrandViews(page, 'chat-deep-thinking', {
    open: async (viewport) => {
      await openNewChat(viewport);
      await page
        .getByRole('textbox', { name: 'Message input' })
        .fill(deepThinkingQuestion);
      const toggle = page.getByRole('button', { name: 'Deep thinking' });
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await calm(page);
      // The prototype shows the tooltip under the pressed pill.
      // Touch emulation opens no hover tooltip, so only desktop shows it.
      if (viewport === 'desktop')
        undoHover = hoverWhenParked(page, () => toggle);
    },
    close: async () => undoHover?.(),
  });
});

test('completed answers, editing, branches, stopped, and failed runs', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  const env = await startChatStates(page, playwright);
  const answerShown = page.getByText(answerStart);
  const thought = 'Thought for 14 seconds';
  const openAnswer = async () => {
    await openThread(page, env, 'answer-complete', answerShown);
    await expect(reasoningToggle(page, thought)).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    // A thread that fits the viewport rests at its start, where the message
    // sits under the content padding (24px, mobile 16px); a longer one scrolls so the message
    // is flush with the viewport top.
    await expect
      .poll(() =>
        page.evaluate((id) => {
          const viewport = document.querySelector(
            '[data-slot="aui_thread-viewport"]',
          );
          const message = document.querySelector(`[data-message-id="${id}"]`);
          if (!viewport || !message) return null;
          const offset = Math.round(
            message.getBoundingClientRect().top -
              viewport.getBoundingClientRect().top,
          );
          // Thread padding-top: 24px (mobile 16px), LEX-DS-001 v3.1 §5.5.
          const rest = window.innerWidth < 768 ? 16 : 24;
          return Math.abs(offset - rest);
        }, userMessageId),
      )
      .toBeLessThanOrEqual(1);
  };

  await captureBrandViews(page, 'chat-reasoning-collapsed', {
    open: openAnswer,
  });

  await captureBrandViews(page, 'chat-reasoning-open', {
    open: async () => {
      await openAnswer();
      await reasoningToggle(page, thought).click();
      await expect(reasoningToggle(page, thought)).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      await expect(page.getByText(reasoning)).toBeVisible();
      await settleAnimations(page);
    },
  });

  // The action row of the last answer is always visible, so no focus is
  // needed to reveal it; the capture parks focus away from Copy.
  let undoActionsHover: (() => void) | undefined;
  await captureBrandViews(page, 'chat-answer-actions', {
    open: async (viewport) => {
      await openAnswer();
      const copy = page.getByRole('button', { name: 'Copy answer' });
      await expect(copy).toBeVisible();
      await expect(page.locator('[data-slot="aui_message-actions"]')).toHaveCSS(
        'opacity',
        '1',
      );
      // The desktop prototype shows the Copy tooltip on the hovered button.
      if (viewport === 'desktop')
        undoActionsHover = hoverWhenParked(page, () => copy);
    },
    close: async () => undoActionsHover?.(),
  });

  // F4.2 revision 15: the clipboard write is rejected, so Copy shows the
  // alert icon and the tooltip "Could not copy". On mobile the thread scrolls
  // to the bottom so the action row is visible, as the prototype does.
  let undoFailedHover: (() => void) | undefined;
  await captureBrandViews(page, 'chat-copy-failed', {
    open: async (viewport) => {
      await openAnswer();
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: () =>
              Promise.reject(new DOMException('denied', 'NotAllowedError')),
          },
        });
      });
      await page.getByRole('button', { name: 'Copy answer' }).click();
      const failed = page.getByRole('button', {
        name: 'Could not copy. Try again',
      });
      await expect(failed).toBeVisible();
      if (viewport === 'mobile')
        await page
          .locator('[data-slot="aui_thread-viewport"]')
          .evaluate((element) => {
            element.style.scrollBehavior = 'auto';
            element.scrollTop = element.scrollHeight;
          });
      await expect(failed).toBeInViewport();
      undoFailedHover = hoverWhenParked(page, () => failed);
    },
    close: async () => undoFailedHover?.(),
  });

  await captureBrandViews(page, 'chat-edit', {
    keepFocus: true,
    open: async () => {
      await openAnswer();
      const message = messageOf(page, userMessageId);
      await message.getByRole('button', { name: 'Edit message' }).click();
      await expect(
        page.getByRole('textbox', { name: 'Edit message input' }),
      ).toBeVisible();
      await expect(
        page.getByRole('textbox', { name: 'Edit message input' }),
      ).toBeFocused();
    },
  });

  const editedLeaf = '00000000-0000-4000-8000-000000000105';
  // The branch picker shows whenever a message has several branches, so the
  // state needs no focus and the capture parks it.
  await captureBrandViews(page, 'chat-branch', {
    open: async () => {
      await openThread(
        page,
        env,
        'edited-branch',
        page.getByText('2 / 2', { exact: true }).first(),
      );
      await expect(
        messageOf(page, editedLeaf).getByRole('button', {
          name: 'Previous branch',
        }),
      ).toBeVisible();
    },
  });

  await captureBrandViews(page, 'chat-stopped', {
    open: async () => {
      await openThread(
        page,
        env,
        'stopped',
        page.getByText('You stopped this response.', { exact: true }),
      );
    },
  });

  await captureBrandViews(page, 'chat-error', {
    open: async () => {
      await openThread(
        page,
        env,
        'run-error',
        page.locator('#main').getByRole('alert'),
      );
      await expect(page.locator('#main').getByRole('alert')).toContainText(
        'The response could not be completed.',
      );
    },
  });
});

test('chat menus, rename, delete, and the Recent menu', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  const env = await startChatStates(page, playwright);
  const answerShown = page.getByText(answerStart);
  const pill = page.getByRole('button', { name: 'Chat actions', exact: true });
  const renameItem = page.getByRole('menuitem', { name: 'Rename' });
  const openPillMenu = async () => {
    await openThread(page, env, 'answer-complete', answerShown);
    await expect(pill).toBeEnabled();
    await openMenuReliably(page, pill, renameItem, 'floating chat menu');
  };
  const closePillMenu = async () => {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
  };

  await captureBrandViews(page, 'chat-floating-menu', {
    keepFocus: true,
    open: async () => {
      await openPillMenu();
      await expect(
        page.getByRole('menuitem', { name: 'Delete' }),
      ).toBeVisible();
    },
    close: closePillMenu,
  });

  await captureBrandViews(page, 'chat-rename', {
    keepFocus: true,
    open: async () => {
      await openPillMenu();
      await renameItem.click();
      const dialog = page.getByRole('dialog', { name: 'Rename chat' });
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByRole('textbox', { name: 'Chat title' }),
      ).toBeFocused();
      // The prototype shows the caret, not the select-all highlight; collapse
      // the selection for the capture only.
      await dialog
        .getByRole('textbox', { name: 'Chat title' })
        .evaluate((el: HTMLInputElement) =>
          el.setSelectionRange(el.value.length, el.value.length),
        );
      await settleAnimations(page);
    },
    close: async () => {
      await page.keyboard.press('Escape');
      await expect(
        page.getByRole('dialog', { name: 'Rename chat' }),
      ).toBeHidden();
    },
  });

  await captureBrandViews(page, 'chat-delete', {
    keepFocus: true,
    open: async () => {
      await openPillMenu();
      await page.getByRole('menuitem', { name: 'Delete' }).click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toBeVisible();
      await expectSolidDestructiveButton(
        dialog.getByRole('button', { name: 'Delete chat', exact: true }),
      );
      await settleAnimations(page);
    },
    close: async () => {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('alertdialog')).toBeHidden();
    },
  });

  const recentTrigger = page.getByRole('button', {
    name: `Chat actions for ${fileNames.acquisition}`,
  });
  await captureBrandViews(page, 'recent-menu', {
    keepFocus: true,
    open: async (viewport) => {
      await openThread(page, env, 'answer-complete', answerShown);
      if (viewport === 'mobile') await openMobileSheet(page);
      await openMenuReliably(
        page,
        recentTrigger,
        renameItem,
        'Recent chat menu',
      );
      await expect(
        page.getByRole('menuitem', { name: 'Delete' }),
      ).toBeVisible();
    },
    close: async (viewport) => {
      await closeMenu(page, viewport);
    },
  });
});
/**
 * Holds the page clock still for states whose indicator expires on a timer
 * (the copied check, the feedback toast). The clock is installed once, resumed
 * for each load, and paused 100 ms after the click; the one-millisecond steps
 * that let axe finish are counted and bounded far below the timer.
 */
function frozenClock(page: Page) {
  let stepper: ReturnType<typeof startHeldClockStepper> | undefined;
  return {
    install: () => page.clock.install({ time: new Date(brandFixedTime) }),
    resume: () => page.clock.resume(),
    async hold() {
      // Pause just after the current fake instant. A far-future pause would
      // run the copied and toast timers to completion before the capture.
      const now = await page.evaluate(() => Date.now());
      await page.clock.pauseAt(new Date(now + 100));
      stepper = startHeldClockStepper(page);
    },
    async release() {
      const stepperError = await stepper?.stop();
      rethrowLiveStepperError(page, stepperError);
      expect(
        stepper?.steps() ?? 0,
        'fake milliseconds advanced during the capture',
      ).toBeLessThan(2000);
    },
  };
}

// A click on an action below the fold scrolls the thread (Playwright brings
// the target into view). The states show the thread as it opened, so the
// scroll position is saved before the click and put back after it.
const threadScroll = (page: Page) => ({
  save: () =>
    page.evaluate(
      () =>
        document.querySelector('[data-slot="aui_thread-viewport"]')
          ?.scrollTop ?? 0,
    ),
  restore: (top: number) =>
    page.evaluate((value) => {
      const viewport = document.querySelector<HTMLElement>(
        '[data-slot="aui_thread-viewport"]',
      );
      if (!viewport) return;
      viewport.style.scrollBehavior = 'auto';
      viewport.scrollTop = value;
      viewport.style.scrollBehavior = '';
    }, top),
});

test('copied answer and given feedback hold their timers', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  const env = await startChatStates(page, playwright);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: env.stack.frontendUrl,
  });
  const clock = frozenClock(page);
  await clock.install();
  const load = async () => {
    await clock.resume();
    env.state = 'answer-complete';
    const response = await page.goto(
      `${env.stack.frontendUrl}/chats/${chatId}`,
    );
    expect(response?.status()).toBe(200);
    await expect(page.getByText(answerStart)).toBeVisible();
  };

  let undoCopiedHover: (() => void) | undefined;
  await captureBrandViews(page, 'chat-copied', {
    // clock.hold() below starts the stepper before the capture and
    // clock.release() stops it after, so the capture-time axe scan is
    // concurrent with it and must run in legacy mode (see runBrandAxe).
    axeLegacy: true,
    open: async (viewport) => {
      await load();
      const scroll = threadScroll(page);
      const top = await scroll.save();
      // Hover first, so the tooltip opens before the clock is held and then
      // reads "Copied" after the click.
      const copyButton = page.getByRole('button', { name: 'Copy answer' });
      if (viewport === 'desktop') await copyButton.hover();
      await copyButton.click();
      await scroll.restore(top);
      // The accessible name changes to "Copied" while the confirmation shows.
      const copied = page.getByRole('button', { name: 'Copied' });
      await expect(copied.locator('svg.lucide-check')).toBeVisible();
      await expect(copied).toHaveText('Copied');
      await clock.hold();
      if (viewport === 'desktop')
        undoCopiedHover = hoverWhenParked(page, () => copied);
    },
    close: () => {
      undoCopiedHover?.();
      return clock.release();
    },
  });

  await captureBrandViews(page, 'chat-feedback', {
    // Same stepper overlap as chat-copied: clock.hold() in the open hook,
    // clock.release() in the close hook, the capture-time scan in between.
    axeLegacy: true,
    open: async () => {
      await load();
      const scroll = threadScroll(page);
      const top = await scroll.save();
      const good = page.getByRole('button', { name: 'Good answer' });
      await good.click();
      await scroll.restore(top);
      await expect(good).toHaveAttribute('aria-pressed', 'true');
      const toast = page.locator('[data-sonner-toast]');
      await expect(toast).toContainText('Thanks for your feedback.');
      await clock.hold();
      await settleAnimations(page);
    },
    close: () => clock.release(),
  });
});

// One turn, as the prototype shows it. A capture-only filler below the answer
// makes the thread scrollable, so the thread can rest at its start with the
// scroll-to-latest button showing.
function streamingTree() {
  return ChatDetailSchema.parse({
    id: chatId,
    title: fileNames.newChat,
    messages: [userMessage(), assistantMessage('streaming-answer')],
    viewedLeafId: assistantMessageId,
    access: 'owner',
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

test('streaming, reconnecting, and loading chat threads', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  const env = await startChatStates(page, playwright);

  await page.route(
    (url) => url.pathname === `/api/chats/${chatId}`,
    (route) =>
      route.request().method() === 'GET' && env.state === 'streaming-scroll'
        ? route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(streamingTree()),
          })
        : route.fallback(),
  );
  let cursor: { x: number; y: number; width: number; height: number } | null =
    null;
  const openStreaming = async (viewport: BrandViewport) => {
    await openThread(
      page,
      env,
      'streaming-scroll',
      page.getByRole('button', { name: 'Stop generating' }),
      '?capture_state=streaming-answer',
    );
    await expect(page.getByText('Thought for 8 seconds')).toBeVisible();
    await page.addStyleTag({
      content: '[data-slot="aui_message-group"] { padding-bottom: 1400px; }',
    });
    const viewportBox = page.locator('[data-slot="aui_thread-viewport"]');
    // Wait until the thread is pinned to the bottom and has stopped
    // changing size, so nothing later pulls it back down.
    await viewportBox.evaluate(async (element) => {
      const frame = () =>
        new Promise<void>((done) => requestAnimationFrame(() => done()));
      let still = 0;
      let last = '';
      for (let tries = 0; still < 30 && tries < 600; tries++) {
        await frame();
        const next = `${element.scrollHeight}|${element.scrollTop}`;
        still = next === last ? still + 1 : 0;
        last = next;
      }
    });
    await page.mouse.move(viewport === 'desktop' ? 840 : 195, 400);
    await viewportBox.evaluate((element) => {
      element.style.scrollBehavior = 'auto';
      element.scrollTop = 0;
      element.dispatchEvent(new Event('scroll'));
    });
    await expect(
      page.getByRole('button', { name: 'Scroll to bottom' }),
    ).toBeVisible();
    await expect
      .poll(() => viewportBox.evaluate((element) => element.scrollTop))
      .toBe(0);
    // The streaming cursor after the last word animates (DS 5.6): its box
    // goes into the mask sidecar, next to the prototype's masked caret.
    cursor = await page.evaluate(() => {
      const items = document.querySelectorAll('[data-role="assistant"] li');
      const last = items[items.length - 1];
      if (!last) return null;
      const range = document.createRange();
      range.selectNodeContents(last);
      const rects = range.getClientRects();
      const end = rects[rects.length - 1];
      return end
        ? { x: end.right - 2, y: end.top - 2, width: 24, height: 24 }
        : null;
    });
  };
  // The sidecar sits next to the png wherever captureBrandView wrote it —
  // .cache locally, the committed review set when CI=true.
  const closeStreaming = async (_viewport: BrandViewport, captured: string) => {
    const sidecar = `${captured}.masks.json`;
    if (!cursor || !existsSync(sidecar)) return;
    const rects = JSON.parse(readFileSync(sidecar, 'utf8')) as object[];
    writeFileSync(sidecar, `${JSON.stringify([...rects, cursor])}\n`);
  };

  await captureBrandViews(page, 'chat-streaming-scroll', {
    open: openStreaming,
    close: closeStreaming,
  });

  // F4.2 revision 15: the user tried to send while the answer was arriving.
  await captureBrandViews(page, 'chat-composer-running', {
    open: async (viewport) => {
      await openStreaming(viewport);
      const input = page.getByRole('textbox', { name: 'Message input' });
      await input.fill('Bagaimana jika salah satu pihak masih di bawah umur?');
      await input.press('Enter');
      await expect(
        page.getByText('Wait for the answer to finish, or stop it.'),
      ).toBeVisible();
      await expect(input).toHaveValue(
        'Bagaimana jika salah satu pihak masih di bawah umur?',
      );
    },
    close: closeStreaming,
  });

  await captureBrandViews(page, 'chat-reconnecting', {
    open: async () => {
      await openThread(
        page,
        env,
        'reconnecting',
        page.getByRole('button', { name: 'Stop generating' }),
        '?capture_state=reconnecting',
      );
      await expect(
        page.getByText(/Pasal 1320 KUHPerdata menetapkan/).first(),
      ).toBeVisible();
      await expect(page.getByText('Reconnecting…')).toHaveCount(0);
      const disconnected = await page.evaluate(
        () =>
          (
            window as Window & { __chatVisualDisconnectRun?: () => boolean }
          ).__chatVisualDisconnectRun?.() ?? false,
      );
      expect(disconnected).toBe(true);
      await expect(page.getByText('Reconnecting…')).toBeVisible();
      // The prototype shows the scroll-to-latest button here too. The filler
      // goes below the status line, so the line stays in view at the top.
      await page.addStyleTag({
        content:
          '[data-slot="aui_message-group"] + [role="status"] { padding-bottom: 1400px; }',
      });
      await expect(
        page.getByText('Connection lost. Reconnecting…'),
      ).toBeInViewport();
      const thread = page.locator('[data-slot="aui_thread-viewport"]');
      await thread.evaluate((element) => {
        element.style.scrollBehavior = 'auto';
        element.scrollTop = 0;
        element.dispatchEvent(new Event('scroll'));
      });
      await expect(
        page.getByRole('button', { name: 'Scroll to bottom' }),
      ).toBeVisible();
    },
  });

  // The thread request is held by a gated route, so the loading state stays
  // open for as long as the captures need and never depends on a timer.
  let release!: () => void;
  const gate = new Promise<void>((done) => (release = done));
  await page.route(
    (url) => url.pathname === `/api/chats/${chatId}`,
    async (route) => {
      if (route.request().method() !== 'GET' || env.state !== 'thread-loading')
        return route.fallback();
      await gate;
      await route.abort().catch(() => undefined);
    },
  );
  try {
    await captureBrandViews(page, 'chat-thread-loading', {
      open: async () => {
        env.state = 'thread-loading';
        await page.clock.setFixedTime(brandFixedTime);
        await page.goto(`${env.stack.frontendUrl}/chats/${chatId}`);
        await expect(
          page.locator('#main [data-slot="aui_thread-history-skeleton"]'),
        ).toBeVisible();
      },
    });
  } finally {
    release();
  }
});

// F5 revision 17: the tool rows, docked question/approval panels, and
// decision records of the three production tools (deadline_calculator,
// ask_user, rename_chat). The paused and running states resume the
// deterministic snapshot stream (chat-state-fixtures.ts f5RunFrames); the
// decided states are plain completed trees whose `operations` rebuild the
// records. The streamed states keep their text part open, so streaming
// carets sit after the pre-text and in the still-empty next part — their
// boxes join the masks sidecar, as the prototype shows no caret there.
test('F5 tool rows, question docks, approvals, and decision records', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  const env = await startChatStates(page, playwright);
  const dock = page.locator('[data-slot="operation-dock"]');
  const record = page.locator('[data-slot="decision-record"]');

  // The sidecar sits next to the png wherever captureBrandView wrote it —
  // .cache locally, the committed review set when CI=true.
  const closeStreamed = async (_viewport: BrandViewport, captured: string) => {
    const sidecar = `${captured}.masks.json`;
    if (!existsSync(sidecar)) return;
    // Every running markdown gets a block caret: after the last child when it
    // has content, at the element's start when it is the still-empty part a
    // resumed stream keeps open after the tool row.
    const carets = await page.evaluate(() => {
      const out: { x: number; y: number; width: number; height: number }[] = [];
      for (const markdown of document.querySelectorAll(
        '.aui-md[data-status="running"]',
      )) {
        const last = markdown.lastElementChild;
        if (!last) {
          const box = markdown.getBoundingClientRect();
          if (box.width > 0 && box.height > 0)
            out.push({
              x: box.x - 2,
              y: box.y - 2,
              width: 20,
              height: 24,
            });
          continue;
        }
        const range = document.createRange();
        range.selectNodeContents(last);
        const rects = range.getClientRects();
        const end = rects[rects.length - 1];
        if (end)
          out.push({
            x: end.right - 2,
            y: end.top - 2,
            width: 24,
            height: 24,
          });
      }
      return out;
    });
    if (carets.length === 0) return;
    const rects = JSON.parse(readFileSync(sidecar, 'utf8')) as object[];
    writeFileSync(sidecar, `${JSON.stringify([...rects, ...carets])}\n`);
  };

  // A paused run docks its panel above the composer; the Recent row of the
  // waiting chat carries the primary dot (desktop only: the mobile sheet is
  // closed). "Or reply in your own words…" is the question dock's hint — an
  // approval dock keeps the default placeholder (r17 round 3).
  const openAwaiting = async (
    viewport: BrandViewport,
    state: string,
    placeholder = 'Or reply in your own words…',
  ) => {
    await openThread(page, env, state, dock, `?capture_state=${state}`);
    await expect(
      page.getByRole('textbox', { name: 'Message input' }),
    ).toHaveAttribute('placeholder', placeholder);
    await expect(
      page.getByText('Waiting for you', { exact: true }),
    ).toBeVisible();
    if (viewport === 'desktop')
      await expect(
        page.locator('[data-slot="chat-waiting-dot"]').first(),
      ).toBeVisible();
  };

  await captureBrandViews(page, 'chat-tool-activity', {
    open: async () => {
      await openThread(
        page,
        env,
        'tool-activity',
        page.getByText('Calculated the deadline'),
      );
    },
  });

  await captureBrandViews(page, 'chat-tool-expanded', {
    open: async () => {
      await openThread(
        page,
        env,
        'tool-expanded',
        page.getByText('Calculated the deadline'),
      );
      const row = page.getByRole('button', {
        name: /Calculated the deadline/,
      });
      await row.click();
      await expect(row).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByText('Result', { exact: true })).toBeVisible();
      await calm(page);
    },
  });

  await captureBrandViews(page, 'chat-tool-running', {
    open: async () => {
      await openThread(
        page,
        env,
        'tool-running',
        page.getByText('Calculating the deadline…'),
        '?capture_state=tool-running',
      );
      await expect(
        page.getByRole('button', { name: 'Stop generating' }),
      ).toBeVisible();
    },
    close: closeStreamed,
  });

  await captureBrandViews(page, 'chat-tool-failed', {
    open: async () => {
      await openThread(
        page,
        env,
        'tool-failed',
        page.getByText('Couldn’t calculate the deadline'),
      );
    },
  });

  await captureBrandViews(page, 'chat-question', {
    open: async (viewport) => {
      await openAwaiting(viewport, 'question-single');
      await expect(dock).toContainText('Kontrak jenis apa yang Anda maksud?');
      await expect(dock.getByRole('radio')).toHaveCount(4);
    },
    close: closeStreamed,
  });

  await captureBrandViews(page, 'chat-question-multi', {
    open: async (viewport) => {
      await openAwaiting(viewport, 'question-multi');
      await expect(dock).toContainText('Question 1 of 3');
      // The prototype shows question 2 with its first option picked: answer
      // through to question 3, then page back to the checked question.
      await dock.getByRole('radio').nth(0).click();
      await expect(dock).toContainText('Question 2 of 3');
      await dock.getByRole('radio').nth(0).click();
      await expect(dock).toContainText('Question 3 of 3');
      await dock.getByRole('button', { name: 'Previous question' }).click();
      await expect(dock).toContainText('Question 2 of 3');
      await expect(dock.getByRole('radio').nth(0)).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await calm(page);
    },
    close: closeStreamed,
  });

  await captureBrandViews(page, 'chat-question-text', {
    keepFocus: true,
    open: async (viewport) => {
      await openAwaiting(viewport, 'question-nda');
      await dock.getByRole('radio').nth(0).click();
      const field = dock.getByRole('textbox', {
        name: 'Siapa nama pihak pertama?',
      });
      await expect(field).toBeVisible();
      await field.fill('PT Sinar Abadi Logistik');
      await expect(dock).toContainText('Question 2 of 5');
      await calm(page);
    },
    close: closeStreamed,
  });

  await captureBrandViews(page, 'chat-question-select', {
    open: async (viewport) => {
      await openAwaiting(viewport, 'question-nda');
      await dock.getByRole('radio').nth(0).click();
      const field = dock.getByRole('textbox', {
        name: 'Siapa nama pihak pertama?',
      });
      await field.fill('PT Sinar Abadi Logistik');
      // Enter records the text answer and shows the multi-select page.
      await field.press('Enter');
      await expect(dock).toContainText('Question 3 of 5');
      const boxes = dock.getByRole('checkbox');
      await boxes.nth(0).click();
      await boxes.nth(1).click();
      await boxes.nth(3).click();
      for (const index of [0, 1, 3])
        await expect(boxes.nth(index)).toHaveAttribute('aria-checked', 'true');
      await calm(page);
    },
    close: closeStreamed,
  });

  await captureBrandViews(page, 'chat-question-answered', {
    open: async () => {
      await openThread(page, env, 'question-answered', record.first());
      await expect(record.first()).toContainText('Perjanjian kerja');
      await expect(record.first()).toContainText('Perusahaan dan karyawan');
      await expect(record.first()).toContainText('Skipped');
    },
  });

  await captureBrandViews(page, 'chat-question-dismissed', {
    open: async () => {
      await openThread(page, env, 'question-dismissed', record.first());
      await expect(record.first()).toContainText('Answered in chat');
    },
  });

  await captureBrandViews(page, 'chat-approval', {
    open: async (viewport) => {
      await openAwaiting(
        viewport,
        'approval-pending',
        'Ask Lexon about a contract, a regulation, or a case...',
      );
      await expect(dock).toContainText('Lexon wants to rename this chat');
      await expect(dock).toContainText('Draf somasi wanprestasi');
      await expect(dock).toContainText('Somasi PT Sinar');
      await expect(dock.getByRole('button', { name: /Approve/ })).toBeVisible();
    },
    close: closeStreamed,
  });

  await captureBrandViews(page, 'chat-approval-approved', {
    open: async () => {
      await openThread(
        page,
        env,
        'approval-approved',
        page.getByText('Renamed this chat'),
      );
    },
  });

  await captureBrandViews(page, 'chat-approval-rejected', {
    open: async () => {
      await openThread(
        page,
        env,
        'approval-rejected',
        page.getByText('You rejected the rename'),
      );
    },
  });

  await captureBrandViews(page, 'chat-approval-expired', {
    open: async () => {
      await openThread(
        page,
        env,
        'approval-expired',
        page.getByText('Rename expired after 24 hours'),
      );
    },
  });

  // F14 r30: the content-free document-edit approval dock and the durable
  // chat-thread decision card. The card hydrates from the canonical operation
  // output and refreshes the same edit row the production editor API returns.
  await captureBrandViews(page, 'chat-document-edit-approval', {
    visualSet: 'F14-visual',
    open: async (viewport) => {
      await openAwaiting(
        viewport,
        'document-edit-approval',
        'Ask Lexon about a contract, a regulation, or a case...',
      );
      await expect(dock).toContainText(
        'Lexon wants to edit Perjanjian Jual Beli Tanah.docx',
      );
      await expect(dock).toContainText('v7 · current when proposed');
      await expect(dock).toContainText('2 bounded replacements');
      await expect(dock).toContainText(
        'Align the warranty and payment cross-reference with the approved term sheet.',
      );
      await expect(
        dock.getByRole('button', { name: /Approve edit/ }),
      ).toBeVisible();
    },
    close: closeStreamed,
  });

  await page.route(
    /\/api\/projects\/[0-9a-f-]{36}\/documents\/[0-9a-f-]{36}\/editor\/edits$/,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ edits: [editDocumentCard] }),
      }),
  );
  await captureBrandViews(page, 'chat-document-edit-card', {
    visualSet: 'F14-visual',
    open: async () => {
      await openThread(
        page,
        env,
        'document-edit-card',
        page.locator('[data-document-edit-card]'),
      );
      const card = page.locator('[data-document-edit-card]');
      await expect(card).toContainText('Document edit ready for review');
      await expect(card).toContainText('Pending');
      await expect(card).toContainText('Perjanjian Jual Beli Tanah.docx');
      await expect(card).toContainText('2 revisions');
      await expect(card).toContainText(
        'Aligns the seller warranty and payment cross-reference with the approved term sheet.',
      );
      await expect(
        card.getByRole('button', { name: 'Accept edit' }),
      ).toBeVisible();
    },
  });

  // F9 r23: the memory approval dock. The add state is a standalone private
  // chat; the update state is bound to the PT Sinar Abadi matter, so the
  // shell header carries the matter chip. Both resume the deterministic
  // snapshot stream whose operation args mirror the real server-enriched
  // propose_memory shape (validateProposal display object inside input).
  await captureBrandViews(page, 'chat-memory-approval-add', {
    open: async (viewport) => {
      await openAwaiting(
        viewport,
        'memory-approval-add',
        'Ask Lexon about a contract, a regulation, or a case...',
      );
      await expect(dock).toContainText('Lexon wants to save a memory');
      await expect(dock.locator('[data-memory-scope]')).toContainText(
        'Personal memory',
      );
      await expect(dock.locator('[data-memory-proposed]')).toHaveText(
        'Prefer concise answers with Indonesian legal terms in italics.',
      );
      await expect(dock.locator('[data-memory-reason]')).toHaveText(
        'You asked Lexon to remember this preference.',
      );
      await expect(dock.getByRole('button', { name: /Approve/ })).toBeVisible();
    },
    close: closeStreamed,
  });

  await captureBrandViews(page, 'chat-memory-approval-update', {
    open: async (viewport) => {
      await openAwaiting(
        viewport,
        'memory-approval-update',
        'Ask Lexon about a contract, a regulation, or a case...',
      );
      await expect(dock).toContainText('Lexon wants to update a memory');
      await expect(dock.locator('[data-memory-scope]')).toContainText(
        'Matter memory: PT Sinar Abadi — wanprestasi',
      );
      await expect(dock.locator('[data-memory-previous]')).toContainText(
        'The client wants exposure analysis separated into liability and evidence.',
      );
      await expect(dock.locator('[data-memory-proposed]')).toHaveText(
        'The client wants exposure analysis separated into liability, evidence, and recovery.',
      );
      await expect(dock.locator('[data-memory-reason]')).toHaveText(
        'The client confirmed the extra recovery section.',
      );
      await expect(dock.getByRole('button', { name: /Approve/ })).toBeVisible();
      // r23: the update state is matter-bound — the shell header carries the
      // matter chip before the chat title.
      await expect(
        page.locator('[data-slot="chat-header-matter-chip"]'),
      ).toContainText('PT Sinar Abadi — wanprestasi');
    },
    close: closeStreamed,
  });
});

// Indicator frames. The thinking indicator is driven by the page clock, so
// these captures alone run with motion allowed. The seed is made deterministic
// without a product hook: an init script makes the one-word request the
// indicator uses for its default seed return a fixed value, and the clock is
// installed, paused before the run starts, and advanced with runFor().

// The capture times and the seed live in one fixture (read by path from the
// frontend test fixtures; the boundary lint forbids a frontend test from
// importing docs/) that a frontend unit
// test (frontend/test/indicator-capture-times.spec.tsx) checks against the
// real createTimeline(createSeededRandom(seed)), because the backend does not
// import the frontend (LEXON-02 section 3.4). indicator-mark is the start of
// the hold of the round's second mark, the instant its drawing has landed.
const indicatorTimes = JSON.parse(
  readFileSync(
    resolve('frontend/test/fixtures/indicator-capture-times.json'),
    'utf8',
  ),
) as {
  seed: number;
  thinkingMs: number;
  wanderMs: number;
  markMs: number;
  finishedOffsetMs: number;
};
const indicatorSeed = indicatorTimes.seed;

async function installHeldRun(page: Page) {
  const thinking = activeRunFrames('thinking');
  const completed = activeRunFrames('streaming-answer').map((frame) => {
    const copy = JSON.parse(JSON.stringify(frame)) as Record<string, unknown>;
    if (copy.type === 'snapshot-start') {
      const snapshot = copy.snapshot as Record<string, unknown>;
      snapshot.status = 'completed';
      snapshot.reasoningDurationMs = 14_000;
    }
    if (copy.partType === 'text') copy.text = answer;
    return copy;
  });
  await page.addInitScript(
    ({ seed, fixtureRunId, thinking, completed }) => {
      const nativeRandom = crypto.getRandomValues.bind(crypto);
      Object.defineProperty(crypto, 'getRandomValues', {
        configurable: true,
        writable: true,
        value: (array: ArrayBufferView) => {
          if (array instanceof Uint32Array && array.length === 1) {
            array[0] = seed;
            return array;
          }
          return nativeRandom(array as Uint8Array<ArrayBuffer>);
        },
      });
      const nativeFetch = window.fetch.bind(window);
      const held = window as Window & { __finishHeldRun?: () => boolean };
      window.fetch = async (input, init) => {
        const requestUrl =
          typeof input === 'string' || input instanceof URL
            ? String(input)
            : input.url;
        const url = new URL(requestUrl, window.location.href);
        if (url.pathname !== `/api/runs/${fixtureRunId}/events`)
          return nativeFetch(input, init);
        const signal =
          init?.signal ?? (input instanceof Request ? input.signal : undefined);
        const encoder = new TextEncoder();
        const send = (
          controller: ReadableStreamDefaultController<Uint8Array>,
          frames: unknown[],
        ) => {
          for (const frame of frames)
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(frame)}\n\n`),
            );
        };
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            let settled = false;
            send(controller, thinking);
            held.__finishHeldRun = () => {
              if (settled) return false;
              settled = true;
              send(controller, completed);
              controller.close();
              return true;
            };
            signal?.addEventListener(
              'abort',
              () => {
                if (settled) return;
                settled = true;
                controller.close();
              },
              { once: true },
            );
          },
        });
        return new Response(body, {
          status: 200,
          headers: {
            'content-type': 'text/event-stream',
            'x-lexon-stream-recovery-result': 'snapshot',
          },
        });
      };
    },
    { seed: indicatorSeed, fixtureRunId: runId, thinking, completed },
  );
}

// Constant pause instant, a few fake seconds after the clock install; the
// page load takes about 1.5 s of fake time, and a longer jump broke the run.
const holdOffsetMs = 3_000;

test('indicator frames at fixed times in a held run', async ({
  page,
  playwright,
}) => {
  test.setTimeout(900_000);
  const markMs = indicatorTimes.markMs;
  const env = await startChatStates(page, playwright);
  await installHeldRun(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install({ time: new Date(brandFixedTime) });

  let releaseTree!: () => void;
  let treeGate = Promise.resolve();
  await page.route(
    (url) => url.pathname === `/api/chats/${chatId}`,
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await treeGate;
      return route.fallback();
    },
  );

  const shot = () =>
    page.screenshot({
      fullPage: false,
      caret: 'hide',
      animations: 'disabled',
      scale: 'css',
    });
  const currentTheme = async () =>
    (await page
      .locator('html')
      .evaluate((element) => element.classList.contains('dark')))
      ? 'dark'
      : 'light';
  // The clock is paused, so a frame must not move between captures.
  // Owner decision of 2026-11-16: on Linux, Chromium rasterizes the identical
  // indicator SVG differently between captures (max channel diff 14/255, only
  // inside the indicator), so the animating frames (chat-thinking,
  // indicator-wander, indicator-mark) carry `"lock": "svg-snapshot"` in the
  // index. Their full-page screenshots are still written in capture mode for
  // review, with no byte assertion on any platform; their lock is a normalized
  // snapshot of the indicator SVG markup (see snapshotFrame). A frame without
  // that lock (indicator-finished, the static mark) keeps the strict checks
  // below: the full-page byte check is a Linux gate only. On Linux the first
  // two full-page screenshots must be byte-identical, before and after the
  // capture. On macOS, Chromium under suite load re-rasterizes a few page
  // pixels between screenshots of an unchanged, frozen page (the indicator
  // element itself stays stable), so there the full-page capture has no byte
  // assertion; instead the indicator element alone (the 20 px indicator svg
  // inside [data-slot="reasoning-mark"]) is screenshotted twice and the two
  // must be byte-identical, with no retry and no tolerance.
  const strictBytes = process.platform === 'linux';
  let pinned: Buffer | undefined;
  const options = {
    animations: 'disabled',
    caret: 'hide',
    scale: 'css',
  } as const;
  const indicator = page.locator('[data-slot="reasoning-mark"] svg').first();
  const scrollState = () =>
    indicator.evaluate((element) => {
      const positions: number[] = [window.scrollX, window.scrollY];
      for (let node: Element | null = element; node; node = node.parentElement)
        positions.push(node.scrollLeft, node.scrollTop);
      return positions;
    });
  const restoreScroll = (positions: number[]) =>
    indicator.evaluate((element, saved) => {
      window.scrollTo({ left: saved[0]!, top: saved[1]!, behavior: 'instant' });
      let index = 2;
      for (
        let node: Element | null = element;
        node;
        node = node.parentElement
      ) {
        node.scrollTo({
          left: saved[index++]!,
          top: saved[index++]!,
          behavior: 'instant',
        });
      }
    }, positions);
  /**
   * Warm-up, kept only for the frames that are still pixel-locked
   * (indicator-finished): the strict Linux full-page check and the macOS
   * element check were measured with it and stay as they were. The
   * SVG-snapshot frames read markup and need no warm-up. Chromium's
   * rasterization of the indicator settles with one
   * indicator-only screenshot and one full-page screenshot, both discarded. A
   * capture-only step with no product change; owner decision 2026-11-16.
   * Chromium rasterizes the same SVG differently after the first screenshot of
   * a frame. On the 390 px finished frame the indicator is outside the
   * viewport, so the element screenshot scrolls it into view; the scroll
   * position is saved and restored around it and asserted, and the full-page
   * screenshot comes after the restore, so the frame that follows is at the
   * scroll position it had before the warm-up.
   */
  const warmUp = async (frame: string) => {
    const saved = await scrollState();
    await indicator.screenshot(options);
    await restoreScroll(saved);
    expect(
      await scrollState(),
      `${frame}: scroll restored after warm-up`,
    ).toEqual(saved);
    await shot();
  };
  const pinFrame = async (frame: string, when: string) => {
    await warmUp(frame);
    const first = await shot();
    const second = await shot();
    expect(
      second.equals(first),
      `${frame}: first vs second full-page capture (${when})`,
    ).toBe(true);
    return second;
  };
  /**
   * macOS element check. It runs in the close hook, after the full-page
   * capture has been written, so the scroll that Playwright does to bring an
   * off-screen indicator into view (the 390 px finished frame) cannot affect
   * that capture. The scroll position is restored and compared afterwards.
   */
  const checkIndicatorElement = async (label: string) => {
    const before = await scrollState();
    const first = await indicator.screenshot(options);
    const second = await indicator.screenshot(options);
    expect(second.equals(first), `${label}: two indicator captures`).toBe(true);
    await restoreScroll(before);
    expect(await scrollState(), `${label}: scroll restored`).toEqual(before);
  };

  /** Loads the thinking thread with the run starting at a known clock value. */
  const openHeldRun = async (viewport: BrandViewport, thinkingAxe = false) => {
    await page.clock.resume();
    env.state = 'thinking';
    if (thinkingAxe) {
      // Axe needs live timers, so the thinking thread is checked on a first
      // load with the clock running; the timed frame loads it again. No
      // legacy mode here: the clock is resumed and no stepper is active —
      // nothing issues concurrent runFor calls, so axe's finishRun temp
      // page cannot race one (see runBrandAxe).
      await page.goto(env.stack.frontendUrl + '/chats/' + chatId);
      await expect(page.getByText('Thinking…')).toBeVisible();
      await runBrandAxe(
        page,
        brandViewId('chat-thinking', viewport, await currentTheme()),
      );
    }
    treeGate = new Promise<void>((done) => (releaseTree = done));
    await page.goto(env.stack.frontendUrl + '/chats/' + chatId);
    await expect(
      page.locator('#main [data-slot="aui_thread-history-skeleton"]'),
    ).toBeVisible();
    // Exact start. Pause the clock at a constant instant first, with the tree
    // held (the run's start reaches the page only through the tree; the
    // stream is requested later, on a page timer, which cannot fire while the
    // clock is paused). Then release the tree; no fake time passes while the
    // indicator registers the run, so its start is the same performance.now()
    // value in every run and every later frame is a pure function of runFor().
    // The clock is re-anchored after the load so that load time (and any fake
    // time an earlier held-clock axe stepped) cannot push the pause instant
    // into the past: the instant itself stays fixed and captures are
    // unchanged.
    await page.clock.setFixedTime(brandFixedTime);
    const pauseTarget = Date.parse(brandFixedTime) + holdOffsetMs;
    const now = await page.evaluate(() => Date.now());
    expect(now, 'page load finished before the pause instant').toBeLessThan(
      pauseTarget,
    );
    await page.clock.pauseAt(new Date(pauseTarget));
    releaseTree();
    await expect(page.getByText('Thinking…')).toBeVisible();
    // The indicator has registered the run once its svg holds the first draw
    // state: the renderer appends its circles in the same effect that notes
    // the start. No fake time advances while this is polled.
    await expect(
      page
        .locator('[data-slot="reasoning-mark"] svg[width="20"] circle')
        .first(),
    ).toBeAttached();
  };
  const frameId = async (frame: string, viewport: BrandViewport) =>
    brandViewId(frame, viewport, await currentTheme());
  /**
   * Advances the held run to a frame and locks its indicator SVG markup (two
   * equal reads, then a byte comparison with the committed snapshot). Only a
   * frame that is still pixel-locked in the index also gets the full-page
   * byte checks.
   */
  const playTo = async (frame: string, viewport: BrandViewport, ms: number) => {
    await page.clock.runFor(ms);
    const id = await frameId(frame, viewport);
    // A frame locked by the engine tests ("lock": "engine-tests") has no
    // SVG snapshot: its markup is not stable across runs.
    if (await isBrandViewSvgSnapshotted(id))
      await snapshotIndicatorSvg(id, () =>
        indicator.evaluate((element) => element.outerHTML),
      );
    if (!(await isBrandViewPixelLocked(id))) return;
    if (strictBytes) pinned = await pinFrame(frame, 'before capture');
    else await warmUp(frame);
  };
  const closeFrame = async (label: string, viewport: BrandViewport) => {
    if (!(await isBrandViewPixelLocked(await frameId(label, viewport)))) return;
    if (!strictBytes) return checkIndicatorElement(label);
    const after = await pinFrame(label, 'after capture');
    expect(after.equals(pinned!), `${label}: before vs after capture`).toBe(
      true,
    );
    pinned = undefined;
  };

  await captureBrandViews(page, 'chat-thinking', {
    axe: false,
    open: async (viewport) => {
      await openHeldRun(viewport, true);
      await playTo('chat-thinking', viewport, indicatorTimes.thinkingMs);
    },
    close: (viewport) => closeFrame('chat-thinking', viewport),
  });
  // wander and mark run axe on the held clock after their frame is closed.
  await captureBrandViews(page, 'indicator-wander', {
    axe: false,
    open: async (viewport) => {
      await openHeldRun(viewport);
      await playTo('indicator-wander', viewport, indicatorTimes.wanderMs);
    },
    close: async (viewport) => {
      await closeFrame('indicator-wander', viewport);
      await runBrandAxeOnHeldClock(
        page,
        brandViewId('indicator-wander', viewport, await currentTheme()),
      );
    },
  });
  await captureBrandViews(page, 'indicator-mark', {
    axe: false,
    open: async (viewport) => {
      await openHeldRun(viewport);
      await playTo('indicator-mark', viewport, markMs);
    },
    close: async (viewport) => {
      await closeFrame('indicator-mark', viewport);
      await runBrandAxeOnHeldClock(
        page,
        brandViewId('indicator-mark', viewport, await currentTheme()),
      );
    },
  });
  await captureBrandViews(page, 'indicator-finished', {
    axe: false,
    open: async (viewport) => {
      await openHeldRun(viewport);
      await page.clock.runFor(markMs);
      env.state = 'answer-complete';
      const finished = await page.evaluate(() =>
        (
          window as Window & { __finishHeldRun?: () => boolean }
        ).__finishHeldRun?.(),
      );
      expect(finished).toBe(true);
      await expect(page.getByText('Thought for 14 seconds')).toBeVisible();
      await playTo(
        'indicator-finished',
        viewport,
        indicatorTimes.finishedOffsetMs,
      );
    },
    close: async (viewport) => {
      await closeFrame('indicator-finished', viewport);
      // Last, because stepping the clock for axe moves the frame.
      await runBrandAxeOnHeldClock(
        page,
        brandViewId('indicator-finished', viewport, await currentTheme()),
      );
    },
  });
  assertSvgSnapshotsMatched();
});
