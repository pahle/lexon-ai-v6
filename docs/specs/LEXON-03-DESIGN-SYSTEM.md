---
version: "3.8"
name: Lexon
description: "Lexon brand v4.1 on shadcn/ui base-nova and assistant-ui components: white surfaces and ink text, Merah Segel red only for primary actions and flagged items, Inter for the interface, EB Garamond for headlines, TeX Gyre Bonum for legal quotations, light and dark themes."
brand-source: "docs/brand/lexon-2026-v4.1/ (product owner's LEXON Brand Kit 2026 v4.1)"

colors:
  background: "#FFFFFF" # White
  card: "#FFFFFF"
  popover: "#FFFFFF"
  muted: "#F5F4F4" # Surface
  border: "#ECEAEA" # Line Soft
  input: "#DDDADA"
  foreground: "#1A1718" # Ink
  muted-foreground: "#6B6567" # Muted
  primary: "#B3202A" # Merah Segel
  primary-foreground: "#FFFFFF"
  secondary: "#F5F4F4" # Surface
  secondary-foreground: "#1A1718"
  accent: "#F2F1F1" # hover surface
  accent-foreground: "#1A1718"
  destructive: "#8E1A22" # Merah Segel Deep: error text
  destructive-fill: "#8E1A22" # Merah Segel Deep: confirm button fill in destructive dialogs
  ring: "#B3202A"
  sidebar: "#F5F4F4"
  sidebar-primary: "#1A1718" # team switcher tile
  sidebar-primary-foreground: "#FFFFFF"
  sidebar-accent: "#ECEAEA"
  sidebar-border: "#E6E4E4"
  red-text: "#B3202A" # red text: pressed toggles, flagged items
  tint: "#F7E6E8" # reference numbers, highlights, pressed Deep thinking pill
  flag: "#FBF1F2" # flagged table cell (F13)
  deleted: "#9A9495" # struck-through text (F14)
  user-bubble: "#F5F4F4"
  night: "#080606" # auth cover panel (same in both themes)
  warning: "#8A5300"
  success: "#2F6B3A"

colors-dark:
  background: "#121011"
  card: "#1A1718"
  popover: "#1A1718"
  muted: "#242021"
  border: "#2C2829"
  input: "#57504F"
  foreground: "#F2F0F0"
  muted-foreground: "#A69FA1"
  primary: "#B3202A" # the red fill stays; white text 6.65:1
  primary-foreground: "#FFFFFF"
  secondary: "#242021"
  secondary-foreground: "#F2F0F0"
  accent: "#242021"
  accent-foreground: "#F2F0F0"
  destructive: "#F0646C" # error text
  destructive-fill: "#8E1A22" # same fill in both themes; white text 9.1:1
  ring: "#F0646C"
  sidebar: "#181516"
  sidebar-primary: "#F2F0F0"
  sidebar-primary-foreground: "#121011"
  sidebar-accent: "#2A2627"
  sidebar-border: "#2C2829"
  red-text: "#F0646C"
  tint: "#3A1A1E"
  flag: "#2A1517"
  deleted: "#7D7678"
  user-bubble: "#242021"
  night: "#080606"
  warning: "#E0A83A"
  success: "#7CC08A"

fonts:
  sans: "Inter (self-hosted from the brand package through next/font/local), system-ui, sans-serif"
  serif: "EB Garamond (self-hosted), Georgia, serif"
  document: "TeX Gyre Bonum (self-hosted), 'Bookman Old Style', Georgia, serif"
  mono: "ui-monospace, SFMono-Regular, Menlo, monospace"

radius: 10px # shadcn --radius (0.625rem); the composer uses 20px

components: "shadcn/ui base-nova and assistant-ui for structure, behavior, and accessibility; sizes, spacing, and type scale from the approved prototype (§5.5)"

breakpoints: [768px]
---

# Lexon Design System

| Field | Value |
|---|---|
| **Document** | LEX-DS-001 |
| **Version** | 3.8 |
| **Date** | 19 December 2026 |
| **Companions** | [Technology Stack](./LEXON-01-TECHNOLOGY-STACK.md) · [System Architecture](./LEXON-02-SYSTEM-ARCHITECTURE.md) |
| **Brand source** | [`docs/brand/lexon-2026-v4.1/`](../brand/lexon-2026-v4.1/README.md) (logo, fonts, kit theme) |
| **Visual target** | [`docs/design/f4.1-prototype/`](../design/f4.1-prototype/README.md) (revision 14.9, approved 2026-11-19) |

## Rationale

Lexon is a workspace for sustained legal reading and drafting in Indonesia.
Brand v4.1 is quiet and editorial: white pages, ink text, a serif voice for
headlines, and one red (Merah Segel) that is reserved for what matters: the
primary action and anything Lexon flags for the lawyer to check. The interface
should feel like a precise, trustworthy tool and stay quiet while a lawyer
reads a 60-page contract.

**Division of responsibility.**

- The **brand package** (`docs/brand/lexon-2026-v4.1/`) owns the logo files,
  the fonts with their licenses, and the brand palette.
- **This document** owns how the brand maps onto the interface: color tokens
  for both themes, type roles, logo placement, chat layout, the thinking
  indicator, and accessibility.
- **shadcn/ui `base-nova` blocks and components and the assistant-ui registry
  and examples** own component structure, behavior, keyboard handling, and
  accessibility. Build every screen from them.
- **The approved prototype** owns what the screen looks like: layout, sizes,
  spacing, type scale, copy, and states. Every screen is built **1:1** with
  its prototype state, adjusting the shadcn and assistant-ui components through
  classes and CSS variables. The page patterns in §5.5 write the prototype's
  measurements down; the prototype file is the reference when a value is not
  listed. Implementers do not design: a screen or state that is not in the
  prototype is added to the prototype first (§5.6).

## 1. Visual theme

- **White, ink, and one red.** White and Surface backgrounds, ink text,
  Merah Segel for primary actions, focus, and flagged items only. No
  gradients or decorative illustrations. Shadows are the component's own,
  except the composer's soft elevation (§5.3).
- **Light and dark themes.** Tokens are CSS variables (shadcn/ui convention)
  with one value set per theme. Users choose Light, Dark, or System; System
  is the default. Components never branch on the theme.
- **Dark theme keeps the red fill** for primary buttons (white text 6.65:1);
  red **text** and focus rings use the lighter `#F0646C`.
- **Desktop and tablet first** (≥ 768px). Below 768px (strictly: a 768px
  viewport is desktop/tablet, 767px is mobile), layouts stack and
  remain usable; dense views may show a "best on a larger screen" notice.

## 2. Color

The frontmatter lists every token. They map one to one onto the shadcn/ui
variables of the same name (`--background`, `--card`, `--popover`, `--muted`,
`--border`, `--input`, `--foreground`, `--muted-foreground`, `--primary`,
`--primary-foreground`, `--secondary`, `--secondary-foreground`, `--accent`,
`--accent-foreground`, `--destructive`, `--ring`, and the `--sidebar-*`
family: `--sidebar`, `--sidebar-primary`, `--sidebar-primary-foreground`,
`--sidebar-accent`, `--sidebar-border` as listed, `--sidebar-foreground` =
`foreground`, `--sidebar-accent-foreground` = `foreground`, `--sidebar-ring` =
`ring`). `--card-foreground` and `--popover-foreground` are `foreground`.
Lexon tokens with no shadcn equivalent use a `--lexon-` prefix
(`--lexon-destructive-fill`, `--lexon-red-text`, `--lexon-tint`, `--lexon-flag`, `--lexon-deleted`,
`--lexon-user-bubble`, `--lexon-night`, `--lexon-warning`, `--lexon-success`).
Charts (later slices) use Merah Segel, Ink, Muted, `#9A9495`, and `#DDDADA` in
that order.

Measured contrast (WCAG 2.2 relative luminance):

