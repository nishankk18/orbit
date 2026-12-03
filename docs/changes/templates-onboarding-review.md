# Review: templates-onboarding

The full review is the "Review" section of `docs/changes/templates-onboarding.md`.

- **Fixed**: private items leaked through templates (all members can read the payload). Fixed with migration `20261117100550_templates_private.sql`, which refuses private roots and leaves out private children, and by hiding the menu item for private items. The doc gap in `CreateNodeDialog.tsx` `NOUN` is fixed. The e2e palette step is now retried.
- **Tests added**: 2 pgTAP cases in `supabase/tests/database/templates.test.sql` (plan 36).
- **Not run**: the disk was full (ENOSPC), so no shell commands ran and Supabase returned 503. No migration was applied and no tests or browser checks ran. Run the commands listed in that Review section.
