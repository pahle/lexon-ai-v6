import { expect, it } from 'vitest';
import {
  citationPopoverNaturalHeight,
  citationPopoverPlacement,
} from '../src/components/chat/citation-markdown';

const anchor = {
  left: 70,
  width: 18,
  top: 250,
  bottom: 270,
};

it('places a mobile popover below its pill when that space fits', () => {
  expect(
    citationPopoverPlacement({
      anchor,
      popoverHeight: 180,
      viewportWidth: 390,
      viewportHeight: 844,
      mobile: true,
    }),
  ).toEqual({ left: 16, top: 276, maxHeight: 560 });
});

it('preserves the anchored desktop placement for the same geometry', () => {
  expect(
    citationPopoverPlacement({
      anchor,
      popoverHeight: 180,
      viewportWidth: 390,
      viewportHeight: 844,
      mobile: false,
    }),
  ).toEqual({ left: 16, top: 276, maxHeight: 560 });
});

it('flips a mobile popover upward only when the space below does not fit', () => {
  expect(
    citationPopoverPlacement({
      anchor: { ...anchor, top: 380, bottom: 400 },
      popoverHeight: 180,
      viewportWidth: 390,
      viewportHeight: 500,
      mobile: true,
    }),
  ).toEqual({ left: 16, top: 194, maxHeight: 310 });
});

it('keeps a tall flipped mobile popover below the header clearance', () => {
  expect(
    citationPopoverPlacement({
      anchor: { ...anchor, top: 300, bottom: 320 },
      popoverHeight: 300,
      viewportWidth: 390,
      viewportHeight: 360,
      mobile: true,
    }),
  ).toEqual({ left: 16, top: 64, maxHeight: 230 });
});

it('measures unconstrained popover content instead of the constrained box', () => {
  expect(
    citationPopoverNaturalHeight({
      offsetHeight: 230,
      clientHeight: 228,
      scrollHeight: 298,
    }),
  ).toBe(300);
});

it('keeps an already natural popover height unchanged', () => {
  expect(
    citationPopoverNaturalHeight({
      offsetHeight: 300,
      clientHeight: 298,
      scrollHeight: 298,
    }),
  ).toBe(300);
});

it('uses the fallback height until browser measurement is available', () => {
  expect(
    citationPopoverNaturalHeight({
      offsetHeight: 0,
      clientHeight: 0,
      scrollHeight: 0,
    }),
  ).toBe(180);
});
