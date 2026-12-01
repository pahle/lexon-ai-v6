# F6 task 12 round 5 (#111 e40a298f, run 46459707824 shard 2): visual defects

Owner eye review 2026-12-01 found layout defects my first pass missed (I had
looked at 3 sheets and called the rest font noise). Full-resolution pass of
all 64 sheets afterwards. Lesson: review EVERY sheet at full resolution,
prototype vs capture, element by element, before anything reaches the owner.

Owner-found (O) and reviewer-found (R):

1. O: inline button heights. Share (chat-share) and Editor select + Add
   (matter-members) are 30-32 px next to a 36 px input. Prototype sets
   height:36px on controls in an input row (shareDialog, membersDialog).
   Pre-F6 toolbars already use h-9 (data-toolbar, facet-filter): F6-only.
2. O: matter pages composer is a centered max-width column; r18 = full
   content width (owner, viewer n/a, personal, instructions-edit, members,
   delete; desktop). Mobile OK.
3. O: Show more = red text, no underline; r18 = foreground, underlined
   (matter-owner/viewer/personal/delete mobile).
4. O: matters-empty desktop has no table header; r18 keeps the header row
   (Name, Practice area, Owner, Your role, Chats, Last activity) above the
   empty state.
5. O: matters-list Last activity header not sortable-looking (no arrow,
   not emphasized); r18 "Last activity ↓" sortable like matter Chats table.
6. O: settings-matters-restrict mobile: dialog overflows the viewport to
   the right (input, Lift, Done cut off).
7. O: matter-new Create matter has no + icon.
8. O (question): read-only chats show only + in the top bar, r18 shows + and
   ⋯. DS §5.8: only Copy remains for readers; every chat action (Rename,
   Share, Delete) is owner-only, so an empty ⋯ is correctly hidden. The
   prototype top bar is generic. Decision: prototype bug; fix in prototype.
9. R: matter-new labels/hints differ: r18 "Name", "Client/matter number
   (Optional)", "Practice area (Optional)" with placeholder "e.g.
   Litigation"; capture "Matter name", "Matter number", "Practice area",
   no Optional hints, no placeholder.
10. R: matters-empty CTA icon is folder-plus; r18 uses + (like the header
    New matter). Empty-state icon glyph differs from r18 briefcase.
11. R: matter page header: avatar stack + Members + gear + ⋯ (and the
    Viewer label) sit on the title line; r18 aligns them with the
    number/practice-area line (desktop).
12. R: matter-instructions-edit: helper "Lexon follows these in every chat
    in this matter." and the 197 / 8,000 counter are 16 px and wrap (counter
    breaks to two lines); r18 12 px muted on one line. Textarea shows a
    resize handle and grows; r18 fixed height. Textarea not focused on
    entering edit; r18 shows it focused.
13. R: matter-chat desktop: sidebar Recent highlights "Due diligence
    checklist" instead of the open chat "Syarat sah perjanjian (Pasal
    1320)", and the matter "PT Sinar Abadi" is not highlighted in the
    Matters group. Wrong active state (product or fixture).
14. R: settings-matters desktop: names and practice area truncate with an
    ellipsis ("PT Sinar Abadi — wan...", "Intellectual pr..."); r18 wraps
    to two lines. Table overflows horizontally (a clipped extra column at
    the right edge).
15. R: read-only mobile (matter-chat-readonly, chat-shared-readonly): the
    answer Copy icon renders as a tiny mark; desktop is fine. User-message
    Copy is hidden for readers; DS says Copy remains.
16. R: dialogs have a top-right X (chat-share, matter-members,
    settings-matters-restrict, matter-new?). r18 has none, and pre-F6 dialogs
    set showCloseButton={false} (chat-rename, platform invite/provision).
17. R: Add / Share disabled (50% opacity) while the input is empty; r18
    enabled. Pre-F6 convention: disable only while pending, validate on
    submit (chat-rename, invitations).
18. R: chats-shared mobile: date is vertically centered; r18 top-aligned
    with the title.
19. R: matter-members: Editor select wider than r18.
20. Autofocus ring: r18 itself shows the focus ring in matter-new and
    instructions-edit (.inp.focus) but not in share/members/restrict.
    Keep the ring (WCAG 2.4.7, focus moves into the dialog); fix the
    prototype to show it consistently.

## Round 6 review (2026-12-01, #111 1d67d46c; captures run 46491801581 @ e7f521f4, product code unchanged since)

Fixed and verified on full-res sheets: composer full width, header row alignment,
36 px input-row controls, no dialog X, Add/Share enabled, matters-empty header +
sort + CTA icon, Last activity sort, matter-new labels/placeholder/+ icon,
instructions helper size, restrict dialog fits mobile, matter-chat active
states, chats-shared dates, Show more, user-message Copy for readers.

Still wrong:
1. Mobile read-only (matter-chat-readonly-m, chat-shared-readonly-m): the answer
   Copy icon is gone entirely (report says PASS). Desktop OK.
2. settings-matters desktop: table still overflows; a clipped column at the right edge.
3. settings-matters-restrict mobile: "Restricted by Dewi Lestari · 25 …" truncated; r18 wraps.
4. matter-new: "Optional" sits next to the label; r18 right-aligns it.
5. matter-members mobile: add-row role select wider than r18.
6. matter-instructions-edit: textarea grows to the full text; r18 fixed height.
7. matters-list: Practice area text muted; r18 foreground.
8. Matter icon glyph (list rows, empty state) differs from r18 briefcase.
9. settings-matters mobile: Restrict access menu is open in the capture; r18 state has it closed.
10. Chats page tabs moved above search (chats-empty, chats-history): changes
    owner-approved task-10 goldens; matches r18 chats-shared but undisclosed and
    labelled "text noise" (bbox spans to x=1203, not <=30 px).
11. Sidebar packet incomplete: 80 diffed ids vs 184 sidebar ids in #104; 142
    approved sidebar ids missing (Playwright stops at the first failed
    screenshot per test, so later ids were never captured).
12. chat-thread:363 organic race still occurs (run 46497047539); ledgered as flake: not accepted.
13. f6-projects d945ab5b red on chat-feedback (run 46503531285), unreported.
    Root cause (verified in log): the audit JSON contains UUID
    dbad1d48-da3c-4c5c-846a-67fb099d02a4 and the assertion /good|bad|.../ matches
    "bad" inside it. Test bug.
14. #111 ran 4 Linux CI rounds after round 6 was approved "once" (e7f521f4,
    38e38164, 2b61393c, 1d67d46c; later three changed only tests/index/docs).
