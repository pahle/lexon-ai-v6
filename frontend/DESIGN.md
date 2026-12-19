---
name: Lexon
description: Quiet legal work in white, ink, and one reserved red.
colors:
  paper-white: '#FFFFFF'
  ink-black: '#1A1718'
  surface-grey: '#F5F4F4'
  hover-grey: '#F2F1F1'
  line-soft: '#ECEAEA'
  sidebar-line: '#E6E4E4'
  input-grey: '#DDDADA'
  muted-grey: '#6B6567'
  seal-red: '#B3202A'
  seal-red-deep: '#8E1A22'
  seal-tint: '#F7E6E8'
  seal-wash: '#FBF1F2'
  deleted-grey: '#9A9495'
  night-black: '#080606'
  warning-ochre: '#8A5300'
  success-green: '#2F6B3A'
  dark-ground: '#121011'
  dark-surface: '#242021'
  dark-line: '#2C2829'
  dark-input: '#57504F'
  pale-ink: '#F2F0F0'
  pale-muted: '#A69FA1'
  bright-seal: '#F0646C'
  dark-sidebar: '#181516'
  dark-hover: '#2A2627'
  dark-seal-tint: '#3A1A1E'
  dark-seal-wash: '#2A1517'
  dark-deleted: '#7D7678'
  warning-gold: '#E0A83A'
  success-mint: '#7CC08A'
typography:
  display:
    fontFamily: 'EB Garamond, Georgia, serif'
    fontSize: '46px'
    fontWeight: 400
  auth-display:
    fontFamily: 'EB Garamond, Georgia, serif'
    fontSize: '36px'
    fontWeight: 400
    lineHeight: 1.1
  headline:
    fontFamily: 'EB Garamond, Georgia, serif'
    fontSize: '32px'
    fontWeight: 400
    letterSpacing: '-0.005em'
  title:
    fontFamily: 'EB Garamond, Georgia, serif'
    fontSize: '26px'
    fontWeight: 400
  body:
    fontFamily: 'Inter, system-ui, sans-serif'
    fontSize: '16px'
    fontWeight: 400
    lineHeight: 1.75
  interface:
    fontFamily: 'Inter, system-ui, sans-serif'
    fontSize: '14px'
    fontWeight: 400
  control:
    fontFamily: 'Inter, system-ui, sans-serif'
    fontSize: '14px'
    fontWeight: 500
  hint:
    fontFamily: 'Inter, system-ui, sans-serif'
    fontSize: '13px'
    fontWeight: 400
  label:
    fontFamily: 'Inter, system-ui, sans-serif'
    fontSize: '12px'
    fontWeight: 500
  document:
    fontFamily: "TeX Gyre Bonum, 'Bookman Old Style', Georgia, serif"
  mono:
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace'
rounded:
  menu-item: '4px'
  question-checkbox: '5px'
  nav-item: '6px'
  skeleton: '6px'
  control: '8px'
  base: '10px'
  card: '12px'
  status-tile: '14px'
  question-panel: '16px'
  bubble: '20px'
  composer: '20px'
  pill: '999px'
spacing:
  xs: '4px'
  sm: '8px'
  md: '12px'
  lg: '16px'
  xl: '20px'
  '2xl': '24px'
  '3xl': '28px'
  '4xl': '32px'
  '5xl': '40px'
components:
  button-primary:
    backgroundColor: '{colors.seal-red}'
    textColor: '{colors.paper-white}'
    typography: '{typography.control}'
    rounded: '{rounded.control}'
    padding: '0 12px'
    height: '32px'
  button-destructive:
    backgroundColor: '{colors.seal-red-deep}'
    textColor: '{colors.paper-white}'
    typography: '{typography.control}'
    rounded: '{rounded.control}'
    padding: '0 12px'
    height: '32px'
  input-default:
    backgroundColor: 'transparent'
    textColor: '{colors.ink-black}'
    typography: '{typography.interface}'
    rounded: '{rounded.control}'
    padding: '0 12px'
    height: '36px'
  dialog-default:
    backgroundColor: '{colors.paper-white}'
    textColor: '{colors.ink-black}'
    typography: '{typography.interface}'
    rounded: '{rounded.card}'
    padding: '24px'
    width: '440px'
  card-default:
    backgroundColor: '{colors.paper-white}'
    textColor: '{colors.ink-black}'
    typography: '{typography.interface}'
    rounded: '{rounded.card}'
    padding: '20px'
  badge-default:
    backgroundColor: '{colors.surface-grey}'
    textColor: '{colors.muted-grey}'
    typography: '{typography.label}'
    rounded: '{rounded.pill}'
    padding: '0 8px'
    height: '20px'
  empty-default:
    backgroundColor: 'transparent'
    textColor: '{colors.ink-black}'
    typography: '{typography.interface}'
    rounded: '{rounded.base}'
    padding: '40px 20px 44px'
  error-row-default:
    backgroundColor: '{colors.surface-grey}'
    textColor: '{colors.ink-black}'
    typography: '{typography.interface}'
    rounded: '{rounded.card}'
    padding: '10px 10px 10px 14px'
  toast-default:
    backgroundColor: '{colors.paper-white}'
    textColor: '{colors.ink-black}'
    typography: '{typography.interface}'
    rounded: '{rounded.base}'
    padding: '12px 16px'
    width: '320px'
  composer-default:
    backgroundColor: '{colors.paper-white}'
    textColor: '{colors.ink-black}'
    typography: '{typography.body}'
    rounded: '{rounded.composer}'
    padding: '16px 14px 12px 16px'
    width: '880px'
