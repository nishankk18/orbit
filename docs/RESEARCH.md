# User research (November 2026)

What people ask for in ClickUp, Monday.com and similar tools, collected from public reviews (G2, Capterra, Trustpilot), feedback boards, Reddit and industry write-ups, and what Orbit does about it.

## Gap analysis and plan

ORBIT GAP ANALYSIS: the 15 features to build next, ranked
Sources: docs/FEATURES.md, docs/ROADMAP.md, a scan of src/, worker/ and supabase/migrations/. I changed no files.

What is already strong, so the plan does not redo it: speed (optimistic UI, 10k-row virtualisation, Cmd+K, quick add), My Work and Inbox, Trash and Undo, recurrence, views, guests with row-level security, CSV in and out.
What is missing in the code today:
- No tables for time_entries, share_links, automations, templates, forms, notification preferences or billing.
- The Worker has only /api/health and /api/invites/email.
- search_workspace() covers only task title and description (tsvector) and node names, not comments or checklist items.
- There is no AI.

---

1. Time tracking (timer, manual entries, billable flag) | Effort: M | Exists: No (schema designed in ROADMAP Phase 2)
Why: Very common. About 562 G2 reviews say Asana lacks it, Wrike's Team plan has no timer, and agencies want it built in rather than as a paid add-on. Workload already exists, so time data makes it much more useful.
MVP:
- Migration for time_entries(task_id, user_id, started_at, ended_at, minutes, billable, note), with RLS that mirrors tasks and a partial unique index allowing one running timer per user.
- In the task panel: a Start/Stop button and an "add 1h 30m" manual entry. Show tracked time against the estimate.
- A running-timer pill in the shell.
- A "Time tracked" column in List and Table, with sum totals.
- CSV export of entries.
- A rates/invoicing screen is not needed yet.

2. Client portal: read-only share link, plus free guests stated plainly | Effort: M | Exists: Partly (guests and per-node sharing exist; share_links is planned in Phase 3)
Why: Very common, and a differentiator. Agencies refuse to pay for client seats. Asana, monday and ClickUp lock guests behind paid tiers. Fair pricing and client access are both top asks.
MVP:
- share_links(node_id, token_hash, perm 'view', expires_at, show_comments bool).
- A Worker GET /api/share/:token that uses the service role and returns the node's tasks with internal-only fields removed: no time entries, no internal comments.
- A public /s/:token route that renders the existing List or Board view read-only with Orbit branding.
- A "Create public link" toggle and revoke option in ShareDialog.
- Free guests are mainly a pricing decision; no code needed beyond that.

3. Notification controls that cut noise | Effort: M | Exists: Partly (Inbox has read/unread, snooze and clear; there are no preferences)
Why: Very common in all three research sets. 51% of 712 notification-related Asana reviews are negative, and @mentions get lost in the noise.
MVP:
- notification_prefs(user_id, workspace_id, muted_node_ids[], types jsonb). The notifications insert trigger checks it.
- "Mute notifications" in the node menu and task menu.
- Inbox tabs: "Mentions & assigned" (the default) and "All".
- A settings panel with per-type toggles. Defaults: mentions, assignments and replies on; field changes on watched tasks off.
- Quick actions on Inbox rows: mark done, reply, react. Inbox actions.ts already exists to build on.

4. Daily email digest | Effort: S-M | Exists: No (the Worker can already send email through the invite path)
Why: Smart defaults, and "mute everything" is a known failure pattern. A digest replaces the flood of emails.
MVP:
- A Worker Cron Trigger (one run per hour, choosing users whose local morning it is).
- Per user, the email covers unread mentions, tasks due today, overdue tasks and tasks newly assigned.
- Reuse the inviteEmail.ts HTML shell.
- An on/off toggle in notification_prefs, on by default, with a one-click unsubscribe link.

5. Orbit AI summarize (task thread and list status report), included in every plan | Effort: M | Exists: No (Phase 4)
Why: Summarizing is the AI feature users rate most useful. Per-seat AI add-ons are a top pricing complaint (ClickUp's AI takes the price from $12 to $21 per seat). Capterra finds AI is the number one purchase trigger for 55% of buyers.
MVP:
- A Worker POST /api/ai/summarize { task_id | node_id }. It checks access by querying through the user's JWT, sends the task, comments and activity (or the list's tasks and the last 7 days of events) to OpenRouter, and streams back the text.
- A "Summarize" button in the task panel above the comments.
- A "Status report" button in the list toolbar. Its output opens in a dialog with a copy button.
- Cap usage per workspace per day in KV. Do not sell credits.

