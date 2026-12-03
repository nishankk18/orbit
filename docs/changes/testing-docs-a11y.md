# Testing docs and accessibility

## Review (December)

### Found
`e2e/a11y.spec.ts` failed in CI in four tests: "home, inbox and settings" and "views and the task
panel", in both light and dark mode. axe-core 4.14 reported two serious rules:

- **color-contrast**
  - Light `--warn` (#e08700) was 2.75:1 on white. It is used as text in Settings, "Due today" and
    several chips.
  - Status chips mixed 70–72% of the status colour with `--ink`. For example, "To do" #727d8d on
    #eceef2 was 3.59:1, and "Done" was 3.1:1.
  - Light `--ok` (#2f9e66) was 3.39:1 on white. axe did not flag it on the scanned screens, but it
    failed the same check.
- **label-content-name-mismatch** (WCAG 2.5.3, label in name): these controls had an `aria-label`
  that did not contain their visible text:
  - the sidebar Account button ("Account" vs the person's name);
  - the Home "Next 7 days" buttons ("Thursday, Dec 3…" vs "Thu3", and the two spans had no space
    between them);
  - list breadcrumbs (the space icon's letter);
  - field cells: people cells showed initials, and date cells showed "Tomorrow" while their name
    used the ISO date;
  - the task panel's "Set up repeat" button ("Doesn’t repeat" visible).

### Fixed (in the app, not the test; no rule was excluded)
- `src/index.css`: light `--warn` #9a5b00 and `--ok` #1f7a4c. Both now keep ≥4.5:1 on white, their
  `-soft` background and `muted`. Dark tokens were already fine.
- Status and tag chip text mixes the colour at 45% with `--ink`, which keeps ≥4.5:1 for every
  palette colour on its 16–18% tint in both themes. Files: `fields/pickers.tsx` (StatusPill,
  TagChip), `views/common.tsx`, `views/board/BoardColumn.tsx`, `views/gantt/TaskPane.tsx`,
  `command/QuickAdd.tsx`.
- `src/ui/Avatar.tsx`: an avatar is now `role="img"` named by the person. The initials are drawn
  with CSS `content: attr(data-initials)`, so they are no longer DOM text that "labels" the control
  around them. `getByLabel(name)` still finds avatars.
- `shell/Sidebar.tsx`: the account button is "Account: <name>".
- `home/SummaryCard.tsx`: strip buttons are named "Thu 3: 1 task due", and there is a real space
  between the weekday and date spans. `e2e/home-inbox.spec.ts` matches `/^\w{3} \d+$/` to follow.
- `views/NodePage.tsx` and `docs/DocPage.tsx`: breadcrumbs drop `aria-label`, hide the icon from
  AT, and keep the name text as `max-sm:sr-only`, so phones still get a name.
- `fields/FieldCell.tsx`: date cells are named by the date as shown ("Due date: Tomorrow"), so speech
  input matches the screen. Other cells keep `Field: value`.
- `task/Properties.tsx`: "Doesn’t repeat. Set up repeat".

### Written
- `docs/TESTING.md`: the strategy for every test type (tool, location, how to run, honest
  status), house rules, release entry/exit criteria, release checklist, and known gaps.
- `docs/UAT.md`: 22 journeys with numbered step / expected result tables, plus a sign-off sheet.
- `docs/EXPLORATORY.md`: 15 charters, how to run them, and a 5-user moderated usability script.
- README Testing section links to all three.

### Test results
- `e2e/a11y.spec.ts --project=desktop`: **6 passed** (0 serious/critical, and no minor/moderate
  printed either).
- Regression specs touching the changed names: shell, smoke, task, home-inbox (62 passed, 1 failed
  before the strip regex fix, then fixed), then home-inbox, home-inbox-mobile, table, board, docs:
  **67 passed, 1 failed**. The failure is "Inbox › a snooze that ends with the sidebar open…" (the
  badge count against the database). It is unrelated: the inbox model and notifications migration
  are being changed by another engineer, and the same test passed in the first run.
- `npx vitest run src/features/command src/features/fields src/features/home src/ui`: **107 passed**.
- `npm run typecheck`, `npm run lint`: clean.

### Known limits
- The axe scan doesn't cover the second-wave screens (timesheet, docs, forms, share page,
  automations, billing, marketing) or the phone layout. This is listed as a gap in TESTING.md §3.9.
- Dark `--accent` (#6666e3) is 4.1:1 on canvas. It passes for the large "This week" stat, but
  `text-accent` on small dark text would fail. Use `text-accent-ink` for text.