---

# Design System: Lexon

## Overview

**Creative North Star: "The Quiet Seal"**

Lexon is a quiet, precise work tool for legal professionals. The interface is built from white and muted work surfaces, ink text, thin lines, compact controls, and one reserved red: Merah Segel, the seal that marks the primary action or an item requiring legal attention. It does not perform for the user. It gives the work a stable desk, keeps dense evidence legible, and reserves emphasis for decisions that matter.

The system is deliberately restrained. There are no decorative gradients, marketing illustrations, playful shapes, or ornamental color families. Depth comes mostly from boundaries and tonal layering; the composer is the one consistently elevated object because it is the user's active instrument. Light and dark are each composed themes, not mechanical inversions, and every component consumes the same CSS-variable tokens in both.

Lexon is desktop- and tablet-first because legal comparison, review, and document work need room. Dense data views remain calm: one primary action, clear typographic hierarchy, explicit state text, visible keyboard focus, and reduced-motion alternatives. Internal machinery is never part of the product voice.

**Key Characteristics:**

- White, ink, muted grey, and one reserved seal red.
- EB Garamond for legal gravity at page scale; Inter for the working interface; TeX Gyre Bonum only for quoted legal documents.
- Compact 32px controls, 36px fields, 12px cards, and an 880px reading column for chat and platform work.
- Tonal layering first; shadows are sparse, soft, and structural.
- State is always explicit in words and icons, never color alone.

## Colors

The palette is a neutral legal desk punctuated by one seal red, with matched light and dark token sets.

### Primary

- **Merah Segel** (`#B3202A`): the primary action fill, light-theme red text, and light-theme focus ring. In dark theme the same red remains the primary button fill so the seal does not disappear.
- **Merah Segel Deep** (`#8E1A22`): the solid destructive confirmation fill in both themes and light-theme error text. It is deeper and more severe than the primary red.
- **Bright Seal** (`#F0646C`): dark-theme red text, destructive/error text, and focus ring. It exists to preserve contrast on dark surfaces.
- **Seal Tint** (`#F7E6E8` light, `#3A1A1E` dark): citation numbers, reference highlights, pressed toggle surfaces, and selected emphasis that must remain quiet.
- **Seal Wash** (`#FBF1F2` light, `#2A1517` dark): flagged cells and form-alert surfaces. It is a legal attention surface, not decoration.

### Neutral

- **Paper White** (`#FFFFFF`): light background, cards, popovers, and text on red fills.
- **Ink** (`#1A1718`): light foreground. In dark theme it returns as the card and popover surface, which keeps dark surfaces warm rather than blue.
- **Surface Grey** (`#F5F4F4`): light muted fills, secondary surfaces, user bubbles, and the light sidebar.
- **Hover Grey** (`#F2F1F1`): light accent/hover surface.
- **Line Soft** (`#ECEAEA`) and **Input Grey** (`#DDDADA`): light structural borders and input strokes. These are deliberately decorative-low-contrast; labels, text, and focus rings carry meaning.
- **Muted Grey** (`#6B6567`): light secondary text, still above the measured contrast floor.
- **Dark Ground** (`#121011`), **Dark Surface** (`#242021`), **Dark Line** (`#2C2829`), and **Dark Input** (`#57504F`): the composed dark working surface family.
- **Pale Ink** (`#F2F0F0`) and **Pale Muted** (`#A69FA1`): dark primary and secondary text.
- **Dark Sidebar** (`#181516`) and **Dark Hover** (`#2A2627`): dark shell surfaces.
- **Night** (`#080606`): the auth cover panel in both themes and the ink used in elevation.
- **Warning Ochre** (`#8A5300`) / **Warning Gold** (`#E0A83A`) and **Success Green** (`#2F6B3A`) / **Success Mint** (`#7CC08A`): paired light/dark status colors. They always accompany explicit text or an icon.
- **Deleted Grey** (`#9A9495` light, `#7D7678` dark): struck-through deleted text.