6. AI breakdown: goal to tasks, task to subtasks | Effort: S-M (after #5) | Exists: No (Phase 4)
Why: Common. Reviewers call task generation a top time-saver, and 34% of PMs expect AI to help most with planning. It also gets people past a blank list.
MVP:
- A Worker POST /api/ai/breakdown that returns JSON items [{title, due_offset_days?, estimate?}].
- A preview dialog with checkboxes. Insert the chosen items through the existing bulk mutation path, so Undo works.
- Entry points: "Break into subtasks" in the task menu, and "Plan with AI" when a list is empty.

7. Search that finds everything | Effort: S | Exists: Partly (server search covers title and description; prefix and trigram matching; task numbers)
Why: Common. "Exact pasted title returns nothing", and users ask for comments, checklist items and subtasks to be searchable. Weak search was one of the two most common complaints in an analysis of 170 Linear and Jira reviews.
MVP:
- Migration: generated tsvector columns plus GIN indexes on comments.body_text and checklist_items.title.
- Extend search_workspace() with union branches that return kind 'comment' and 'checklist', each carrying its task_id.
- Rank an exact title match first (lower(title) = lower(q) gives +20).
- Cmd+K shows "in comment" or "in checklist" next to the parent task title.
- Make sure subtasks are not filtered out (check the parent_id handling).

8. Templates: save as template, create from template | Effort: M | Exists: Partly (only the hard-coded onboarding templates in src/features/auth/templates.ts)
Why: Common. People want to skip setting up from a blank page, and to reuse recurring project setups.
MVP:
- templates(workspace_id, kind 'list'|'folder'|'task', name, payload jsonb).
- "Save as template" in the node menu serialises statuses, groups, fields, views and tasks, with dates stored as offsets.
- "From template" in CreateNodeDialog rebuilds the item through an RPC.
- Seed the gallery with the existing onboarding templates.

9. Simple no-code automations, with no action caps | Effort: M-L | Exists: No (Phase 2 design: automations table, events, Queues)
Why: Very common (47% rank automation first). monday's action caps and Trello's limit of 250 runs a month are pricing complaints. Users find setup clunky, so offer a few presets.
MVP:
- automations(scope_node_id, trigger, conditions, actions). Run them in a Postgres AFTER UPDATE trigger on tasks for the day-one scope; Queues can come later.
- Triggers: status changes to X, task created, assignee added.
- Actions: set assignee, set status, move to list, add comment, set due date to +N days.
- UI: a "When ... then ..." sentence builder in list settings, plus 5 presets.
- Guard against loops by limiting recursion depth to 1.
- Due-date nudges: one Worker cron job notifies assignees 24 hours before the due date.

10. Project overview dashboard with no setup | Effort: M | Exists: Partly (the view engine has aggregate(); Home has SummaryCard)
Why: Common. "Dashboards without heavy structural setup", project health at a glance, and agencies want budget against actual time.
MVP:
- An "Overview" tab on every space, folder and list, built automatically with no configuration.
- Contents: a status-category bar; overdue and due-this-week counts with links; tasks per assignee (from Workload data); tasks completed over the last 4 weeks (from events); time tracked against estimates once #1 lands.
- Reuse aggregate() and SummaryCard.
- No widget editor yet.

11. Approvals (Approve / Request changes) usable by guests | Effort: S-M | Exists: No (listed under "Extras" in the roadmap)
Why: Common. Proofing and approvals sit behind higher tiers in ClickUp and Asana, and clients want to approve in a portal.
MVP:
- An "approval" relation: a task gets approver user_ids.
- Approve and Request-changes buttons in the task panel record an event and a comment, and move the task to configurable statuses.
- Allow guests with comment permission to approve (an RLS-checked RPC).
- Add the requests to the approver's Inbox.

12. Intake form to task | Effort: M | Exists: No (forms table designed)
Why: Common. Request forms that create routed tasks, and they serve client intake as well.
MVP:
- forms(node_id, target_list_id, fields jsonb, public_token, default_assignee).
- The builder picks existing fields, with a required flag.
- A public /f/:token page posts to a Worker endpoint. The Worker validates against the schema, rate-limits per IP and uses Turnstile, then creates the task through the service role and notifies the default assignee.

13. Fair pricing page, billing and seat transparency | Effort: M | Exists: No (Phase 3, Polar)
Why: Very common. Seat minimums and buckets, surprise charges after invites, and AI add-ons are the complaints that come up most. This differentiator is mostly positioning, and the code is small.
MVP:
- A pricing route: exact per-seat billing with no minimums, unlimited free guests and clients, AI and automations included, and a generous free tier that never locks existing data.
- The invite dialog shows "Adding Sam adds 1 paid seat: +$X/month" before sending, and guest invites say "free".
- Settings > Billing lists seats, the next invoice and a downgrade button.
- Polar checkout and webhook in the Worker.

14. Trello and Asana importers that keep everything, plus a full workspace export | Effort: M | Exists: Partly (CSV import with mapping; CSV export)
Why: Common. Imports lose comments and attachments. "Easy switching" is an Orbit pillar, and full export answers the lock-in worry.
MVP:
- A Trello board JSON importer (the JSON export includes comments, checklists, labels and members, which the CSV lacks): lists become groups or statuses, cards become tasks, checklists, comments and labels become tags, and people are matched by email. Runs through ImportSection.
- "Export workspace (JSON)" in settings: one RPC or Worker call that dumps nodes, tasks, comments, fields and values.
- Asana can follow later through its API.

15. Guided onboarding: sample project and first-week checklist | Effort: S | Exists: Partly (onboarding templates exist; no sample data or checklist)
Why: Common. Gentle learning curve, adoption that fades after week two, a first project in minutes, and teammates who resist new tools.
MVP:
- Onboarding gets an option for a sample project with about 12 realistic tasks, dates relative to today, a few subtasks and comments, and a "delete sample" button.
- A dismissible "Get started" card on Home: create a task with quick add, invite a teammate, try Cmd+K, switch to Board, set up the digest. Completion comes from existing data, so no new tracking is needed.

Cheap extra: bulk-apply recurrence | Effort: S
ClickUp's request for this has about 2.7k votes. Add "Repeat" to BulkBar using the RecurrenceEditor that already exists. Skip-weekends is mostly covered by the existing weekdays rule.

---

FIVE THINGS NOT TO BUILD (now)
1. Whiteboards, mind maps and chat channels (Phase 5). These are the "all-in-one bloat" that makes ClickUp feel overbuilt and slow. Link out to Slack or Excalidraw instead.
2. More view types, field types or per-user customisation options. Orbit already has 6 views and 20 field types. Too many options fragment teams and steepen the learning curve, so invest in defaults and templates.
3. Paid AI credits or a per-seat AI tier, and autonomous "agent" features. Buyers resent AI add-ons, and agent features are immature and depend on data quality. Ship only summarize and breakdown (#5, #6), included in every plan.
4. Freelancer all-in-one extras: CRM pipeline, proposals, e-signature, invoicing and payments. These are niche, have a large compliance surface and dilute the PM focus. Billable time plus CSV export covers agencies for now.
5. Deeper hierarchy and enterprise extras before launch: more nesting levels, SSO/SCIM, Goals/OKRs, a Tauri desktop app. The hierarchy is already a top confusion point, so lean toward making folders optional and easy to hide. The PWA covers desktop.

Suggested order: #7 and #15 (quick wins) first, then #1, #3 and #4, then #2 and #11 (client story), then #5 and #6 (AI), then #13 and #8, then #9, #10, #12 and #14.

I did not run the app, did not check whether lists can already sit directly under a space without a folder, and did not open the RLS for comments when sizing #7. Effort estimates assume one engineer per day, and #9 and #13 may each take longer than a day.

## Raw findings

- **Fast app: instant task open/switch, quick list rendering even with hundreds of tasks and many custom fields** (very common). Capterra summary (capterra.com/p/158833/ClickUp/reviews): most reviewers report sluggishness, lag, freezing on large projects; G2 reviews: big lists with many custom fields get laggy; feedback.clickup.com posts 'Make it faster', 'ClickUp is still unbearable slow', 'ClickUp is so slow to load between tasks', 'Terrible performance, looking for alternatives'
- **Gentle learning curve and simple defaults; ship a clear opinionated setup instead of many options up front** (very common). G2 and Capterra cons repeatedly name a steep learning curve and say training material is needed; reviews describe cluttered UI and too many options (cloudwards.net, brainsensei.com, kdnuggets ClickUp reviews 2025)
- **Flat, understandable hierarchy (avoid Space>Folder>List>Task nesting; make intermediate levels optional)** (common). G2 reviewers confused by how Spaces/Folders/Lists interact; feedback board 'Make Lists Optional'; TrustRadius review says everything nests everywhere and colleagues refused to adopt; processdriven.co articles on hierarchy mistakes
- **Notifications that are reliable but not noisy: smart defaults, easy per-item/per-type control, @mentions surfaced above noise** (very common). G2 reviews report missed mentions despite settings on, and others a flood of irrelevant pings hiding @mentions; Capterra June 2025 reviewer found notification settings hard to adjust; feedback board 'So many little things that are counterintuitive (notification center...)'
- **Quick actions straight from the inbox and notifications (reply, react, mark done) without opening each task** (niche). feedback.clickup.com complaints about the notification center redesign removing quick reactions from the notifications tab
- **Stability over feature churn; fix bugs before shipping new features** (common). feedback board 'Fix existing bugs rather than add new features'; alternative roundups (proofhub.com, ones.com) say bugs are a major reason for switching, citing items vanishing and reappearing
- **No data loss: reliable saving, undo, and trash/restore for deleted tasks** (common). ones.com alternatives article cites a Reddit user who lost data when items vanished/reappeared; Trustpilot reviews report crashes
- **Search that works: exact title match, task IDs, subtasks, comments, checklist items** (common). feedback board: 'Please make Comments, Checklist Items, Subtasks, task IDs searchable', 'Subtasks Do Not Appear in List Search Results', 'Make search less complex', 'Improve Task Search Function' (no results even for an exact pasted title); G2 notes search latency
- **A useful 'My Work' / personal home that reliably shows everything assigned to me** (niche). feedback board '"My Work" lack of functionality': a user could not find a task through any search box
- **Stable UI that does not move things around with every redesign** (common). feedback board 'UI Improvements': users say finding tasks gets harder with each update and ask for removed features back; mobile board 'New UI is terribly designed' calls it convoluted and bloated
- **Lightweight, fast mobile app focused on capture and triage rather than the full desktop feature set** (common). mobile feedback board: 'Editing the body of a task is incredibly slow', 'better process for capturing quick notes'; Trustpilot late 2025 reports slow loading and crashes on mobile; cotera.co Linear vs ClickUp comparison
- **Real offline support (create and edit tasks and notes offline, then sync)** (niche). feedback.clickup.com/new-mobile-app/p/offline-functionality-on-mobile: offline mode only partly works and notes fail offline; ClickUp answered by queueing offline task creation only
- **Thorough keyboard shortcuts and command palette for power users** (niche). cotera.co Linear vs ClickUp: Linear's shortcuts cover more and feel faster because the app responds faster
- **Transparent, predictable billing: no surprise charges when inviting people, clear seat management, invoices on by default** (common). feedback board 'Unauthorized Billing' (charged after inviting a user, June 2025), 'Concerns About Billing, Seat Management, and Renewal Practices'; Trustpilot overcharge and invoice/refund complaints
- **Core features in base plans; AI not sold as a separate paid add-on** (common). G2 reviewer: admin controls, advanced permissions and custom fields locked behind higher tiers, and core AI should not cost extra; feedback board 'Better Billing Options and More Transparency around AI Add-Ons'; G2: AI credits and premium automations add up for large teams
- **AI that earns its place (thread and task summaries, notes) instead of a costly gimmick** (common). G2 reviewer: the AI add-on summarizes threads well but is not worth the cost compared with ChatGPT; Capterra reviewer likes the AI notetaker
- **Responsive human support (fast replies; chat or phone for business-critical issues)** (common). Trustpilot (ca/uk/au pages): billing disputes took weeks to get a reply, support is email-only and slow; proofhub.com cites poor support as a reason to leave
- **Flexible recurring tasks: bulk-apply recurrence, skip weekends, weekday-specific rules** (common). feedback board: 'Bulk Apply Recurring Settings to Multiple Tasks' (~2.7k votes), skip weekends (~612), weekday-specific recurrence (~147), 'Increase scheduling flexibility for recurring tasks'
- **Affordable guest/client collaboration: guests can comment and edit within scope without needing paid seats** (common). feedback board guest requests (~1.0k votes for guest access to agents); G2: guests are view-only unless they get a paid seat
- **Workload and capacity planning editable in context (no two windows), plus granular permissions on time and estimates** (niche). feedback board 'Workload 4.5': users need two windows (workload plus project) to manage dependencies; 'Granular Permissions for Time Tracking and Estimates' (~198 votes)
- **Multiple views of the same data (List, Board, Calendar, Gantt) savable at any level** (very common). 2025 reviews (cloudwards.net, smartsuite.com, brainsensei.com) praise customizable List/Board/Gantt/Calendar views at folder, space or workspace level
- **Built-in automations with easy no-code setup** (common). reviews praise 100+ prebuilt automations but call setup clunky and complicated (smartsuite.com, kdnuggets review)
- **Native time tracking with estimates and reports** (common). 2025 reviews (crm.org, cloudwards.net) single out built-in time tracking, estimates and reports, plus Toggl sync
- **All-in-one workspace: docs and chat next to tasks, so fewer separate tools** (common). G2 reviewers say ClickUp replaced Slack and Google Docs; ones.com/proofhub say people who leave pick Notion to replace both ClickUp and Docs
- **Shared team conventions (standard fields, statuses, shared views) so personal custom setups don't fragment the team** (niche). processdriven.co and consultevo.com guides warn that personal views and unclear priority meanings confuse teams; breeze.pm says people drift back to chat and side docs when there are too many options
- **Dashboards and reports that work without heavy structural setup** (niche). consultevo.com (a ClickUp consultancy) says dashboard problems usually come from workspace structure, which implies reporting depends on careful setup
- **Clear, fair pricing with no seat minimums or seat-bucket billing (for example, a 4-person team should pay for 4 seats)** (very common). usecarly.com, prospeo.io and agiled.app on monday.com say paid plans start at 3 seats and then bill in tiers (3/5/10/15...), so a 4-person team pays for 5 and a solo user pays for 3. They call this the most-cited monday complaint. Trustpilot is about 2.7-3.1 out of 5, with billing raised in most negative reviews. These are third-party summaries of r/mondaydotcom threads (https://www.usecarly.com/blog/tags/work-management/, https://prospeo.io/s/mondaycom-pricing-reviews-pros-and-cons, https://community.monday.com/t/single-seat-charge/103973)
- **Core features (time tracking, workload, guest access, automations) available on lower tiers instead of only on expensive plans** (very common). G2 aggregate for Asana: 'limited features without costly upgrade' (~498 reviews), and resource management needs higher tiers. Wrike's Team plan has no time tracking (geekflare, toggl agency roundups). monday puts guest approvals on the Business tier. activepieces' monday pricing article covers automation action caps (https://g2.com/products/asana/reviews, https://geekflare.com/agency-project-management-software, https://www.activepieces.com/blog/monday-com-pricing-2026-plans-costs-automation-limits)
- **A fast app: instant page loads, quick task creation and no lag on large lists** (very common). ClickUp's own feedback board has threads titled 'Terrible performance, looking for alternatives', 'Speed Issues' and 'Make it faster', and one says teams abandoned the tool. Capterra negative reviews of ClickUp mostly cite load times and lag. dev.to Jira-to-Linear writeups measured issue creation at 4.3s vs 18.7s and opening at 3.2s vs 8.7s. Speed is the most-praised thing about Linear (https://feedback.clickup.com/feature-requests/p/terrible-performance-looking-for-alternatives, https://dev.to/pickuma/linear-vs-jira-why-developer-teams-are-switching-in-2026-4c71)
- **Reliability and no data loss (autosave, undo, version history, uptime)** (common). eesel.ai summarizes Reddit users calling ClickUp 'sluggish' and prone to losing data. A dev.to postmortem describes a 2025 Jira outage that blocked dev work for 2 hours and led the team to switch to Linear. ProofHub says bugs are a major reason people switch away from ClickUp (https://www.eesel.ai/blog/clickup-alternatives, https://dev.to/johalputt/postmortem-jira-2025-downtime-blocked-all-dev-work-for-2-hours-we-switched-to-linear-2026-and-1kd2)
- **Sensible notification defaults and fine-grained control: a digest, mute per project, and alerts only on what matters** (very common). Asana on G2: unless you configure notifications on day one, the inbox and email get flooded. Capterra AI summary: 51% of 712 notification-related reviews are negative, saying alerts are frequent, hard to tune and cause important updates to be missed (https://g2.com/products/asana/reviews, https://www.capterra.com/p/184581/Asana-PM/)
- **Low learning curve and simple defaults, with power features hidden until needed (avoid feature bloat)** (very common). Asana G2: steep learning curve (~555 reviews) and an unintuitive UI (~360). ClickUp is described as 'overbuilt' (techraisal) and loses solo or small-team users to simpler tools. Jira is respected for power but resented for its weight (HN summary on ones.com). ONES and UC Today say feature overload is a main reason rollouts fail (https://www.techraisal.com/blog/clickup-flexible-platform-or-overbuilt-tool-a-practical-analysis_1754129439, https://ones.com/blog/linear-vs-jira-reddit-8-honest-takes-from-real-dev-teams/, https://www.uctoday.com/productivity-automation/why-most-project-management-tool-rollouts-fail-and-how-to-fix-adoption-in-2026/)
- **Fast, global search across tasks, comments and docs** (common). Asana G2 aggregate cites weak search (~351 reviews). ClickUp's analysis of 170 Linear and Jira reviews found weak search was one of the two most common complaints for both (https://clickup.com/blog/linear-vs-jira/, https://g2.com/products/asana/reviews)
- **Built-in time tracking (a timer plus manual entries) tied to tasks, with timesheets and reports** (very common). Asana G2: missing time tracking is cited in ~562 reviews. Wrike Capterra: no built-in timer, so users rely on third-party apps. Basecamp reviews also list no time tracking. Agency guides treat time tracking as essential (https://www.capterra.com/p/76113/Wrike/reviews/, https://g2.com/products/asana/reviews, https://toggl.com/blog/project-management-software-for-agencies)
- **Workload and capacity view showing who is overloaded, plus upcoming conflicts and time off** (common). Practitioner guides (toggl, scoro, birdview, G2 Learn) say you can't plan well without seeing who is overloaded, and that workload views must lead to decisions. Asana and others gate this behind higher tiers. Notion reviews list resource management as a gap (https://toggl.com/blog/resource-management-software, https://learn.g2.com/project-management-software-features, https://clickup.com/blog/notion-scaling-limitations/)
- **Native task dependencies and a timeline/Gantt view with automatic rescheduling** (common). Notion: no true Gantt, only finish-to-start dependencies, and nothing automatic (projectmanager.com, sonary). ClickUp ranks missing dependencies/Gantt as Notion's top scaling limit. Basecamp reviews flag no Gantt or dependencies for complex projects (https://www.projectmanager.com/?p=69981, https://sonary.com/b/notion-labs-inc/notion+project-management, https://automationatlas.io/answers/basecamp-review-2026/)
- **A client or guest portal: share chosen projects with clients, hide internal comments and time, get client approvals, and don't charge per guest seat** (common). Agency roundups (manyrequests, assembly, thedigitalprojectmanager, toolradar) say Asana, monday and Jira are weak on the client-facing side, offering only guest access. Hidden guest-user fees are a selection criterion. Teamwork and Deliver are praised for unlimited free client users and for hiding internal time entries (https://www.manyrequests.com/blog/client-facing-project-management-tool, https://thedigitalprojectmanager.com/tools/best-project-management-software-client-portal/, https://toolradar.com/blog/project-management-tools-for-agencies)
- **Agency or profitability features: budgets (hours or money) per project, billable vs non-billable time, and invoicing from approved hours** (niche). Productive and Scoro are praised for project profitability tracking. Orangescrum invoices from approved hours. SuiteDash bundles PM, CRM and billing. Agency guides list time budgets per project as a reason to pick a tool (https://assembly.com/blog/agency-client-management-software, https://www.orangescrum.com/agency-project-management.md)
- **Generous free tier and collaborator limits that don't suddenly lock existing teams out** (common). Trello's April 2024 change capped free Workspaces at 10 collaborators. Atlassian community threads describe over-limit boards going read-only and users leaving because they couldn't afford to upgrade (https://community.atlassian.com/t5/Trello-articles/Update-on-Collaborator-Limit-for-Free-Trello-Workspaces/ba-p/2628752, https://community.atlassian.com/forums/Trello-questions/On-8th-April-free-Workspaces-will-be-limited-to-10-collaborators/qaq-p/2644155)
- **Easy, full-fidelity import from Trello, Asana, Jira and CSV that keeps comments, attachments, assignees and dates** (common). Jira community: an Asana CSV import lost everything except descriptions, including comments and attachments. Asana forum: a Trello-to-Asana CSV import failed on an email field. Trello's CSV export omits comments and attachments (https://community.atlassian.com/t5/Jira-questions/Migrate-Asana-board-to-Jira-using-csv-file/qaq-p/2187801, https://forum.asana.com/t/migrate-trello-to-asana-tried-the-csv-and-it-fails/1131114)
- **Full data export (CSV and JSON for a whole workspace) so teams don't feel locked in** (niche). breeze.pm: Asana exports JSON and CSV but imports only CSV, and the CSV can't hold all the data. Click-to-export covers roughly one project at a time (https://www.breeze.pm/articles/export-from-asana)
- **A fully functional mobile app, including offline capture and completion, with key views available on mobile** (common). monday mobile lacks the Gantt, Workload, Chart and Form views. ClickUp mobile is said to need desktop for many actions and to be slower. Asana offline content may be missing if it was never opened (techrepublic, teamwork.com, routine.co) (https://techrepublic.com/article/mobile-project-management-apps, https://routine.co/blog/posts/offline-productivity-tools)
- **Offline access and reliable performance on large pages or boards** (common). Notion Capterra: the biggest issue is no proper offline mode, and most reviewers call offline access unreliable. Performance drops on large pages (https://www.capterra.com/p/186596/Notion/reviews/?rating=1, https://zoftwarehub.com/en-ae/products/notion/reviews)
- **Keyboard-first workflow: a Cmd+K command palette, shortcuts for status, assignee and dates, and quick add** (common). Linear's speed and keyboard UX are the main praise in Jira-vs-Linear writeups. Dart and Todoist highlight Cmd+K and number-key status shortcuts as worth the learning curve (https://www.dartai.com/features/keyboard-shortcuts, https://dev.to/pickuma/linear-review-project-management-built-for-software-teams-48en)
- **Recurring tasks and templates (project templates, task templates, and duplicating automation rules)** (common). Asana G2 users complain they can't duplicate rules within projects. Dart testimonials praise weekly, monthly and yearly recurring tasks. Capterra says admins need more help setting up templates and workflows (https://g2.com/products/asana/reviews, https://itsdart.com/solutions)
- **Simple no-code automations (status change → assign/notify/move) without tight monthly action caps** (common). monday automation and integration action limits per plan are a recurring pricing complaint (activepieces). Notion scored 2.5/5 on automation in one review. The Trello free plan caps command runs at 250 per month (https://www.activepieces.com/blog/monday-com-pricing-2026-plans-costs-automation-limits, https://sonary.com/b/notion-labs-inc/notion+project-management, https://dupple.com/learn/is-trello-free)
- **Useful reporting and dashboards (progress, overdue, workload, time) without paying for an enterprise tier** (common). Basecamp is criticized for lacking advanced reporting (Capterra comparisons). Notion scored 3/5 on reporting. Dissatisfied buyers cite inefficiency (49%) and missing functionality (31%) as reasons to switch (Capterra buyer insight) (https://www.capterra.com/compare/56808-132230/Basecamp-vs-Freedcamp, https://www.capterra.com/resources/project-management-software-buyer-insight/)
- **Async status communication: automatic check-ins or standups and simple progress signals (like Hill Charts) instead of meetings** (niche). Basecamp reviewers call Hill Charts and automatic check-ins its most innovative features. Basecamp added Hilltop View in 2025 to see Hill Charts across projects. Remote and agency teams value async updates (https://automationatlas.io/answers/basecamp-review-2026/, https://www.toolsforhumans.ai/ai-tools/basecamp)
- **Practical AI: create tasks from natural language, generate subtasks, auto-fill fields, summarize threads, and filter in natural language** (common). Capterra's 2025 survey of 2,545 PM professionals found AI now drives more PM purchases than cost does, and 41% cite AI adoption as their top software challenge. Dart and Todoist promote AI subtasks, property filling and natural-language filters (https://www.businesswire.com/news/home/20250904859415/en, https://news.pm-global.co.uk/2025/09/ai-drives-project-management-software-purchases-but-raises-security-and-skills-concerns/, https://itsdart.com/features/ai-property-filling)
- **Works for non-engineering work too: flexible statuses and custom fields without needing a Jira admin** (common). ClickUp's review analysis found Linear and Jira both hit 'a hard stop' once work isn't engineering-shaped. Jira is described as needing heavy configuration (https://clickup.com/blog/linear-vs-jira/)
- **Fast onboarding that drives adoption: sample project, guided setup and quick wins for teammates who resist new tools** (common). Wrike's adoption blog says resistance comes from staff unconvinced the tool helps. UC Today says rollouts fail when adoption is treated as a training problem instead of a design problem. ONES says tools that feel cumbersome during quick updates get abandoned (https://wrike.com/blog/best-project-management-software-adoption-tips, https://www.uctoday.com/project-management/project-management-tool-adoption-enterprise-rollout/)
- **Integrations people already rely on (Slack, Google/Outlook calendar, Gmail, GitHub) that sync reliably** (common). monday CRM reviewers report months of unreliable Gmail sync and threads that don't log (agiled.app). Basecamp's small integration ecosystem is listed as a con (https://agiled.app/blog/monday-review, https://automationatlas.io/answers/basecamp-review-2026/)
- **A personal 'My Work' or inbox view combining tasks assigned to me, due today or overdue, and mentions across all projects** (common). Asana reviewers say important updates get lost in the notification flood (Capterra). Basecamp ex-Trello users say they have too many boards to track. Users want one place to see their own priorities (https://www.capterra.com/p/184581/Asana-PM/, https://www.capterra.com/p/56808/Basecamp/reviews/?page=3)
- **Flat or predictable pricing for growing teams, such as an unlimited-users flat plan** (niche). Basecamp's $299/month unlimited-user plan is the most-praised reason teams pick it, and reviewers put the break-even point at about 15-20 users. Small teams say flat pricing penalizes them, which suggests offering both models (https://automationatlas.io/guides/basecamp-vs-asana-2026-comparison/, https://smartsuite.com/blog/basecamp-pricing)
- **Simplicity over feature bloat. Teams leave tools that feel too complex, and new users should be productive in days, not weeks.** (very common). Capterra ClickUp reviews (capterra.com/p/158833/ClickUp) describe overwhelming complexity and a learning curve of 1-2 weeks. The Breeze articles (breeze.pm/articles/clickup-alternatives, /signs-your-project-management-tool-is-complicated) say 'too complex, team stopped using it' is the most common reason teams switch. Morningmate (why-most-teams-quit-clickup) makes the same point.
- **Fast performance in large workspaces: quick loads, no lag, and a usable mobile app at scale** (very common). Capterra's 2026 ClickUp page says most reviewers mention slow loading and lag on large projects. Comparison blogs (saasprobe.pages.dev/alternatives/clickup-alternatives-2026) say workspaces with thousands of pages slow down, especially on mobile.
- **Predictable, fair pricing: no seat minimums, no paying for idle seats, and a bill that grows no faster than the team** (very common). Monday.com has a 3-seat minimum on paid plans, which hurts small teams (leonstaff.com clickup-vs-monday-2026; futurepicker.com Monday alternatives). A ClickUp blog (clickup.com/blog/monday-com-review) says teams switch when the bill grows faster than the team. Software Advice (softwareadvice.com/project-management) says pricing is a recurring pain point in advisor calls.
- **AI included in the plan or billed by usage, not a per-seat AI surcharge for every member** (common). Tech-insider.org (best-project-management-software-2026) shows ClickUp AI raising the effective Business seat price from $12 to $21. Rework's AI PM guide (resources.rework.com) says the biggest budget surprise is whether AI is bundled or charged again for every seat. Others note a shift to credit-based AI pricing.
- **AI that summarizes: turn task activity into status reports and condense long comment threads. Of all AI features, users rate this most useful.** (common). TechRepublic (techrepublic.com/article/ai-project-management-tools) highlights turning a week of task changes into a status report and summarizing comment threads. Teamwork.com's generative-AI piece covers the same use cases.
- **AI task and plan generation: break a goal or brief into tasks and subtasks, and draft a project plan** (common). A TechRepublic reviewer calls AI task generation one of their biggest time-savers. Capterra (capterra.ca blog 6541) found 34% of PMs expect AI to help most with project planning.
- **AI as a buying trigger, paired with clean data. Buyers expect AI, but agent-style features are still immature and depend on data quality.** (very common). Capterra's 2025 PM Software Trends survey of 2,545 professionals (capterra.com/resources/2025-pm-software-trends; BusinessWire, 4 Sep 2025) found 55% named adding AI as the top trigger for their latest purchase. Software Advice reports 91% of buyers are more likely to choose a tool with AI. Capterra says 38% cite data-quality problems. Sources describe agent-style 'next step' features as still emerging.
- **No-code automations for repetitive work: status-change triggers, auto-assign, and reminders and nudges before deadlines** (very common). Capterra's PM survey ranks task automation first (47%) among the areas where AI should have most impact. Workast (5 repetitive tasks to automate in 2026) names manual task-chasing as a top target. GoodDay (goodday.work/modules) advertises automated deadline nudges.
- **Recurring tasks and recurring project templates that run on a schedule and auto-assign owners** (common). Planfix (planfix.com recurring-tasks-in-project-templates) and ClickUp (brings-order-to-recurring-projects) both cover this. Workast lists weekly reports, monthly invoices and onboarding checklists as common recurring work. Cloudwards has a guide on Monday.com recurring tasks.
- **Intake and request forms that create tasks automatically, with required fields, conditional logic, and routing to an owner** (common). Asana's project-intake page (asana.com/campaign/uses/project-intake), Guideflow's project-intake-software roundup, and templates from Jotform, Taskade and Zapier ('create tasks from intake forms') all cover this. GoodDay lists request handling with routing and SLAs.
- **Templates library: ready-made project and workflow templates to clone, so teams skip setting up from a blank page** (common). Jotform, Taskade and Jodoo offer cloneable workflow and intake templates. ClickUp's help center ('Run your small business on ClickUp') builds onboarding around templates. Onboarding guides say a blank-slate setup slows adoption.
- **Built-in time tracking with billable and non-billable split, rates, and reports. Agencies want it native, not as a paid add-on.** (very common). Everhour's agency pages (everhour.com/time-tracking/time-tracking-for-agencies) recommend tracking non-billable time too, because utilization looks inflated without it. Teamwork.com's guides to agency time tracking and time-and-billing software say the same. A whole category (Everhour, ClickTime) exists to bolt time tracking onto ClickUp and Asana, which shows the native feature falls short.
- **Time-to-invoice flow: approved hours or an accepted proposal turn into an invoice without retyping, with online payment** (common). Orangescrum offers invoicing from approved hours. Agiled (best-proposal-software-for-freelancers) says an approved proposal should generate an invoice automatically. Thedigitalprojectmanager.com flags Teamwork's lack of online payment collection as a gap. Bonsai and Plutio bundle proposals, contracts and invoices.
- **Client portal: a branded, simple view where clients see progress, approve deliverables, comment, and pay, without learning the full tool** (very common). ManyRequests includes a client portal on all plans. Plutio includes one from its $19 Core tier. Agiled's 2026 all-in-one guide lists a client portal for approvals and payments as core. Toolpick.dev's 2026 roundup of client project management tools covers the category.
- **Free or unlimited guest and client seats. Agencies object to paying full seats for clients and contractors who only view and comment.** (common). DoneDone made all guests free. ProjectManager.com offers unlimited free read-only guests. ActiveCollab and Teamwork do not charge for client users. Saascompared.com says Asana's free plan dropped guest access, and ClickUp's guest permissions require paid tiers. Bestprojectmanagementtool.pages.dev notes guest pricing as a hidden cost for client-facing teams.
- **Approvals and proofing: a formal approve or request-changes step on deliverables, available below enterprise tiers** (common). Toolpick.dev (best-client-project-management-tools-2026) notes ClickUp and Asana put proofing and formal approvals behind higher tiers. GoodDay and Guideflow list approval modules as core. Freelancer guides want client approvals in the portal.
- **All-in-one for freelancers: CRM lead, proposal, contract or e-sign, project, time, invoice and renewal in one tool, replacing 4-5 subscriptions** (common). Agiled's 2026 guides (best-all-in-one-software-for-freelancers, best-client-management-software-for-freelancers) say a CRM-only tool stops working for you once the client says yes. Bonsai, Plutio and ClientManager are positioned this way, and penly.it.com's 2026 invoicing roundup covers them.
- **Dashboards and reporting: status at a glance, project health and overdue work, plus profitability (budget vs actual hours) for agencies** (common). Teamwork.com's time-and-billing guide covers budgets and profitability reporting in one place. ProjectManager.com gives guests read-only dashboards. Capterra's buyer insight lists scheduling and collaboration as top priorities. Agencies want to see budget and profit per client.
- **Workload and capacity view: see who is overloaded before assigning, with resource planning not locked behind top tiers** (niche). Aiproductivity.ai's ClickUp pricing review says resource management is limited to higher tiers. Teamwork.com sells resource scheduling as a differentiator. Evidence is thin: one search found little direct user discussion.
- **Integrations with the daily stack (Slack/Teams, Google Drive, calendar, email, accounting) so the tool doesn't become 'another tab to ignore'** (very common). ONES blog: tools that don't connect create information silos and become another tab to ignore. Guideflow lists Slack, Teams and CRM integrations as core intake features. Capterra listings show Google Drive, Outlook and Jira among the most-used integrations. Capterra's 2025 survey: integrations are the second purchase reason after AI.
- **Sane notifications: digests, per-project mute, @mention-only modes. Otherwise teams learn to mute everything.** (common). ONES blog on adoption failure: a tool that emails everyone about every comment trains the team to mute everything. The Todoist piece 'How small teams can avoid tool overload' makes the same point.
- **Guided onboarding and adoption support: a first project ready in minutes, invite flow, sample data, and habit-building so use doesn't fade after week two** (common). Bitrix24, 'Why teams stop using new software after week two'. Toodledo, '9 hidden reasons small teams struggle': a single-champion rollout is the pattern most likely to fail. Wrike's adoption tips. Software Advice: buyers cite onboarding challenges.
- **Docs and wiki linked to tasks: briefs, SOPs and meeting notes in the same place as the work** (common). Capterra's buyer insight says SMB buyers prioritize document management alongside collaboration and scheduling. Breeze says not knowing where files live is a warning sign that a tool is too complicated. ClickUp, Notion and Asana compete on bundling docs.
- **Mobile app that works offline: create, search and update tasks offline and sync later** (common). ClickUp feedback board (feedback.clickup.com: 'offline functionality on mobile', 'enable offline task search and creation'). Asana forum thread 'Offline mode in Asana: what you can and cannot do'. Wrike community request, status 'Not planned'. Quire and Zoho feedback threads. Users repeatedly complain that offline mode is partial or loses data.
- **Security, permissions and data trust: role-based access, guest isolation, and clear handling of AI data flows** (common). Capterra/BusinessWire, 4 Sep 2025: 'AI and Security Drive Project Management Software Investment'. Their 2025 report asks buyers to check whether AI features add new data flows or integrations. ActiveCollab's client role limits clients to their own work.
- **Transparent billing and easy cancellation: no surprise renewals, self-serve seat management, simple downgrade** (niche). Review-site summaries (getdailytoolbox.pages.dev, softwareadvice.com/project-management) cite billing disputes, friction when cancelling, and uneven transparency in seat management as recurring complaints.

## Launch-readiness audit

ORBIT LAUNCH-READINESS AUDIT (read-only)

The core product is strong. RLS is tested with pgTAP, the Playwright suite last passed (test-results/.last-run.json), and the app has error boundaries, a CSP and a PWA. What it lacks is everything around the core that a paid SaaS needs.

## 1. What a paying customer would hit

**Legal and billing**
- No billing, plans, pricing page, landing page, Terms or Privacy pages.
  - src/features/auth/SignIn.tsx:89 says "By continuing you agree to the terms of service and privacy policy" but links to nothing.
  - The Owner role hint mentions "billing" (src/features/settings/logic.ts:84), but billing does not exist.
  - ROADMAP lists billing as Phase 3, so it is not started.
  - There is no seat limit or entitlement check anywhere.

**Account lifecycle**
- No account deletion, and no "delete workspace". A grep finds none in src/ or supabase/migrations.
- No ownership transfer UI. supabase/migrations/20261008100700_security_review.sql:756 raises "transfer ownership once they join", but nothing in the app does it.
- The only option is "Leave workspace" (src/features/settings/GeneralSection.tsx:167). This is a GDPR gap: no right-to-erasure path.
- No password reset or "forgot password".
  - SignIn.tsx only calls signInWithOtp, signInWithPassword and signInWithOAuth.
  - Password mode tells users "Signing in creates your account", yet there is no password sign-up or set-password flow. A password user who forgets their password can only fall back to a magic link.
- No change-email option. ProfileSection.tsx:222 shows the email read-only.

**Data export**
- Export is CSV only, one list at a time (src/features/settings/ImportSection.tsx:580 ExportPanel).
- There is no full-workspace export (comments, attachments, activity, JSON), which customers expect for switching away and for GDPR portability.

**Notifications and email**
- The only email the product sends is the invite email (worker/index.ts routes: /api/health and /api/invites/email only).
- No email notifications for mentions, assignments or due dates, and no daily or weekly digest.
- No notification preferences or unsubscribe.
- No push or desktop notifications (the FEATURES.md "Everywhere" row marks them 🔜, still to do).
- No due-date reminders, yet ProfileSection.tsx's time-zone hint says "Due times and reminders use it". That copy is misleading.

**Onboarding**
- Templates exist (src/features/auth/Onboarding.tsx, templates.ts), but there is no product tour, getting-started checklist or sample-data toggle.
- No help or docs link, and no in-app support or feedback channel.

**Error and empty states**
- Unknown URLs silently redirect to "/" (src/App.tsx:75) instead of showing a 404 page.
- No offline indicator. No navigator.onLine or onlineManager use, so offline errors show only as per-action toasts via src/lib/errors.ts.
- No "new version available" prompt. vite.config.ts uses registerType 'autoUpdate' with no registerSW UI, and the stale-chunk handling only fires after a crash (src/ui/ErrorBoundary.tsx).
- Empty states do exist in most views (Home, Inbox, Board, Table, Gantt, Calendar, Trash, Settings).

**Accessibility**
- There are about 590 aria attributes and reduced-motion is handled (src/index.css:279), but nothing is verified automatically (see section 3).
- Drag-and-drop views (Board, Gantt, Calendar, sidebar tree) need checking for keyboard-only alternatives and screen-reader announcements.
- No skip-to-content link found.

**Mobile**
- There is a phone layout and mobile e2e specs (e2e/*-mobile.spec.ts).
- No native app and no push; the PWA has no install prompt UI.

**Settings gaps**
- No notification settings, security settings (active sessions, sign out everywhere, 2FA), API keys, integrations, audit log screen or workspace-level permissions defaults.
- No i18n: strings are hard-coded English and no i18n library is present.

**Other expected features that are missing** (from ROADMAP Phase 2, all unbuilt)
- Docs, dashboards, automations, forms, time tracking and templates.
- Competitors treat these, especially time tracking, automations and dashboards, as table stakes.
- Importers are CSV only; there are no ClickUp, Monday, Trello or Asana importers.

## 2. Production-readiness gaps

**Error reporting**
- Nothing is wired up: no Sentry, PostHog or similar in src/ or worker/.
- ErrorBoundary.componentDidCatch only calls console.error (src/ui/ErrorBoundary.tsx).
- No window.onerror or unhandledrejection reporting.
- The Worker has Cloudflare observability on (wrangler.jsonc), but the client has none.

**Analytics**
- No product analytics, funnel tracking or consent banner.

**Rate limiting and abuse**
- Only invite emails are rate-limited (wrangler.jsonc INVITE_EMAIL_LIMITER, 30/min).
- Local supabase/config.toml has auth rate limits, but no captcha ([auth.captcha] is unset).
- No per-user limits on task, comment or attachment creation, and no workspace or storage quotas. Attachment cap is 50MiB in config.toml:119.
- No DB-level throttling.

**Auth config**
- supabase/config.toml has enable_confirmations = false (line 227) and secure_password_change = false (line 229).
- The README says these must be on in production, but that is a manual dashboard step with no check enforcing it. An unconfirmed email lets someone claim invites sent to an address they don't own.
- password_requirements is empty (line 186).

**Backups and data**
- No backup or PITR strategy is documented. It relies on the Supabase plan.
- pg_cron jobs exist (functions.sql:791-792), but nothing monitors whether they run.
- No restore runbook and no staging environment config.

**CI/CD**
- No .github/ directory and no CI of any kind.
- The git repo has zero commits: everything is untracked, so nothing is versioned.
- No pre-commit hooks.
- The ROADMAP's "keep the 10k-task budget in CI" is not done, because there is no CI.

**Env config**
- wrangler.jsonc hard-codes local dev values (127.0.0.1 URLs, orbit.test sender), and the deploy steps say to edit them by hand.
- No [env.production] or [env.staging] blocks, so it is easy to deploy pointing at localhost.
- Stray file .env.local.tmp in the repo root (identical to .env.example).
- dist/ and test-results/ (579 entries) sit in the tree; both are git-ignored.

**Source maps**
- vite.config.ts sets build.sourcemap: true, so .map files ship publicly in dist/assets (11M in all).
- Use 'hidden' plus an upload to the error reporter instead.

**SEO and meta**
- index.html has only a description and a title.
- No Open Graph or Twitter tags, no robots.txt, no sitemap and no canonical URL.
- No marketing routes at all.

**CSP and privacy**
- The CSP is generated into dist/_headers (vite.config.ts securityHeaders). It is good, but has no HSTS and no report-uri/report-to.
- Google Fonts loads from fonts.googleapis.com (index.html). That is a known GDPR issue in the EU; self-host Inter.

**Health and uptime**
- /api/health exists, but there is no uptime monitor and no status page.

**Email deliverability**
- No SPF/DKIM/DMARC checklist beyond the "wrangler email sending enable" note.
- Auth emails need custom SMTP, which is manual (README).

## 3. Testing gaps

**What exists today**
- Vitest unit tests (src/**/*.test.ts plus worker/*.test.ts).
- One benchmark test (src/engine/pipeline.bench.test.ts).
- pgTAP (supabase/tests/database: permissions, security, hardening, recurrence).
- Playwright e2e on desktop Chrome and a Pixel 7 profile, including smoke, security, realtime and perf specs.

**Not covered at all**
- **Accessibility automation:** no axe-core or @axe-core/playwright, no Lighthouse a11y, no keyboard-only e2e journeys or screen-reader checks.
- **Visual regression:** no toHaveScreenshot baselines. The qa-*.png files in test-results/ are ad-hoc screenshots, not assertions.
- **Cross-browser:** playwright.config.ts projects are desktop Chrome, Pixel 7 (Chromium) and perf only. No Firefox, WebKit or Safari iOS, even though PWA users on iPhone get Safari.
- **Load and stress:**
  - perf.spec.ts covers one client with 10k tasks.
  - Nothing tests concurrent users, Realtime fan-out at scale (k6 or artillery against PostgREST and Realtime), or RLS query plans under multi-tenant volume.
- **Security scanning:**
  - No dependency audit (npm audit or Dependabot), no SAST (CodeQL/Semgrep), no secret scanning, no DAST (OWASP ZAP).
  - No CSP or header verification test against the built dist/_headers.
  - No security tests of storage policies by direct API, beyond what the pgTAP and e2e security specs touch.
- **Coverage:** no coverage reporting (vitest.config.ts has no coverage block) and no thresholds.
- **Component and UI tests:** sparse. Only a handful of .test.tsx files exist (CommandPalette, QuickAdd, ShortcutsDialog, BoardView, GanttView, WorkloadView, RichEditor). Settings, Inbox, TaskDetail UI, the auth screens and ImportSection have logic tests at most.
- **Worker integration:** worker tests use a harness (worker/testing/harness.ts). There is no test against a real wrangler dev with the EMAIL and ratelimit bindings, and no test of how the deployed worker and assets route together (SPA fallback plus /api).
- **Migrations:** no test that migrations apply cleanly onto a prod-like snapshot, and no up/down or idempotency checks for db push.
- **Offline, PWA and service worker:** no tests for the update flow, offline shell or installability.
- **Email rendering:** inviteEmail.test.ts exists, but nothing checks rendering across email clients.
- **Time-zone and DST matrix:** the date and recurrence unit tests exist, but e2e runs in one browser time zone and locale.
- **Chaos and network:** no slow-3G, flaky-network or Realtime-reconnect e2e (realtime.spec.ts covers the happy path).
- **Manual and UAT:** no written user-acceptance test plans, exploratory test charters or beta/usability scripts.
- **Release smoke:** no post-deploy smoke test against production or staging, and no synthetic monitoring.

---
I did not run any tests, the build, or the app. I checked whether features exist by grepping, so a feature hidden under unusual naming could be missed. The biggest launch risks are three: email confirmation is off by default, which lets someone claim another person's invites; the git repo has no commits and there is no CI; and there is no account or workspace deletion, which matters for GDPR.