| Pair | Light | Dark |
|---|---|---|
| `foreground` on `background` / `card` / `muted` / `sidebar` | 17.8 / 17.8 / 16.2 / 16.2 | 16.7 / 15.7 / 14.2 / 16.0 |
| `muted-foreground` on `background` / `card` / `muted` / `sidebar` | 5.7 / 5.7 / 5.2 / 5.2 | 7.3 / 6.9 / 6.2 / 7.0 |
| `muted-foreground` on `sidebar-accent` | 4.8 | 5.8 |
| `primary-foreground` on `primary` | 6.65 | 6.65 |
| white on `destructive-fill` (Merah Segel Deep, dialog confirm) | 9.1 | 9.1 |
| `red-text` on `background` / `card` / `muted` | 6.7 / 6.7 / 6.1 | 6.1 / 5.7 / 5.2 |
| `red-text` on `tint` | 5.5 | 5.0 |
| `destructive` (error text) on `background` / `muted` | 9.1 / 8.2 | 6.1 / 5.2 |
| `ring` on `background` | 6.65 | 6.1 |
| `warning` on `background` / `card` / `muted` | 6.3 / 6.3 / 5.8 | 8.9 / 8.3 / 7.5 |
| `success` on `background` / `card` / `muted` | 6.4 / 6.4 / 5.8 | 8.8 / 8.3 / 7.5 |
| white / `muted-foreground` (dark) on `night` | 20.2 / 7.8 | 20.2 / 7.8 |

Rules:

- **Red is reserved.** Merah Segel is used only for the primary action on a
  screen, active switches and pressed toggles, focus rings, and items Lexon
  flags for checking. It is never decoration and never a second "danger"
  color.
- **Destructive actions** cannot be told apart by color, because red is the
  primary. Outside dialogs they use `Button variant="outline"` with explicit
  text ("Delete chat"). The confirm button inside the confirmation
  `AlertDialog` uses the `destructive` variant drawn with `destructive-fill`
  (Merah Segel Deep, white
  text) in both themes.
- `border` and `input` are decorative (≤ 2.4:1). Inputs rely on their label
  and the focus ring for the non-text cue.
- Status colors always come with an icon or a label, never color alone.
- **Status presentation map** (one shared map, §5.1). Every product status
  resolves to one tone; every tone renders its text label, and its icon is
  decorative:

  | Tone | Used for | Color | Icon |
  |---|---|---|---|
  | processing | queued, scanning, extracting, running | `muted-foreground` | loader circle (static; animated only inside a busy control) |
  | success | ready, done, verified, on | `success` | circle check |
  | warning | needs review, expiring, partial | `warning` | triangle alert |
  | attention / failed | flagged, failed, error, unverified, expired | `red-text` (flag) | circle alert |
  | stopped | cancelled, stopped, disabled | `muted-foreground` | circle slash |
  | neutral | any normal state | `foreground` on `muted` | none |

  Status color is never written as a hex value or a Tailwind palette class
  outside the token definitions; a static gate enforces this.

## 3. Typography

- **Interface and body:** Inter, self-hosted from the brand package through
  `next/font/local` (no runtime request to a font host), with
  `system-ui, sans-serif` fallback.
- **Headlines:** EB Garamond for the new-chat greeting, page titles, auth
  headings and statements, empty-state headlines, and Settings section titles.
  Not for buttons, labels, or body text.
- **Legal quotations:** TeX Gyre Bonum, reserved for quoted legal text and
  document excerpts (F8 onward). Not used in F4.1 screens.
- **Mono:** `ui-monospace, SFMono-Regular, Menlo, monospace` for code,
  aligned clause numbers, and ids.
- All three families ship with their licenses (OFL, GUST) and use a
  `font-display` value that never shows unreadable text.
- Sizes, weights, and line heights follow the prototype (§5.5). Type scale:

  | Role | Family | Size / line height | Weight |
  |---|---|---|---|
  | New-chat greeting | EB Garamond | 46px (mobile 32px) | 400 |
  | Auth title | EB Garamond | 36px / 1.1 (mobile 30px) | 400 |
  | Page title (list, platform, and creation pages) | EB Garamond | 32px / normal (the font's default), letter-spacing −0.005em | 400 |
  | Record title (one record: skill, workflow, matter, document, review) | EB Garamond | 30px / 1.15 (mobile 26px), letter-spacing −0.005em | 400 |
  | Status title | EB Garamond | 32px / 1.15 | 400 |
  | Settings section title | EB Garamond | 26px | 400 |
  | Auth cover statement | EB Garamond | 44px / 1.15 | 400 |
  | Answer and user message body | Inter | 16px / 1.75 (bubble 1.6); mobile 15px | 400 |
  | Answer heading | Inter | 16px | 600 |
  | Interface text, inputs, buttons | Inter | 14px (large inputs 15px) | 400 / 500 |
  | Descriptions, hints, errors | Inter | 13px | 400 |
  | Group labels, dates, disclaimer, badges | Inter | 12px | 500 / 400 |

## 4. Brand assets in the interface

- **Never retype "Lexon" in a live font as a logo.** Use the SVGs in the brand
  package through one `LexonLogo` component. The browser `<title>` and
  ordinary sentences in copy may contain the word.
- **Placement:**
  - **Team switcher:** organization initials on the ink tile
    (`sidebar-primary`) with name and member count. The **Personal workspace
    shows the Lexon monogram** in the tile. No wordmark in the sidebar; the
    collapsed (icon) sidebar shows only the tile.
  - **Sign-in and account pages:** the compact wordmark at 96px (88px on
    mobile) (ink on
    light, white on dark).
  - **Answers:** the thinking indicator while an answer runs and the static
    monogram next to "Thought for N seconds" when it completes (§5.4). No
    avatar.
  - **Favicon, Apple touch icon, manifest icons:** generated from the
    monogram.
- Keep clear space; never stretch, recolor outside the palette, or add
  shadows to the logo.

## 5. Components, spacing, and layout

- Start every screen from the closest published shadcn `base-nova` block or
  component, or assistant-ui example, and keep its structure and behavior;
  set sizes and spacing to the prototype (§5.5). Do not hard-code colors;
  colors come from the tokens.
- Use the component's own variants (`default`, `secondary`, `outline`,
  `ghost`, `destructive`, sizes).