### Theme role map

The CSS variables are the contract. Components use the role variable, never a hard-coded palette value and never a theme branch.

| Role variable                           | Light palette key | Dark palette key |
| --------------------------------------- | ----------------- | ---------------- |
| `background`                            | `paper-white`     | `dark-ground`    |
| `card`, `popover`                       | `paper-white`     | `ink-black`      |
| `foreground`                            | `ink-black`       | `pale-ink`       |
| `muted`, `secondary`, `user-bubble`     | `surface-grey`    | `dark-surface`   |
| `accent`                                | `hover-grey`      | `dark-surface`   |
| `muted-foreground`                      | `muted-grey`      | `pale-muted`     |
| `border`                                | `line-soft`       | `dark-line`      |
| `input`                                 | `input-grey`      | `dark-input`     |
| `primary`                               | `seal-red`        | `seal-red`       |
| `primary-foreground`                    | `paper-white`     | `paper-white`    |
| `secondary-foreground`                  | `ink-black`       | `pale-ink`       |
| `accent-foreground`                     | `ink-black`       | `pale-ink`       |
| `card-foreground`, `popover-foreground` | `ink-black`       | `pale-ink`       |
| `destructive`                           | `seal-red-deep`   | `bright-seal`    |
| `destructive-fill`                      | `seal-red-deep`   | `seal-red-deep`  |
| `ring`                                  | `seal-red`        | `bright-seal`    |
| `red-text`                              | `seal-red`        | `bright-seal`    |
| `tint`                                  | `seal-tint`       | `dark-seal-tint` |
| `flag`                                  | `seal-wash`       | `dark-seal-wash` |
| `deleted`                               | `deleted-grey`    | `dark-deleted`   |
| `night`                                 | `night-black`     | `night-black`    |
| `warning`                               | `warning-ochre`   | `warning-gold`   |
| `success`                               | `success-green`   | `success-mint`   |
| `sidebar`                               | `surface-grey`    | `dark-sidebar`   |
| `sidebar-foreground`                    | `ink-black`       | `pale-ink`       |
| `sidebar-primary`                       | `ink-black`       | `pale-ink`       |
| `sidebar-primary-foreground`            | `paper-white`     | `dark-ground`    |
| `sidebar-accent`                        | `line-soft`       | `dark-hover`     |
| `sidebar-accent-foreground`             | `ink-black`       | `pale-ink`       |
| `sidebar-border`                        | `sidebar-line`    | `dark-line`      |
| `sidebar-ring`                          | `seal-red`        | `bright-seal`    |

### Named Rules

**The Reserved Seal Rule.** Merah Segel is only for the primary action on a screen, active switches and pressed toggles, focus rings, and items Lexon flags for checking. It is never decoration, never a generic danger color, and never a second accent.

**The Quiet Status Rule.** Warning and success colors are informational tokens, not decoration. Every status color appears with a label or icon, and no state is conveyed by color alone.

**The One Token Set Rule.** Components consume `background`, `foreground`, `muted`, `border`, `input`, `primary`, `ring`, the `sidebar-*` family, and the `lexon-*` tokens. They do not branch on `.dark`; the token value changes, the component does not.

## Typography

**Display Font:** EB Garamond (self-hosted, with Georgia serif fallback)
**Body Font:** Inter (self-hosted, with system-ui sans-serif fallback)
**Document Font:** TeX Gyre Bonum (with Bookman Old Style and Georgia fallback)
**Mono Font:** ui-monospace, SFMono-Regular, Menlo, monospace

**Character:** EB Garamond supplies legal gravity and a quiet editorial cadence at page scale. Inter does the precise everyday work: compact, neutral, readable, and unobtrusive. TeX Gyre Bonum is the voice of quoted law, not the interface.

### Hierarchy

