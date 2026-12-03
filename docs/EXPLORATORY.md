# Exploratory testing and usability sessions

Scripted tests ([UAT.md](UAT.md), the automated suites in [TESTING.md](TESTING.md)) check what we
expect. These sessions are for finding what we didn't expect.

## 1. How to run a charter

- **Timebox:** 45–60 minutes per charter, one person, on staging (or local with
  `npm run db:reset`).
- **Before:** note the build (`/api/health` version or commit), the browser and the persona.
- **During:** keep a running log: what you tried, what you saw, and questions. Screenshot or record
  anything odd. Open DevTools (Console and Network) and watch for errors, 4xx/5xx responses, CSP
  violations and request storms.
- **After:** file bugs (severity S1–S4, as defined in TESTING.md §5) and add a 5-line debrief to
  the release issue: what was covered, what was not, the bugs found, any risks, and ideas for
  automated tests.
- **Heuristics to rotate through:** CRUD on every object · interruptions (reload, back button,
  close tab mid-save) · boundaries (0, 1, many, max length, emoji, RTL text) · two people at once ·
  permissions changing under you · time (midnight, DST, other zones) · slow/offline network ·
  phone size and touch · keyboard only · dark mode.

## 2. Charters

| # | Charter | Persona / setup | Look especially for |
|---|---|---|---|
| C1 | Explore **task editing at speed** with quick add, keyboard shortcuts and bulk edit, to find lost or duplicated edits. | Member, list with 200 tasks | Optimistic updates that snap back, Undo restoring the wrong value, focus lost after an edit |
| C2 | Explore **two people editing the same list and task** to find conflicts and stale screens. | Two browsers (Owner + Member) | A version conflict silently overwriting, presence ghosts, the task panel not refreshing, notifications sent twice |
| C3 | Explore **permission changes while someone is working**: make a list private, downgrade a role, remove a member mid-edit. | Owner + Member + Guest | Data still visible after losing access (sidebar, search, Home, open panel, Realtime), unclear errors |
| C4 | Explore **dates and time zones**: all-day vs timed, DST weekends, profile zone ≠ browser zone, recurrence. | Member in a profile zone 10+ hours from the browser | Off-by-one days in Calendar, Gantt, Home "Next 7 days", digest and reminders |
| C5 | Explore **drag and drop** in every view (List, Board, Calendar, Gantt, Workload, sidebar). | Member, mouse and trackpad, then touch | Drops landing in the wrong place, auto-scroll, dropping on a list you can't edit, drag during a live update |
| C6 | Explore **custom fields and formulas** at the edges: every type, empty values, huge numbers, emoji labels, deleting a field in use. | Admin | Broken formulas, sorting/grouping on empty values, CSV export of each type |
| C7 | Explore **bad networks**: Slow 3G, offline toggling, a laptop sleeping mid-edit, a 500 from `/api`. | Member, DevTools throttling | Edits lost without a message, spinners that never end, retry storms, an offline banner that sticks |
| C8 | Explore **the public surfaces** (share links `/s/`, forms `/f/`, marketing pages) as an attacker would. | Signed-out visitor | Leaked emails/ids, HTML/script injection in titles/answers, enumeration of tokens, spam submissions |
| C9 | Explore **notifications and the inbox** with a busy workspace. | Member following 50 tasks | Wrong unread counts, items in the wrong tab, snooze edge cases, a noisy digest |
| C10 | Explore **automations** with chains and conflicts (two automations on one trigger, moves between lists). | Owner | Loops, actions running in a surprising order, confusing run history, "Deleted user" authorship |
| C11 | Explore **docs** with long pages, pasting from Google Docs/Word, images, nested pages, two editors. | Two members | Lost text, a "Saving…" that never completes, paste junk, slow typing on long pages |
| C12 | Explore **import/export** with messy CSVs (Excel, semicolons, BOM, 10k rows, bad dates). | Admin | Silent data loss, wrong day for dates, partial imports without a report |
| C13 | Explore **the phone experience** on a real small iPhone and an Android device. | Member | Content hidden under the keyboard, horizontal overflow, tiny tap targets, gestures fighting scroll |
| C14 | Explore **accessibility with a screen reader** on screens the axe scan doesn't cover (timesheet, docs, forms, automations, billing). | Member, VoiceOver/NVDA | Unlabelled controls, focus lost after dialogs, live updates not announced |
| C15 | Explore **account lifecycle**: sign up, password reset, delete account, transfer ownership, delete workspace, rejoin with the same email. | Fresh emails | Dead ends, orphaned data, emails that leak details, sessions that survive deletion |

## 3. Usability test script (5 users, moderated, 45 minutes each)

**Goal.** Find where new users get stuck setting up and running a small project. Five people find
most of the big problems. Fix those, then test again rather than testing more people now.

**Recruit.** 5 people who manage team work today in ClickUp, monday.com, Asana, Trello or
spreadsheets. Mix of roles: 2 team leads, 2 individual contributors, 1 agency/freelancer who works
with clients. At least one uses a screen reader or keyboard only, and one does the session on a phone.

**Setup.** Staging, a fresh account per participant, screen + audio recording with consent, a
note-taker. The moderator does not help unless the participant is stuck for 3 minutes; then note it
as a failure and give the smallest hint.

### Intro (5 min), read aloud
> "Thanks for helping. We're testing Orbit, not you — there are no wrong answers. Please think aloud:
> say what you're looking for, what you expect, and what surprises you. I may not answer questions
> right away because I want to see how the product works on its own. You can stop at any time.
> Is it OK to record the screen and audio?"

Warm-up questions: how does your team track work today? What annoys you most about it?

### Tasks (30 min)
Give each task on a card. Record: success (yes / with hint / no), time, errors, and quotes.

| # | Task card | Success looks like |
|---|---|---|
| T1 | "Sign up and create a workspace for your team." | Reaches Home with a workspace in under 3 minutes |
| T2 | "Set up a project for a product launch with five tasks. Give two of them due dates next week." | A list with 5 tasks, 2 with due dates (quick add or the row) |
| T3 | "Invite a colleague (use this address) so they can work on the launch." | An invite sent with the right role, and the seat message understood |
| T4 | "Your colleague finished one task and started another. Show that." | Status changed on 2 tasks (any view) |
| T5 | "See the launch tasks on a board, then on a calendar." | Switches views without help |
| T6 | "Find the task where someone mentioned the venue." (pre-seeded comment) | Uses search/Cmd+K and finds it through the comment |
| T7 | "Your client wants to see progress without signing up. Give them a way." | Creates a public share link |
| T8 | "You changed 5 tasks by mistake. Put them back." (moderator bulk-edits first) | Finds Undo or reverts the changes |
| T9 | "Log 1 hour 30 minutes you spent yesterday on a task." | A manual time entry on the right day |
| T10 | "Make Orbit tell you less: you only want to hear when you're assigned or mentioned." | Uses Settings › Notifications or mutes |

### Debrief (10 min)
1. On a scale of 1–7, how easy was Orbit to use? Why?
2. What was the most confusing moment?
3. What would stop you switching your team to Orbit?
4. What did you expect to find that wasn't there?
5. System Usability Scale (10 standard questions) on paper.

### After the sessions
- Within 24 hours, the moderator and note-taker list every problem with how many of the 5 hit it
  and its severity: **critical** (task failed), **serious** (needed a hint or took >2× expected
  time), **minor** (hesitation or a comment).
- Report: task success rates, median times, SUS score (target ≥ 75), top 5 problems with clips,
  and recommended fixes. File each as a GitHub issue labelled `usability`.
- Re-test the fixed flows with 3 new people in the next round.