- **Radius:** shadcn `--radius` is `0.625rem` (10px); component radii derive
  from it as shadcn defines. The composer uses 20px.
  Cards, error rows, the inset content card, data table cards, dialogs, and
  the floating action bar are **12px** regardless of the derived scale
  (shadcn's `rounded-xl` resolves to 14px here and is not used for them);
  inputs and buttons are 8px.
- **App shell:** shadcn `sidebar-07` in its **inset** form: the content is a
  rounded card on the sidebar canvas, with no hard header border.
  - Sidebar header: the team switcher (§4).
  - Tools, with no group label: **Assistant** (sub-items New chat and Chats);
    later tools (Tabular Review, Editor) join it. **Platform** (sub-items
    Accounts and Organizations) shows only to platform administrators.
    **Matters** (F6, briefcase icon) follows, with the five most recently
    active matters and All matters as sub-items, in personal and team
    workspaces. **Recent** is the only labeled group: the six
    latest chats with a per-chat menu (Rename, Delete), then View all chats.
  - Footer: `NavUser` with name and **job title** (email when no job title).
- **Page header:** the sidebar trigger at the top left. Chat pages add a
  divider and the full chat title, plus the floating pill (§5.3). Other pages
  show their title in the page body, not in the header.
- **Auth layout:** shadcn `login-02` with the form on the left and a **Night
  cover** on the right: a short red rule, the tagline "The AI workspace for
  Indonesian legal practitioners", an EB Garamond statement, and the domain.
  One wordmark only, in the form column (§5.5).
- New layouts with no published block use the Tailwind spacing scale.
- **Visual target:** a slice that changes UI starts from a prototype the
  product owner approves (current: `docs/design/f4.1-prototype/`, revision 14).
  Screens are built 1:1 with it and checked as §5.6 requires.

### 5.1 UI patterns (required in every slice)

Built from shadcn `base-nova` components. Each pattern appears in a state of
the approved prototype (`docs/design/f4.1-prototype/`).

- **Fields:** `Field` + `FieldLabel` + control + `FieldDescription` /
  `FieldError`. Validation runs on submit, then live for fields already
  touched. An invalid field sets `aria-invalid` and `data-invalid` on the
  Field: the border and the error text turn red (`destructive`), and the
  label stays ink. The error text is linked with
  `aria-describedby`. Errors say what to do ("Enter a valid email address.").
- **Passwords:** every password input (sign in, sign up, reset, change,
  confirm identity, admin setup) is an `InputGroup` with an end
  `InputGroupButton` that toggles visibility: eye / eye-off icon,
  `aria-label` "Show password" / "Hide password", `aria-pressed`. Keep the
  correct `autocomplete` value.
- **Pending actions:** the busy button shows `Spinner` and a present-tense
  label ("Signing in…", "Saving…"), keeps its width, and blocks repeat
  submits; other inputs stay readable.
- **Server errors:** a form-level `Alert` (destructive) above the fields,
  generic copy where security requires it (sign in, reset). Unexpected
  failures never show raw messages.
- **Confirmations:** non-blocking results (saved, invited, shared, role
  changed, revoked) use a `Sonner` toast; errors that block a form or a
  control stay inline at that form or control and keep the draft; load
  failures use the states kit's error variant; destructive operations that
  delete data use the confirmation `AlertDialog`. One shared error presenter
  chooses the surface and the copy (LEX-ARC-001 §3.7).
- **Empty and loading:** `Empty` (icon, title, one sentence, optional action)
  for empty lists; `Skeleton` rows for loading lists and tables; a spinner
  only inside the control that is busy.
- **States kit (one implementation, `@/components/states`).** Five states,
  never visually or textually interchangeable, each in the layouts below:

  | State | Meaning | page / list | inline (sidebar, dialog section, card line) | route |
  |---|---|---|---|---|
  | Loading | request in flight | skeleton rows or cards shaped like the result; label for assistive technology only | one skeleton line | — |
  | Empty | the server returned no records | `Empty`: 40px icon tile (radius 10px), semibold title (15px in a list card, 16px on a page), one 13px sentence, one permitted action | one 13px muted line | — |
  | No results | filters or search excluded existing records | `Empty` with the search icon, "No <things> match “<query>”" (or "these filters"), "Try other words or reset the filters.", Reset filters | one line with Reset | — |
  | Error | the request failed | error row (§5.5) naming what failed, Try again; a retry in flight keeps the row with a busy Try again | one 13px muted line + underlined Try again | — |
  | No access | refusal by permission or visibility | — | compact muted line with a lock icon | status page (§5.5): 24px lock icon, one title, one sentence, a safe destination; never confirms that a hidden object exists |

  Copy names the thing ("documents", "sharing settings"); feature code
  supplies the thing, the kit supplies the grammar. Retry preserves filters,
  search, form drafts, and selections that still exist.
- **Load failures are never empty states:** a list or page whose request
  fails shows what failed ("We could not load members.") with Try again,
  never its `Empty` state or a blank area. Lists in the main area and in
  Settings use the error row (§5.5); the sidebar uses one inline line
  (§5.5 Shell).
- **Save failures keep the draft:** a failed save keeps every value the user
  typed, shows the form alert above the fields ("We could not save your
  profile. Your changes are still here. Try again."), and leaves Save
  enabled to retry. Only a value the server rejected reverts, with its own
  field error.
- **Destructive actions:** an outline trigger with explicit text, then an
  `AlertDialog` that names the object ("Remove Dewi Lestari from Hukum
  Nusantara?") with a `destructive` confirm button (§2).

### 5.2 Settings

- **One Settings dialog** for personal and organization settings, built from
  the shadcn `sidebar-13` block (a sidebar inside a `Dialog`). It opens from
  the user menu (and Ctrl/Cmd + ,) on any workspace page, closes with the X,
  Escape, or the backdrop, and returns focus to its opener.
- **Sections:** an **Account** group (Profile, Appearance, Security) for
  everyone, then a group named after the active organization when it is a
  team: Members (every role), Invitations (admin and owner), Matters (admin
  and owner, §5.8), General (owner). Section titles use EB Garamond. Profile includes an optional Job
  title (1–80 characters). Later personal settings (memory, connectors, my activity,
  privacy) are added as sections here.
- **State in the URL:** the open dialog and its section are reflected in a
  `settings=<section>` search parameter so a link or a reload reopens it;
  closing removes it. Sections always refer to the **active** organization;
  a section the user's role does not allow shows the no-access state and
  requests nothing.
- **Platform administration** stays a sidebar destination with its own pages.
- Single breakpoint at 768px (shadcn's mobile breakpoint).
- All motion respects `prefers-reduced-motion`.

### 5.3 Chat

- **Chat page chrome:** the sidebar trigger at the top left, then a divider
  and the **full chat title** (truncated with an ellipsis only when it does
  not fit), on desktop and mobile. A floating pill at the top right holds
  **New chat (+)** and **chat actions (⋯)** with Rename (a dialog) and Delete
  (an alert dialog), the same flows as the Recent menu.
- **New chat:** an EB Garamond greeting with no logo, the composer centered,
  and one row of short starter pills under it with no label. A pill inserts
  an editable template into the composer, focuses the editable part, and
  never sends.
- **Thread:** thread and composer are 880px wide. Assistant answers are
  reading blocks with no bubble and no avatar; user messages sit in a
  `user-bubble` bubble. Citations (F8) render as compact inline markers on
  `tint`.
- **Composer:** elevated (soft shadow, 20px radius), a round send/stop
  button, and the **Deep thinking** pill (`aria-pressed`; pressed: `tint`
  background, `red-text` label). A fade sits above the composer; a
  scroll-to-latest button appears while streaming.
- **Reasoning and status:** "Thought for N seconds" with a collapsible
  reasoning summary, next to the indicator or finished mark (§5.4).
- **Answer actions:** icon-only buttons (Copy, Good response, Bad response,
  Regenerate) with a tooltip and `aria-label`; Copy turns into a check with
  "Copied". Feedback confirms with a toast.
- **Stopped, reconnecting, failed:** a stopped answer keeps its partial text
  and ends with the status line "You stopped this response."; a dropped
  stream shows "Connection lost. Reconnecting…" with a wifi icon; a failure
  shows one error row with "The response could not be completed." and Try
  again.
- **Editing a message:** the message becomes an edit box with Cancel and Save
  below it, right-aligned; the answers after it are muted until saved.
- **Tool activity rows** (F5, prototype revision 17): a tool row always
  follows at least one sentence of the answer, never directly under the
  thinking header. It is one plain line in `muted-foreground` at the answer's
  15px size: a 15px Lucide icon, what the tool did with its key result in
  `foreground` weight 500, and a 14px chevron; no border, no background.
  Expanded, the input and the result are field lists (label column in
  `muted-foreground`, value in `foreground`) on `muted` blocks with radius
  12px; never raw JSON. Running: a shimmering present-tense label while the
  header keeps the live mark. A non-outcome (failed tool, rejected or
  expired approval) uses `red-text` for icon and label; completed rows stay
  muted.
- **Waiting for you:** while a run waits for the user, the answer ends with a
  `tint` pill (24px high, a `red-text` 8px dot, 13px weight 500 `red-text`
  label "Waiting for you"). The chat's Recent item shows a 7px `primary` dot,
  and its Chats row shows the same pill before the time.
- **Docked panels:** a pending question or approval is a panel directly
  above the composer (same width, 1px `border`, radius 16px, the composer
  shadow, 8px gap), never a modal and never a card in the thread. The
  composer stays usable.
  - Question: the question at 15px weight 500 in the header with the close
    button (Answer in chat instead) on the right; with several questions the
    right side also shows Previous, "n of N" and Next before a divider and
    the close button. Options are numbered rows (24px `muted` number tile,
    14.5px label, optional 13px description) separated by 1px `border`; one
    click answers, number keys select, and a chosen row gets a `tint` tile
    and a `red-text` check. A last row "Write another answer" takes free
    text. The footer has the expiry time on the left and "Skip this
    question" (several questions) and "Answer in chat instead" on the right.
  - Question kinds (F5 decision 8): a select-all-that-apply question shows
    "Select all that apply" (13px `muted-foreground`) under the question and
    checkbox rows (18px box, radius 5px; checked is `red-text` fill with a
    `background` check) instead of number tiles; a text-only question shows
    one 40px text field under the question. Neither answers on one click:
    the footer adds a primary Next (Send on the last question), and Enter in
    the text field acts as Next. On mobile the footer drops "Answer in chat
    instead" (the close button does the same).
  - Approval: the header says what Lexon wants to do; the details are a
    field list on a `muted` block; the footer has the expiry time on the
    left and Reject (outline, Esc) and Approve (primary, Ctrl+Enter)
    side by side on the right. Enter alone never approves.
  - On mobile the expiry time and the keyboard hints are hidden and the
    field lists stack.
- **Decision records:** after a decision the thread keeps a compact record:
  questions as a bordered box (radius 12px; each question in
  `muted-foreground`, then the answer, "Skipped" or "Answered in chat");
  approvals as one tool-style row ("Renamed this chat", "You rejected the
  rename", "Rename expired after 24 hours").

### 5.4 Thinking indicator

One reusable component in the assistant message header (about 20px), drawn in
SVG with a small amount of script, built in-house with no third-party assets.
The prototype README and `fm-strip.png` / `finish-strip.png` show it.

- **Marks:** the Lexon monogram, §, Writing (signature stroke), Paper (page
  with lines), Highlighter (band over lines), Column (courthouse with three
  pillars catching light), ¶.
- **Order:** every round starts with the Lexon monogram (outline draws, then
  fills), then each other mark exactly once in a shuffled order (shuffle bag),
  then a new round.
- **Between marks:** the shape un-writes into about 26 dots that wander for
  10–14 s, switching between randomly chosen patterns (scatter, orbit, swarm,
  spiral, figure-8) every 3.5–5 s with smooth blending, then settle onto the
  next mark, which draws through them. No jumps.
- **Finish:** when the run completes, from any phase, the motion gathers into
  the Lexon monogram (about 3 s) and stops. The static monogram then stays
  next to "Thought for N seconds" on every completed answer, rendered without
  animation for answers loaded later.
- **Labels and timing** follow F4: no "Thought for" without a measured
  duration. A failed or stopped answer whose thinking phase finished (a
  duration was measured before the failure) still shows "Thought for N
  seconds" next to the static mark; one with no measured duration shows the
  mark alone (owner, 2026-11-19).
- **Reduced motion:** a static mark only.
- **Accessibility:** the graphic is `aria-hidden`; a polite status text says
  "Thinking" and "Answer complete".
- **Performance:** animation never blocks rendering of streamed text.

### 5.5 Page patterns (required in every slice)

Every page uses one of these patterns. Values are measured from the approved
prototype (revision 14) at 1440×900 and 390×844; a value not listed here is
read from the prototype source. Colors are tokens (§2). "Mobile" means a
viewport strictly below 768px (CSS `width < 768px`); 768px is desktop/tablet.

**Shell**

- Canvas `sidebar`. Sidebar 256px wide, padding 8px, item gap 4px; collapsed
  (icon) 64px with padding 8px 16px. Mobile: hidden; a `Sheet` 300px wide opens from the left over
  an `overlay`.
- Switcher and user rows 48px high. Tile and avatar 32px, radius 8px, 12px
  semibold initials; the avatar sits on `sidebar-accent`.
- **One grid, straight edges.** Every row spans x 8–248 with padding 0 8px,
  so content runs from x 16 to x 240 (mobile sheet: 16 to 284).
  - Left edge x 16: the team tile, nav icons, the "Recent" label, Recent
    titles, the View all dots, and the avatar. Sub-items are indented (text at
    x 42).
  - Right edge x 240: the visible glyph of every chevron (team switcher,
    Assistant, user row), the shortcut text ("Ctrl Alt N"), and the row ⋯.
    Icons whose glyph is inset in its 16px box are offset so the glyph, not
    the box, meets the edge.
  - Recent titles truncate with an ellipsis before the ⋯ slot.
- **Collapse.** The tile and the avatar keep their position (x 16, same y).
  The Assistant icon sits centered in its 32px button under the tile (glyph
  x 24–40), so it shifts 8px right when collapsing; the tile, avatar, and
  every y position stay put.
- Nav item 32px high, radius 6px, padding 0 8px, 14px; active and hover
  `sidebar-accent`, active weight 500. Sub-items 28px, indented by a 1px
  `sidebar-border` line (margin-left 15px, padding-left 10px).
- Group label ("Recent" only): 12px, weight 500, `muted-foreground`, padding
  14px 8px 6px. Empty Recent: "No chats yet." 13px `muted-foreground`.
  Recent that fails to load: "We could not load recent chats." 13px / 1.5
  `muted-foreground`, padding 4px 8px, followed by a "Try again" text button
  (13px weight 500 `foreground`, underlined).
- Content card: margin 8px 8px 8px 0, radius 12px, `background`, a 1px
  `border` ring plus `0 1px 3px rgba(8,6,6,.04)`. Mobile: full screen, no
  margin, radius, or ring.

**Header**

- 52px high (mobile 56px), padding 0 14px (mobile 0 10px). Sidebar trigger:
  icon button 28px, radius 6px.
- Chat pages: a 1×16px `border` divider, then the chat title (14px,
  `foreground`, one line, ellipsis). Right: the floating pill (padding 3px,
  fully round, `background`, a 1px `border` ring plus
  `0 4px 12px -6px rgba(8,6,6,.18)`) with two 28px round icon buttons. Its
  menu opens 6px below, right-aligned, 180px wide; Delete uses `red-text`.
- Chats, status, and platform pages: the trigger only.

**Chat thread**

- Thread and composer max 880px, thread padding 24px 24px 40px, 32px between
  turns. Mobile: padding 16px 16px 0, 22px between turns.
- User bubble: `user-bubble`, radius 20px, padding 12px 18px, 16px / 1.6, max
  80% wide (mobile 88%), right-aligned.
- Answer: 16px / 1.75 (mobile 15px), 12px gap between blocks; paragraphs and
  lists 8px bottom margin, list indent 22px, list items 3px apart; headings
  16px semibold with 6px above and 4px below.
- Answer header: 20px mark, 8px gap, 14px `muted-foreground` label with a
  14px chevron.
- User message actions (Copy, Edit, Lucide `copy` and `pen` at 14px) sit under
  the bubble; they are hidden while an answer is running and always visible
  on touch.
- Action row: 32×32px icon buttons, radius 8px, 16px icons, 2px apart,
  aligned to the text edge (margin-left −8px); tooltip 12px on `foreground`
  above the button (on mobile, the first button's tooltip aligns with its
  left edge so it never leaves the screen). Pressed or copied: `red-text`.
  Copy that fails: the copy icon becomes the 16px alert icon in the normal
  icon color, with the tooltip "Could not copy" and the accessible name
  "Could not copy. Try again"; the next click tries again.
- Status line (stopped, reconnecting): 16px / 1.6 `muted-foreground`, 18px
  icon, 8px gap.
- Error row: `muted` with a 1px `border`, radius 12px, padding 10px 10px 10px
  14px, 15px text, 12px gap, outline Try again at the right.
- Edit box: radius 16px, padding 14px 16px, `ring` border plus a 3px ring at
  18%; Cancel (outline) and Save (primary) 10px below, right-aligned, 8px
  apart; later answers in `muted-foreground`.
- Thread loading: skeletons (a 44px bubble at 55% width, then four 12px
  lines) and the normal composer, disabled, with the reason line "Loading
  this chat…" (Composer).
- Scroll-to-latest: 36px round button, centered, 12px above the top of the
  composer box; it moves up as the composer grows and never covers it.

**Composer**

- Wrapper padding 0 24px 14px (mobile 10px 14px 12px); a 40px fade above it
  on thread pages.
- Box: radius 20px, 1px `border`, padding 16px 14px 12px 16px, 10px gap,
  shadow `0 10px 30px -14px rgba(8,6,6,.22), 0 2px 6px -2px rgba(8,6,6,.06)`.
  Text 16px, minimum 56px tall; it grows with its text up to 200px (mobile
  144px), then scrolls inside. Typed text is never clipped.
- Deep thinking pill 32px high, fully round, padding 0 10px, 13px weight 500.
  Send and stop: 36px round `primary`; disabled send at 40% opacity.
- Disclaimer 12px `muted-foreground`, 8px below, centered.
- Reason line: when the composer cannot send, the disclaimer line shows why
  instead, announced politely (`role="status"`). While the chat is loading it
  reads "Loading this chat…" in `muted-foreground`. While an answer is
  arriving it stays the disclaimer until the user tries to send (Enter with
  text); then it reads "Wait for the answer to finish, or stop it." in
  `foreground` until the answer ends. Send's accessible name adds the
  reason: "Send (unavailable: the chat is loading)", "Send (unavailable: an
  answer is still arriving)".
- New chat: greeting (§3), composer, and starter pills stacked with 22px gaps,
  centered with 80px extra space below. Starter pills: 14px, padding 8px
  14px, fully round, 1px `border`, 8px apart, one row (wrapping on mobile).
  The chosen pill shows `foreground` border on `muted`; its template appears
  in the composer with each placeholder on `muted`, radius 4px.

**Auth pages**

- Two equal columns. Left: `sidebar` background, padding 40px, the compact
  wordmark (96px) top left; the form block (max 400px wide, 20px gaps) is
  centered in the remaining height. Right: the Night cover, padding 48px, the
  rule (40×2px) and tagline at the top, the statement (§3, max 520px), the
  domain (13px) at the bottom right. No second wordmark.
- Mobile: one column on `background`, padding 28px 20px; the wordmark is
  centered at the top, and the form block (full width) is centered vertically
  in the remaining height, not placed right under the wordmark.
- Title block: title (§3) and description (15px / 1.55 `muted-foreground`)
  10px apart. No icon above the title.
- Inputs 44px high, 15px, radius 8px, padding 0 14px. Primary button 40px,
  full width. Secondary links ("Back to sign in", "Use a recovery code"):
  14px weight 500 `muted-foreground` with a 16px arrow or icon, centered.
- Form alert (wrong credentials): `flag` with a 1px `red-text` border, radius
  10px, padding 12px 14px, 16px alert icon, 14px / 1.5 text, above the
  fields.
- Pending: inputs disabled at 60% opacity; the button keeps its width and
  shows a 16px spinner and "Signing in…".
- Two-step code: six slots in one row, 56px high, 8px apart, radius 10px,
  22px digits; the active slot has the focus ring.
- Invitation card: 1px `border`, radius 12px, padding 16px; organization tile
  40px; details as a two-column list (labels `muted-foreground`).
- Onboarding steps: 28×4px bars, the done ones `foreground`, "Step N of 3"
  13px.

**Status pages** (not found, organization not found, workspace error, no access)

- Centered stack, max 440px wide, 12px gaps, shifted up by 120px of bottom
  padding. Icon tile 56px, radius 14px, `muted`, 24px icon. Title (§3), one
  sentence 15px / 1.55 `muted-foreground`, a 40px primary button, and an
  optional secondary link. Inside the shell when the user is signed in; the
  standalone not-found page shows the wordmark at the top left (centered on
  mobile).

**List pages** (Chats)

- Column max 768px, padding 28px 24px (mobile 20px 16px), 14px gaps. Title
  (§3) with the primary New chat button on the same line; a 36px search input
  with a 16px icon at 12px.
- Rows: padding 12px, radius 10px; title 14px weight 500; date 12px
  `muted-foreground`; search snippets 13px / 1.5 with matches highlighted (light `tint`; dark #4A1E23, as in the prototype).
  Date group labels 12px weight 500.
- Loading: a skeleton row per item (title 40–70% wide, date 52px). Empty and
  no results: the `Empty` pattern (40px icon tile radius 10px, 16px semibold
  title, one sentence, one button).

**Settings dialog**

- Fixed 1000×680px whatever the section, radius 12px. Header 56px with
  "Settings" (16px semibold) and the close button. Navigation 240px on
  `sidebar`, padding 12px, group labels as the shell. Body padding 28px 32px,
  scrolling inside.
- Section: title (§3), description 13px `muted-foreground`, then rows (padding
  16px 0, 1px `border` below): label 14px weight 500 with a 13px description
  on the left, control on the right (inputs 280px × 36px). Save at the bottom
  right.
- Members and invitations: rows of avatar (32px), name and email, role
  control, and actions. Sessions: device icon tile (36px, radius 10px),
  device name ("Chrome on macOS"), last activity ("Active now", "Signed in
  N days ago"; no location), "This device" badge, Sign out. When the list
  fails to load, the error row replaces the rows, under the section title
  and description.
- Mobile: a full-screen sheet; 56px header with back, section name, and
  close; body padding 20px 16px; rows stack the control under the label
  (switches and single buttons stay on the right).

**Dialogs, menus, toasts**

- Dialog 440px wide (mobile: screen width minus 32px), padding 24px, radius
  12px; title 18px semibold; text `muted-foreground` / 1.5; buttons
  right-aligned, 8px apart, 16px above. Destructive confirm uses
  `destructive-fill`.
- Menus: radius 8px, padding 4px, items 32px, radius 4px, 14px with 16px
  icons.
- Toast: top right, 20px from the top and 24px from the right, 320px wide,
  radius 10px, padding 12px 16px, 14px with a check icon. Mobile: 12px from
  both sides. Never over the composer.

**Platform pages**

- Column max 880px, padding 28px 24px 40px, 24px gaps; title (§3) and a 14px
  description. Cards: 1px `border`, radius 12px, padding 20px, 16px gaps;
  card title 16px semibold with a 13px description. Fields 36px in two
  columns (one on mobile); actions right-aligned.
- Tables: 1px `border`, radius 12px; header row 40px on `muted`, 13px weight
  500; rows 56px; status as badges (warning badges in `red-text`); a chevron
  opens the detail. Mobile: each row stacks its cells. Loading, empty, and
  error use the skeleton, `Empty`, and error-row patterns.
- Lists and record pages in platform administration use the data views kit
  (§5.7).

**Controls**

- Buttons 32px (small 30px, large 40px), radius 8px, padding 0 12px, 14px
  weight 500. Inputs 36px (auth 44px), radius 8px, padding 0 12px. Badges
  20px, fully round, 12px weight 500. Switch 36×20px. Skeleton lines 12px,
  radius 6px, `muted` (`sidebar-accent` inside the sidebar).

### 5.6 Prototype fidelity (required in every slice that changes UI)

- **One state per capture.** The visual capture ids of a slice and the state
  names in its prototype are the same list. A screen or state without a
  prototype state is added to the prototype and approved before it is built.
- **Same content.** Visual fixtures use the prototype's data (names,
  organizations, chats, dates) so captures and prototype states can be
  compared directly.
- **Comparison sheets.** For every capture id, viewport (1440×900,
  390×844), and theme, the slice produces a sheet with the prototype state,
  the capture, and a difference overlay, rendered in the same browser with
  the same fonts, and reports the share of differing pixels. Animated parts
  (thinking indicator, caret, spinners) are masked.
- **Gate.** A sheet over 1.5% differing pixels fails. It is fixed, or listed
  in the slice's `deviations.md` with the reason and approved by the product
  owner before the goldens are locked. Review happens on the sheets, not on
  captures alone.

### 5.7 Data views kit (required for every list and record page)

Every list of records and every page about one record is built from these
parts. They are implemented once as shared components in `frontend/` and
reused. A slice that needs a list or a record page composes them; it does
not draw a new table or detail layout. A need these parts cannot meet (a
board, a timeline, a document viewer) is a new pattern, added here first.

The prototype's **kit pages** show every part, one page per family: `kit-table` (list page, cell types), `kit-detail` (record page), `kit-states` (loading, empty, no results, failure), and `kit-overlays` (row menu, facet filter, dialogs, floating action bar). A new family of shared parts, for example forms, gets its own kit page when it is approved. The platform console (revision 16) is the first user. Values are measured at 1440×900 and
390×844.

**Buttons carry icons.** Every action button pairs a 16px Lucide icon with
its label:
- plus: create or add; user-plus: invite; send: send; mail: email again;
- log-out: sign out; ban: disable; check-circle: enable; x: cancel or reset;
- download: export; rotate: try again; columns: column options.

Dialog Cancel buttons and text links have no icon. Icon-only buttons (row
menu ⋯, open ›, copy, pagination) have an accessible name and a tooltip.

**List page**

- **Page header:**
  - title (§3) and a 14px `muted-foreground` description;
  - the page's primary action on the right, bottom-aligned, at its natural
    width;
  - column max 1120px, padding 28px 24px 40px (mobile 20px 16px), 20px
    gaps.
- **Tabs** (optional) split one list into views, for example Accounts and
  Invitations:
  - 40px, 14px weight 500, `muted-foreground`; the selected tab in
    `foreground` with a 2px `foreground` underline on a 1px `border` line;
  - each tab may show a count pill (12px on `muted`, fully round).
- **Data table card:**
  - 1px `border`, radius 12px, `background`, clipping its content;
  - optional card header (padding 16px 20px): a 15px semibold title with
    a count pill, then a 13px description.
- **Toolbar** (padding 14px 20px, 8px gaps):
  - search input 280px × 36px with a 16px icon;
  - one **facet button** per filter: 36px, a dashed 1px `input` border,
    radius 8px, 13px weight 500, a plus-circle icon and the label. Selected
    values follow a 1px divider as 20px `muted` chips. The facet opens a
    220px listbox menu of checkbox options, then Clear filter;
  - **Reset** (x icon, text button) when any filter or search is active;
  - on the right: optional outline tool buttons (Columns) and the card's
    primary action when the page header has none.
  - Mobile: the search takes the full width, and the facets wrap under it.
- **Table:** a semantic `table`.
  - Header row 40px on `muted`, 13px weight 500 `muted-foreground`. A
    sorted column shows its label in `foreground` with a 14px arrow and
    sets `aria-sort`.
  - Body rows 48px, 14px, with a 1px `border` between rows. Outer cell
    padding 20px, inner 12px.
- **Cell types:**
  - **Identity:** a 32px round initials avatar (a square initials tile for
    organizations; a dashed tile with a mail icon for an invitation), then
    a weight 500 name over a 12px `muted-foreground` second line. Both stay
    on one line with an ellipsis. A role badge may follow the name.
  - **Text** and **muted text** (dates, emails, people).
  - **Number and money:** right-aligned, tabular figures; money as
    `Rp 1.250.000`.
  - **Status badge:** neutral for normal states, `red-text` warning for
    states that need attention (Unverified, Expired), and a filled `muted`
    badge for inactive states (Disabled).
  - **On/off dot:** a 6px dot (green for on, `muted-foreground` for off)
    and the word.
  - **Tag:** a 20px `muted` chip for roles and types.
  - **Link**, **open ›** (for related rows), and the **row menu** (a 28px
    ⋯ icon button; the menu sits right-aligned 4px below, each item has an
    icon, destructive items are last in `red-text`).
- The whole row opens the record; the row menu holds the record's actions.
- **Selection** (only for lists with bulk actions):
  - a 52px checkbox column; selected rows on `muted` at 70%;
  - a **floating action bar** that appears while at least one row is
    selected. It always floats centered over the content area, 24px above
    the bottom of the screen (16px on mobile), wherever the page is
    scrolled. It enters with a short rise (none under reduced motion), and
    the page gains 96px of bottom space so the last row and the footer stay
    reachable. It has a `foreground` surface, radius 12px, a checkbox and
    "N selected", a divider, icon and label actions (destructive in
    `red-text`), a divider, and a clear (x) button that ends the
    selection. On mobile, selectable rows show their checkbox at the left.
- **Footer** (padding 10px 16px 10px 20px, 13px `muted-foreground`, a 1px
  `border` above):
  - the count ("248 accounts");
  - on the right: Rows per page (10, 20, 50), "Page N of M", and first,
    previous, next, last icon buttons (30px, outline; disabled at 45%).
  - Mobile: the count, the page, and the four buttons.
- **States inside the card**, under the header row:
  - loading: skeleton cells, one row per page row;
  - empty: a 40px icon tile, 15px semibold title, one 13px sentence, one
    button;
  - no results: the same, with Reset filters;
  - failure: the error row (§5.5) with Try again, inset 16px 20px 20px.
  - A failure is never shown as empty (§5.1).
- **Mobile rows** (viewport strictly below 768px; at 768px and wider the
  table stays a table): the table becomes a list. Each row shows the avatar or
  tile, the name, the second line, the badge or tag on its own line, then
  one 13px summary line. The row menu stays at the right.

**Record page**

- Back link to the list (§5.5 secondary link style).
- **Record header:**
  - a 56px round avatar (a 14px-radius tile for organizations);
  - the title (EB Garamond 30px) with status badges;
  - a 13px meta line of icon-and-text items (email, joined, last active),
    16px apart;
  - actions on the right: outline actions with icons, destructive ones in
    `red-text`, and one primary at most.
  - Mobile: a 48px avatar, a 26px title, and the actions wrap under it.
- **Body:** one column, every card full width, so the edges always line
  up. The order is:
  1. **Stat tiles:** one row of 2–4 tiles (1px `border`, radius 12px,
     padding 14px 16px): a 12px icon-and-label line, a 22px semibold value,
     and an optional 12px supporting line. Mobile: one tile per row, label
     left and value right.
  2. **Details card:** header with a 1px rule, then property rows in two
     columns (one on mobile). Each row has a 13px `muted-foreground` label
     in a 132px column (104px on mobile) and a 14px weight 500 value,
     left-aligned, one line with an ellipsis, and a 1px `border` between
     rows. Ids use a 12px mono face with a copy button.
  3. **Related records:** a data table card with a title and count pill,
     using the same table, states, and footer.
  4. **Forms** that act on the record (for example Replace owner email):
     a card with a title, description, field, and an action with an icon.
- **Confirmations** use the dialog pattern (§5.5). The confirm button
  carries its icon and is `primary`, or `destructive-fill` when it removes
  access or data.


### 5.8 Matters (F6)

- **Term:** the interface says **Matter**; code and documents may say project.
- **Matters page:** a data views kit list (§5.7) with tabs All, Owned by me,
  Shared with me; search; columns Name (matter number on a second muted
  line), Practice area, Owner, Your role (plain text), Chats, Last activity;
  New matter as the primary action.
- **Matter page:** EB Garamond title, a muted meta line (matter number ·
  practice area), and on the right an avatar stack of 24px overlapping
  initials circles, Members, Settings and a menu (owner only; a viewer sees
  the plain text "Viewer"). Below: the project composer (owners and editors),
  a Chats table card, and an Instructions card (Edit for owners and editors;
  on mobile it stacks above the chats, clamped to three lines with Show more).
- **Row menus** on chat lists appear only on chats the signed-in user owns.
- **Read-only chats** (another member's project chat, a chat shared with the
  user) replace the composer with one muted bar with a lock icon: "<Name>'s
  chat · read-only" or "Shared by <Name> · read-only". Only Copy remains in the
  answer actions. The chat header shows the matter as a chip before the title.
- **Members and share dialogs:** an add row (input "Add people by name or
  email", a role select, Add), then one row per person with initials, name,
  email, role select and remove. A member restricted by the organization is a
  greyed row reading "Access restricted by your organization", with no
  controls.
- **Canonical share dialog (shared primitive, every shareable resource).**
  One implementation serves chat, workflow, skill, and tabular review through
  a narrow resource adapter; a new shareable resource adds an adapter, never
  a layout.
  - **Grammar, in order:** title "Share “<name>”"; one plain-language
    sentence that explains what access means for this resource ("People you
    share with can read this chat. They can’t reply, edit, or delete it." /
    viewer–editor meaning; "Sharing stays inside this organization."); an
    optional **Visibility** radio group (Private / Organization) only when
    the resource has one, with the reason when Organization is unavailable;
    the add row; then the people list: the owner first, labelled "Owner",
    without controls; one row per grant (32px initials avatar, name, email,
    role select or the plain text "Can view" where the resource has no
    roles, remove icon button); restricted rows as above.
  - **Capability labels:** roles are offered only where the resource
    contract has them (chat: read-only; workflow, skill, tabular review:
    Viewer and Editor). No cross-organization sharing.
  - **Mutation feedback:** each Add, role change, visibility change, and
    removal takes effect immediately. The control that started it is busy
    (spinner inside it, width kept, repeats blocked) until the server
    answers; success re-reads the server's list and shows a toast; failure
    shows the error inline at that control, keeps the picked person and
    role, and never leaves a row the server did not confirm.
  - **Member search:** debounced, cancels the previous request, excludes
    people already listed, and states searching, no match ("No members match
    “<query>”."), and failure (inline line with Try again). Results belong to
    the active organization only.
  - **Keyboard and focus:** focus starts in the add input; the dialog traps
    focus; every control has a visible focus ring and a name ("Role for
    Dewi Lestari", "Remove Dewi Lestari"); Escape and the backdrop close the
    dialog unless a change is in flight; closing returns focus to the Share
    trigger. Targets are at least 28px.
  - **Fitting:** names wrap to at most two lines; emails truncate with an
    ellipsis and keep the full value available; at 390px the add row stacks.
- **Scope badge (shared primitive).** One badge for Built-in, Organization,
  and Personal: `Badge variant="outline"`, 12px weight 500, identical for
  workflows and skills. Other resources use it only when their contract has
  a scope.
- **Settings → Matters** (organization owners and admins): names only, never
  chats or instructions; a Restricted count column; the row menu's Restrict
  access opens a dialog that explains that only owners and admins can lift a
  restriction, lists restricted members ("Restricted by <Name> · <date>") with
  Lift.
- **Visual target:** prototype revision 18 states `matters-*`, `matter-*`,
  `settings-matters*`, `chat-share`, `chat-shared-readonly`, `chats-shared`.

### 5.9 Tabular review matrix (F13)

**Status:** approved by the product owner, 2026-12-16.

A tabular review is a workspace matrix for comparing many documents across the
same typed extraction questions. It is not a general replacement for the data
views kit: the review list still uses §5.7, while the open review uses this
pattern because rows and columns are equally important. In the review list,
the Status column minimum width must fit `Re-run needed` without truncation.

**Workspace chrome**

- EB Garamond review title, a compact meta line (scope, document count,
  column count, owner), and wrapped icon actions for Share, Export XLSX, Chat,
  Cancel run, and Re-run stale/failed. At most one primary action is visible.
- A full-width run strip below the header states the lifecycle in words:
  ready, running, re-run needed, or complete. It carries exact counts for
  completed, error, stale, and manually edited cells, plus a quiet progress
  track and percentage while work is active. Counts and text never depend on
  color alone.

**Matrix grid**

- The matrix is one bordered workspace surface with vertical and horizontal
  scrolling inside that surface, not page-level horizontal scrolling. The
  column-header row is sticky, and the first **sticky document column** stays
  visible while extraction columns scroll horizontally.
- The scroll region is keyboard focusable. Product implementations provide
  keyboard navigation across cells with a visible focus/selection ring,
  stable scroll position during live updates, and a focus-managed path into
  the cell drawer.
- Cells are dense but readable: short typed values clamp to two lines, with
  citation-count pills where citations exist. The document cell carries the
  file name and a small version/indexing line.
- Every cell state is shown by text and an icon, **not by color alone**:
  `pending` uses the clock/Pending treatment; `running` uses the spinner and
  Extracting text; `done` shows the extracted value and citation count;
  `error` uses the alert icon, explicit failure text, and the reserved flag
  surface; `stale` uses the refresh icon and explicit re-run-needed text; a
  **manually edited** done cell uses the edit icon and a small Manual label.
  Red remains reserved and semantic; manual selection/editing itself is not
  an error.
- Mobile does not convert the matrix into stacked record cards, because that
  would destroy row/column comparison. Header and actions wrap, and the matrix
  keeps horizontal scrolling with the document column pinned.

**Cell detail drawer**

- On desktop the drawer docks at the right of the matrix; on mobile it fills
  the matrix viewport as a full-surface panel over the grid. It shows document,
  column, typed value, status badges, reviewer note, concise extraction
  reasoning, verification state, citations, and actions to open at a citation,
  edit manually, or retry the cell.
- A citation row carries its number pill, document/page/paragraph locator,
  the quoted passage in the document font, and a verification line. OCR or
  verification doubt is explicit text plus an icon; it is never conveyed by
  color alone.

**Review chat**

- The table-scoped chat is a right-side panel on desktop and fills the matrix
  viewport as a full-surface mobile panel on mobile. Its header names the
  bounded context. Answers use ordinary chat structure plus matching-cell
  reference chips and citation pills; answer actions remain available. The
  composer states that it uses this table plus cited documents.

**Cost, re-run, sharing, and export**

- The pre-run estimate dialog appears before enqueueing work. It names rows ×
  columns, the estimated model-call count, the cost range, quota admission,
  row-splitting behavior, cancellation, and manual-edit protection.
- A stale/failed re-run confirmation names the exact cells to execute, says
  done cells are not repeated, and makes preservation of manually edited cells
  an explicit checked choice.
- Sharing is **within-organization sharing** only. Viewer and editor roles use
  the established people rows; the copy states that cross-organization sharing
  is unavailable.
- XLSX export is asynchronous. Its completion card names the workbook, size,
  short expiry, audit treatment, Download, and Dismiss. The card stays inside
  the workspace on desktop and stretches within safe margins on mobile.

**Visual target for adjudication:** prototype revision 31 states
`tabular-reviews-list`, `tabular-review-cost-estimate`,
`tabular-review-grid-running`, `tabular-review-cell-drawer`,
`tabular-review-manual-edit-confirm`, `tabular-review-chat-panel`,
`tabular-review-share-dialog`, and `tabular-review-export-ready`.

## 6. Accessibility (required, not advisory)

- WCAG 2.2 AA is the bar: text contrast ≥ 4.5:1, non-text UI ≥ 3:1.
- Every interactive element is keyboard reachable with a visible focus ring.
- Target size meets WCAG 2.2 SC 2.5.8 (≥ 24×24px or the spacing exception);
  shadcn default control sizes satisfy it.
- No information is conveyed by color alone.
- Automated checks (axe via Playwright) run in CI on key pages in both themes.

## 7. Change history

| Version | Change |
|---|---|
| 3.8 | **Added (lead, F foundation brief, 2026-12-19; headless, owner review at the F golden-path gate):** the canonical share dialog and the one scope badge as shared primitives (§5.8): grammar, capability labels, owner and restricted rows, immediate mutation feedback, member search, keyboard and focus; the states-kit table (loading, empty, no results, error, no access × page/list, inline, route) and the central confirmation rule (§5.1); the status presentation map (§2); the record-title row of the type scale (§3, matching §5.7's record header). **Clarified (no behavior change):** mobile means strictly below 768px (§1); cards, error rows, the inset content card, dialogs, and the floating action bar are 12px whatever the derived radius scale (§5). |
| 3.7 | **Added (product owner, F13 STOP (b) approval, 2026-12-16):** the tabular review matrix pattern (§5.9): a sticky-document, two-axis extraction grid with explicit non-color cell states, cell citation drawer, table-scoped chat, pre-run cost estimate, manual-edit/stale re-run confirmation, within-organization sharing, asynchronous XLSX export state, and mobile behavior. Visual target for adjudication: prototype revision 31 `tabular-*` states. Frontmatter version brought into sync with the document table. |
| 3.6 | **Added (product owner, F6 prototype review, 2026-11-25):** the Matters sidebar group with sub-items (§4), the Settings → Matters section (§5.2), and Matters patterns (§5.8): Matters page, matter page with avatar stack and Instructions card, owner-only row menus, read-only chat bar, members and share dialogs with restricted members, and the organization Restrict access dialog. Visual target: prototype revision 18. Header version and date brought up to date (they still showed 3.1) |
| 3.5 | **Added (product owner, F5 decision 8, 2026-11-24):** two question kinds in the docked question panel: select all that apply (checkbox rows) and text only (one text field), with Next/Send in the footer; prototype revision 17 states `chat-question-select` and `chat-question-text` (§5.3). |
| 3.4 | **Added (product owner, F5 prototype review, 2026-11-24):** tool activity rows that follow the answer text, the Waiting for you marker, question and approval panels docked above the composer (single and several questions), and decision records in the thread (§5.3). Visual target: `docs/design/f4.1-prototype/` revision 17 |
| 3.3 | **Added (product owner, F4.3 brief, 2026-11-21):** the data views kit (§5.7). A list page has tabs, a data table card, a toolbar with facet filters, sortable headers, typed cells, a row menu, selection with a floating action bar, a paged footer, states, and mobile rows. A record page has a header with icon actions, a two-column body with stat tiles and related tables, and a Details aside. Every action button carries an icon. The kit is built once as shared components for every list and record in Lexon. Status badge variants (§5.5). **Changed:** the Platform sidebar group holds Accounts and Organizations. Visual target: `docs/design/f4.1-prototype/` revision 16 and its `kit` page |
| 3.2 | **Added (product owner, F4.2 spec review, 2026-11-19):** load failures are never empty states, and save failures keep the draft (§5.1); Recent load failure, copy failure, and the composer reason line (§5.5), from prototype revision 15. **Changed:** scroll-to-latest sits 12px above the composer box instead of a fixed offset, so it never covers the composer; sessions show no location (as built in F4.1); the §5.1 pattern examples point to the F4.1 prototype. **Removed:** references to the retired F2.1 prototype and the v1.0 brand package |
| 3.1 | **Changed (product owner, F4.1 visual review round 4, 2026-11-18):** the approved prototype now owns sizes, spacing, and type scale, and screens are built 1:1 with it; shadcn/ui and assistant-ui keep structure, behavior, and accessibility (rationale, §3, §5). This reverses the sizing rule of 1.3. **Added:** type scale (§3); page patterns with measured values (§5.5); prototype fidelity gate with comparison sheets (§5.6); chat title in the header, icon-only answer actions, status lines, error row, edit box (§5.3); Platform group in the sidebar. **Removed:** the "Tools" group label. Visual target: `docs/design/f4.1-prototype/` revision 14 |
| 3.0.2 | **Changed (product owner, F4.1 visual review, 2026-11-17):** invalid field labels stay ink; only the border and the error text are red (§5.1), as in the approved F4.1 prototype, for every form |
| 3.0.1 | **Added (product owner, F4.1 spec review, 2026-11-15):** `destructive-fill` token (`--lexon-destructive-fill`, Merah Segel Deep in both themes) for the confirm button of destructive dialogs, since the dark `destructive` token is the lighter error-text red |
| 3.0 | **Replaced (product owner, brand kit v4.1 and F4.1 prototype approval, 2026-11-13):** Royal Seal palette by brand v4.1 (White, Ink, Surface, Muted, Line Soft, Merah Segel, Merah Segel Deep, Night, Tint) with a derived dark theme and measured contrast; Georgia by EB Garamond for headlines; TeX Gyre Bonum added for legal quotations; brand source `docs/brand/lexon-2026-v4.1/`. **Added:** red-is-reserved and destructive-action rules (§2); inset shell, Tools/Recent groups, Personal monogram, job title (§4, §5); auth Night cover (§5); chat layout (§5.3); thinking indicator (§5.4). **Changed:** visual target is `docs/design/f4.1-prototype/` |
| 2.2 | **Added (product owner, F4 prototype approval):** chat visual target and workspace navigation (New chat, Chats, Recent) in §5 |
| 2.1 | **Added (product owner, prototype approval):** UI patterns (§5.1: fields and errors, password visibility toggle, pending buttons, form alerts, toasts, empty and loading states, destructive confirmation); one Settings dialog (§5.2, shadcn `sidebar-13`) for personal and organization settings; visual-target rule. **Changed:** logo placement (§4): tile mark in the organization switcher instead of a sidebar wordmark; sign-in pages use the compact wordmark at 128px; brand package v1.1 (more space around the L in marks and icons) |
| 2.0 | **Replaced (product owner, brand package v1.0):** the measured gray palette by the Lexon "Royal Seal" brand (Parchment, Vellum, Mist, Ink, Muted, Seal, Seal Deep, Sage, Midnight, Slate) with a full light/dark mapping onto shadcn variables and measured contrast; status colors re-measured on the new surfaces. **Added:** brand package v1.0 (removed from the repository in F4.2); logo usage in the interface (§4); Inter (self-hosted) for the interface and Georgia for headlines (§3). **Changed:** radius token 5px → 10px (shadcn default, matches the brand scale) |
| 1.3 | **Changed (product owner, after F2 visual review):** component structure, sizes, spacing, and type scale come from shadcn/ui `base-nova` blocks/components and assistant-ui examples as published; this document keeps color tokens, fonts, the radius token, themes, and accessibility. Removed: the 8px-grid and 400ms motion rules, 40px/44px control sizes (target size is WCAG 2.2 AA 2.5.8), Lexon type scale for UI, the single-shadow rule, and the rectangular-only radius rule |
| 1.2 | Clarified (F2 design review): the 5px radius applies to rectangular elements; radio indicators, switch thumbs, initials avatars, and status dots stay circular (§4) |
| 1.1 | Dark theme added by product-owner decision (F2): `colors-dark` token set with measured contrast (§2.1); Light / Dark / System selection with System as default (§1). Light values unchanged |
| 1.0 | Adopted from the measured design file with corrections: text and primary moved to near-black; `#8e8ea0` restricted to non-text accent; inverted "text-muted" fixed; added surface, border, focus, status tokens, mono font, spacing scale, reduced motion, and AA as a requirement; components mapped to shadcn/ui `base-nova` and assistant-ui |