- **Display — new-chat greeting** (EB Garamond, 46px, weight 400; mobile 32px): a single calm greeting on the new-chat surface.
- **Auth display** (EB Garamond, 36px / 1.1, weight 400; mobile 30px): sign-in, account, onboarding, and recovery titles.
- **Headline — page title** (EB Garamond, 32px at the font's normal line height, weight 400, letter-spacing −0.005em): Chats, platform pages, list pages, status titles, and empty-state headlines.
- **Title — Settings section** (EB Garamond, 26px, weight 400): Settings section titles.
- **Auth cover statement** (EB Garamond, 44px / 1.15, weight 400): the brand statement on the Night auth cover.
- **Body — answer and user message** (Inter, 16px / 1.75, weight 400; user bubble 1.6; mobile 15px): assistant answers and user messages.
- **Answer heading** (Inter, 16px, weight 600): headings inside answers.
- **Interface text, inputs, and buttons** (Inter, 14px, weight 400 or 500; large auth inputs 15px): the working UI.
- **Descriptions, hints, and errors** (Inter, 13px, weight 400): supporting copy.
- **Group labels, dates, disclaimers, and badges** (Inter, 12px, weight 500 or 400): metadata and compact labels.
- **Document quotation** (TeX Gyre Bonum): quoted legal text, excerpts, and citation passages.
- **Mono** (ui-monospace stack): code, aligned clause numbers, and ids.

### Named Rules

**The Serif Reserve Rule.** EB Garamond is for greetings, page titles, auth headings and statements, empty-state headlines, Settings section titles, and tabular review titles. It is never used for buttons, labels, body copy, or dense data.

**The Document Voice Rule.** TeX Gyre Bonum is reserved for quoted legal text and document excerpts. Using it for navigation, controls, or ordinary product copy confuses the product voice with the evidence being quoted.

**The Working Text Rule.** Inter carries the interface at 12–16px. Text below 12px is not part of the system; dense does not mean tiny.

## Layout

Lexon is a desktop- and tablet-first workspace. The single responsive breakpoint is 768px: below it, layouts stack or become sheets while remaining usable; at and above it, work happens in measured columns and docked panels. Dense views may say they are best on a larger screen, but they may not become unusable.

The shell is a 256px sidebar on a muted canvas, collapsing to a 64px icon rail. Sidebar rows align to one strict grid with straight edges: content runs from x 16 to x 240, with chevrons, shortcuts, and row menus meeting the right edge. The main content sits in an inset white card with an 8px top/right/bottom margin, a 12px radius, a 1px border ring, and a very small ambient shadow. On mobile the content card becomes full-screen and flat.

Chat uses a centered 880px thread and composer column. The thread has 24px horizontal padding, 40px bottom padding, and 32px between turns; mobile reduces the rhythm but keeps the reading measure. User messages occupy a right-aligned bubble at most 80% wide (88% on mobile). The composer stays docked and usable, with question and approval panels directly above it rather than as modals.

List pages use a maximum 1120px column with 28px top padding, 24px horizontal padding, 40px bottom padding, and 20px section gaps. Platform pages use an 880px column with the same page padding and 24px gaps. Cards inside those columns use 1px borders, 12px radius, 20px padding, and 16px internal gaps. Chats and compact lists can use a narrower 768px column when that is their approved pattern.

The settings surface is a fixed 1000×680px dialog on desktop: 56px header, 240px navigation, and a body padded 28px 32px. On mobile it becomes a full-screen sheet. Dialogs are 440px wide or the screen width minus 32px on mobile. Toasts sit top-right, 20px from the top and 24px from the right, 320px wide, never over the composer.

## Elevation & Depth

Depth is quiet and structural. Most surfaces are flat and separated by 1px borders or tonal steps. Shadows are reserved for floating or active instruments: the inset content card has only a faint ambient lift, menus and dialogs use their own component shadow, and the composer has the system's one signature soft elevation. Nothing floats decoratively.

### Shadow Vocabulary

- **Inset content card** (`0 1px 3px rgba(8,6,6,.04)` plus a 1px `border` ring): separates the working surface from the sidebar canvas without making it float.
- **Header action pill** (`0 4px 12px -6px rgba(8,6,6,.18)`): a small lift under the floating chat-header control pill.
- **Composer** (`0 10px 30px -14px rgba(8,6,6,.22), 0 2px 6px -2px rgba(8,6,6,.06)`): the signature elevation for the active input instrument; docked question and approval panels reuse it.
- **Overlay components** (the dialog/menu/sheet shadow supplied by the base component): used only while a surface is genuinely above the page.

### Named Rules

**The Flat-By-Default Rule.** A surface is flat unless it is floating, active, or overlaying other work. Do not add shadows to ordinary cards, rows, or empty states.

**The Composer Lift Rule.** The composer is the only persistently elevated work object. Its shadow signals that it is the user's instrument; copying that shadow onto decorative cards dilutes the signal.

## Shapes

The form language is measured, rectangular, and calm. Controls are small-radius rectangles, cards and dialogs are broader but still precise rectangles, and fully round forms are reserved for pills, badges, avatars, send/stop, and dot-like affordances. The base radius is 10px, but component radii are deliberately assigned rather than applied mechanically.

Menu items use 4px, navigation rows and skeleton lines 6px, buttons and inputs 8px, the base radius 10px, cards/dialogs/table surfaces/error rows 12px, status icon tiles 14px, question panels and edit boxes 16px, and user bubbles plus the composer 20px. Pills are fully round. Borders are normally 1px and use `border`; input strokes use `input`; focus uses the ring token and remains visible.

The sidebar is the clearest shape doctrine: one grid, straight edges, aligned rows, and no ornamental container inside a container. Shape should organize work, not decorate it.

### Named Rules

**The Measured Radius Rule.** Use the radius assigned to the component pattern. Do not choose `rounded-lg`, `rounded-xl`, or an arbitrary pixel value because it merely looks close; in this theme those utilities do not always mean their default Tailwind measurements.

**The Straight-Edge Rule.** In dense working surfaces, align the visible glyph or text edge to the row grid. Extra nested rounded boxes are visual noise.

## Components

### Buttons

- **Shape:** compact rectangles with an 8px radius.
- **Primary:** Merah Segel fill, white text, 32px high (small 30px, large 40px), padding 0 12px, 14px weight 500. There is at most one primary action on a screen.
- **Hover / Focus:** primary hover deepens only slightly through the token-aware opacity treatment; focus uses the theme `ring` with a visible 3px ring. Active buttons may translate by 1px. Disabled opacity does not animate through inaccessible contrast.
- **Secondary / Outline / Ghost:** neutral fills or transparent surfaces with ink text. These carry most actions so the red primary remains rare.
- **Destructive:** outside confirmation dialogs, destructive actions are outline buttons with explicit text such as "Delete chat"; color alone cannot distinguish them because red is already primary. Inside the confirmation dialog, the destructive confirm uses the solid Merah Segel Deep fill with white text in both themes.
- **Icons:** buttons may carry a 16px Lucide icon when it clarifies the action. Icon-only buttons are 28–32px, have an accessible name, and use a tooltip where required.

### Inputs / Fields

- **Style:** transparent or token background, 1px `input` border, 8px radius, 36px high, padding 0 12px, 14px Inter. Auth inputs are 44px high, 15px, with 0 14px padding.
- **Focus:** border shifts to `ring` and a visible 3px ring at 50% intensity appears. Invalid fields use the destructive token for border and ring treatment while keeping the label and message visible.
- **Text areas:** same stroke, radius, focus, and token behavior; minimum height 64px and sizing follows content where supported.
- **Selects and checkboxes:** use the design-system primitives. Question checkboxes in docked panels are the approved exception in shape: an 18px box with 5px radius, checked in `red-text` with a `background` check.
- **Disabled:** muted input fill, reduced opacity, no pointer interaction. Disabled state must not be the only explanation for why an action is unavailable.

### Cards / Containers

- **Corner Style:** 12px radius for standard cards, platform cards, table cards, dialogs, decision records, and error rows.
- **Background:** `background`/`card` with a 1px `border`; muted blocks use `muted` without decorative color.
- **Shadow Strategy:** flat by default; only the shell inset card, composer, floating pill, and overlays use the shadows named in Elevation.
- **Internal Padding:** platform cards 20px with 16px gaps; dialogs 24px; data-table card headers 16px 20px.
- **Settings:** one fixed-size dialog on desktop, with its own 240px navigation column; mobile becomes a sheet.

### Navigation

- **Sidebar:** 256px wide on a muted canvas, collapsing to 64px; mobile uses a 300px sheet. Rows are 32px high, 6px radius, 14px Inter, with active and hover on `sidebar-accent` and active weight 500.
- **Switcher and user rows:** 48px high with a 32px tile or avatar. The Personal workspace uses the Lexon monogram tile; no wordmark appears in the sidebar.
- **Tabs:** 40px high, 14px weight 500, muted by default; selected tabs use foreground text with a 2px foreground underline over the 1px border line. Count pills are 12px on `muted` and fully round.
- **Menus:** 8px radius, 4px padding; items 32px high, 4px radius, 14px text, and 16px icons. Destructive items come last and use `red-text`.

### Dialogs, Menus, and Toasts

- **Dialogs:** 440px wide (mobile screen width minus 32px), 24px padding, 12px radius, 18px semibold title, muted body text at line-height 1.5. Footer buttons align right, 8px apart, with 16px above.
- **Alert dialogs:** explicit consequence copy and explicit button labels. The confirmation of a destructive action uses the solid `destructive-fill` treatment.
- **Toasts:** top-right, 20px/24px offsets, 320px wide, 10px radius, padding 12px 16px, 14px text, and a check icon for success. Mobile places them 12px from both sides. They never cover the composer.

### Data Views

- **Page header:** EB Garamond page title, 14px muted description, and the primary action bottom-aligned at natural width.
- **Toolbar:** search field 280×36px with a 16px icon; facet buttons are 36px high with a dashed `input` border, 8px radius, 13px weight 500, a plus-circle icon, and selected values as 20px muted chips.
- **Table:** semantic table inside a 12px bordered card. Header rows are 40px on `muted` with 13px weight 500 muted labels; body rows are 48px, 14px, separated by 1px borders. Outer cells pad 20px and inner cells 12px.
- **Cells:** identity cells pair a 32px avatar/tile with a weight-500 name and 12px muted second line. Numbers and money align right with tabular figures. Tags are 20px muted chips. Status badges are neutral ordinarily, `red-text` when attention is needed, and filled muted for inactive states.
- **Selection:** selected rows use muted emphasis; the floating action bar uses a foreground surface, 12px radius, explicit count, icon-and-label actions, and destructive actions in `red-text`.
- **Footer:** count at the left, rows-per-page and pagination at the right; pagination icon buttons are 30px and outline.
- **Mobile:** below 768px tables become readable stacked rows or preserve the matrix pattern when row/column comparison is essential.

### Empty, Loading, and Error States

- **Empty:** one pattern only: a muted icon tile, a semibold title, one plain sentence, and at most one action. Chat-list empty states use a 40px tile with 10px radius and a 16px semibold title; data-card empty states use the same structure with the approved 15px title and 13px sentence.
- **Loading:** skeletons shaped like the content that will appear. Skeleton lines are 12px high, 6px radius, and `muted` (`sidebar-accent` inside the sidebar). Loading copy is accessible to assistive technology but does not clutter the visual surface.
- **Error:** one error-row pattern: `muted` surface, 1px border, 12px radius, padding 10px 10px 10px 14px, 15px text, 12px gap, an alert icon, a plain statement of what could not load, and an outline Try again at the right. A failure is never presented as an empty state.

### Chat Composer

- **Shape:** 20px radius, 1px border, padding 16px 14px 12px 16px, 10px internal gap, maximum width 880px.
- **Elevation:** the composer shadow named in Elevation; a 40px fade sits above it on thread pages.
- **Text:** 16px Inter, minimum 56px tall, expanding to 200px (144px mobile) before internal scrolling. Typed text is never clipped.
- **Controls:** Deep thinking is a 32px fully round pill with 13px weight-500 text; when pressed it uses `tint` with a `red-text` label. Send and stop are 36px round primary controls; disabled send is 40% opacity.
- **System copy:** the 12px centered disclaimer sits 8px below. When sending is unavailable, that line explains why in product language and is announced politely.
- **Docked panels:** questions and approvals share the composer width, sit 8px above it, use 16px radius, border, and the composer shadow. They are never modals.

### Citations and Legal Quotations

Citation numbers and reference pills use the quiet seal `tint`, with red text only where the token pair is approved. Citation rows identify document, page, and paragraph in concise metadata. Quoted passages switch to TeX Gyre Bonum so the evidence visibly differs from product prose. Verification doubt is explicit text plus an icon, never color alone.

## Do's and Don'ts

### Do:

- **Do** use the design-system primitives—`Button`, `Input`, `Select`, `Textarea`, `Checkbox`, `Dialog`/`AlertDialog`, `Empty`/`DataStates`, and the shared `toast`—for standard controls and states instead of raw HTML elements or one-off implementations.
- **Do** use one empty-state pattern: muted icon tile, semibold title, one sentence, optional action.
- **Do** use one error pattern: the shared error row with explicit copy and Try again; failures are never disguised as empty states.
- **Do** reserve Merah Segel for primary actions, focus, active/pressed states, and flagged items.
- **Do** write destructive actions explicitly and use outline styling outside confirmation dialogs.
- **Do** consume CSS-variable color roles so light and dark themes stay composed without component-level theme branches.
- **Do** keep status accessible with text or an icon in addition to color.
- **Do** keep keyboard focus visible and honor reduced motion.
- **Do** use EB Garamond only for approved headline roles and Inter for working UI.
- **Do** write user-facing copy as outcomes and next actions.

### Don't:

- **Don't** use raw `<button>`, `<input>`, `<select>`, `<textarea>`, ad-hoc dialogs, or ad-hoc toast markup in feature code when a design-system primitive exists.
- **Don't** invent parallel empty-state or error-state patterns; consolidate the existing pattern instead.
- **Don't** expose internal plumbing in the UI—APIs, backend behavior, OpenRouter, generation metadata, queries, mutations, status codes, stack traces, or implementation object names.
- **Don't** use red decoratively or introduce a second danger hue.
- **Don't** hard-code hex values, hard-code light/dark variants in components, or bypass the token variables.
- **Don't** add gradients, decorative illustration, marketing flourish, or extra shadows to work surfaces.
- **Don't** use EB Garamond for controls, labels, dense data, or body copy; don't use TeX Gyre Bonum outside quoted legal text.
- **Don't** rely on color alone for severity, state, selection, verification, or destructive meaning.
- **Don't** choose arbitrary radii or spacing because a utility is visually close; use the measured component pattern.

## Known drift (to fix in the sweep)

The root token layer itself matches LEX-DS-001 v3.7: the font stacks are at `src/app/globals.css:9-12`, the light color set and `--radius: 0.625rem` are at `src/app/globals.css:88-128`, and the dark color set is at `src/app/globals.css:134-168`. The drift is in components and feature code.

1. **Workspace content-card radius.** LEX-DS-001 requires the shell content card at radius 12px. `SidebarInset` uses `md:...:rounded-xl`, which resolves to 14px in this theme because `--radius-xl` is `calc(var(--radius) * 1.4)` (`src/components/ui/sidebar.tsx:322`, `src/app/globals.css:56`).
2. **Error-row radius.** LEX-DS-001 requires error rows at radius 12px. Both the shared list error row and the chat response failure use `rounded-xl` (14px) (`src/components/states/list-failure.tsx:22`, `src/components/assistant-ui/elements/thread.aui.tsx:787`).
3. **Floating action-bar radius.** LEX-DS-001 requires the floating action bar at radius 12px; the implementation uses `rounded-xl` (14px) (`src/components/data-views/floating-action-bar.tsx:29`).
4. **Floating destructive action color.** LEX-DS-001 requires destructive actions in the floating bar to use `red-text` (`#B3202A` light, `#F0646C` dark). The implementation hard-codes `#F0646C` in both themes (`src/components/data-views/floating-action-bar.tsx:50`).
5. **Destructive menu-item color.** LEX-DS-001 requires destructive row-menu items in `red-text` (`#B3202A` light, `#F0646C` dark). The primitive uses the `destructive` token (`#8E1A22` light, `#F0646C` dark), so light theme is wrong (`src/components/ui/dropdown-menu.tsx:93`; consumed by `src/components/data-views/row-menu.tsx:64-66`).
6. **Destructive badge palette.** LEX-DS-001 has no `#f77a81` token, and attention badges should use `red-text`. The badge primitive hard-codes `#f77a81` in dark mode and uses `destructive` rather than `red-text` (`src/components/ui/badge.tsx:15`); a production attention status consumes it at `src/components/settings/retention-settings.tsx:253`.
7. **On/off dot palette.** LEX-DS-001's green status token is `success` (`#2F6B3A` light, `#7CC08A` dark). `OnOffDot` hard-codes the off-palette `#2F8F5B` and does not resolve by theme (`src/components/data-views/cells.tsx:120`).
8. **Data-table mobile breakpoint.** LEX-DS-001 defines mobile as below 768px. The data table switches to mobile rows below 640px (`src/components/data-views/data-table.tsx:63`, used at `src/components/data-views/data-table.tsx:134`).
9. **Card primitive geometry.** LEX-DS-001's standard card pattern is radius 12px and padding 20px. The shared `Card` primitive uses `rounded-md` (8px in this theme) and a 16px spacing variable (`src/components/ui/card.tsx:9`); it is consumed by `src/components/auth/auth-card.tsx:48`.
10. **Input-group geometry.** LEX-DS-001 inputs are 36px high (auth 44px) with radius 8px. `InputGroup` defaults to 32px and `rounded-lg` (10px) (`src/components/ui/input-group.tsx:17`); current callers correct height but not radius (`src/components/data-views/data-toolbar.tsx:62`, `src/components/auth/form-input.tsx:71-75`).
11. **Base empty primitive does not enforce the canonical empty pattern.** LEX-DS-001 uses a 40px icon tile with 10px radius and a semibold title (15–16px depending on context). The base primitive defaults to a 32px tile and a 14px medium title (`src/components/ui/empty.tsx:33`, `src/components/ui/empty.tsx:61`); unconstrained usages include `src/components/organizations/members.tsx:230-233` and `src/components/organizations/invitations.tsx:255-258`.
12. **A second legacy state system exists.** LEX-DS-001 requires the shared `Empty` and error-row patterns. `page-states.tsx` defines parallel plain-text `EmptyState`, `ErrorState`, and `NoAccessState` patterns (`src/components/states/page-states.tsx:34-52`, `src/components/states/page-states.tsx:55-71`, `src/components/states/page-states.tsx:74-87`), used at `src/components/auth/session-list.tsx:92`, `src/components/organizations/page-state.tsx:41`, and `src/components/organizations/organization-page.tsx:35`.
13. **Page-title typography.** LEX-DS-001 page titles are EB Garamond 32px, weight 400, letter-spacing −0.005em. The skill detail title is Inter 24px semibold (`src/components/skills/skill-detail-page.tsx:234`), and the new tabular review title is Inter 20px medium (`src/components/tabular/tabular-new-review-page.tsx:16`).
14. **Internal plumbing in UI copy.** LEXON product copy must describe outcomes, not implementation machinery. Usage settings expose OpenRouter, provider-cost accounting, reconciliation, and generation metadata (`src/components/settings/usage-settings.tsx:50`, `src/components/settings/usage-settings.tsx:222-225`).
15. **Raw text inputs bypass `Input`.** Standard fields should use the design-system primitive so height, radius, focus, invalid, and disabled states stay consistent. Raw `<input>` occurrences include `src/components/matters/documents/pdf-viewer.tsx:296`; `src/components/folders/move-to-dialog.tsx:218` and `src/components/folders/move-to-dialog.tsx:511`; `src/components/library/library-page.tsx:199`; `src/components/tabular/tabular-share-dialog.tsx:122`; `src/components/library/copy-matter-dialog.tsx:139`; `src/components/library/preset-catalog.tsx:231` and `src/components/library/preset-catalog.tsx:350`; `src/components/tabular/tabular-new-review-page.tsx:48`; `src/components/tabular/tabular-column-dialog.tsx:59`; `src/components/tabular/tabular-cell-drawer.tsx:160`; `src/components/auth/account-security.tsx:337`; `src/components/chat/chat-operation-panel.tsx:620` and `src/components/chat/chat-operation-panel.tsx:864`. (`type="file"` upload inputs are a separate browser file-picker concern.)
16. **Raw selects and textareas bypass `Select`/`Textarea`.** Raw `<select>` occurrences include `src/components/skills/skill-share-dialog.tsx:216`; `src/components/tabular/tabular-share-dialog.tsx:132`; `src/components/workflows/workflow-share-dialog.tsx:252`; `src/components/settings/audit-settings.tsx:343`, `src/components/settings/audit-settings.tsx:365`, and `src/components/settings/audit-settings.tsx:380`; `src/components/tabular/tabular-column-dialog.tsx:71`; `src/components/chat/quick-actions-manage.tsx:327`. Raw `<textarea>` occurrences include `src/components/tabular/tabular-column-dialog.tsx:92` and `src/components/tabular/tabular-cell-drawer.tsx:147`.
17. **Raw checkboxes bypass `Checkbox`.** LEX-DS-001 has explicit checkbox treatments, and the shared primitive owns focus and state behavior. Raw checkbox inputs remain at `src/components/tabular/tabular-rerun-dialog.tsx:52`, `src/components/organizations/organization-settings.tsx:371`, and `src/components/chat/quick-actions-manage.tsx:354`.
18. **Ad-hoc raw buttons bypass `Button` in feature code.** Some are specialized row/cell interactions that may need a reusable composite primitive rather than a visual `Button`, but standard action occurrences should be converted during the sweep. Examples include `src/components/auth/two-factor-challenge.tsx:40`; `src/components/library/copy-matter-dialog.tsx:156`; `src/components/skills/new-skill-dialog.tsx:137`; `src/components/workflows/new-workflow-dialog.tsx:153`; `src/components/settings/audit-settings.tsx:674`; `src/components/data-views/floating-action-bar.tsx:46` and `src/components/data-views/floating-action-bar.tsx:60`; `src/components/matters/members-dialog.tsx:406`; and `src/components/chat/chat-share-dialog.tsx:266`.
19. **Stale token-version comment.** The token block is still labeled `LEX-DS-001 v3.0.1` even though its values match v3.7 (`src/app/globals.css:85`). This is documentation drift, not visual drift.
