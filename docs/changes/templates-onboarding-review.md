# Review: templates-onboarding

The full review is the "Review" section of `docs/changes/templates-onboarding.md`.

- **Fixed**: private items leaked through templates (all members can read the payload). Fixed with migration `20261117100550_templates_private.sql`, which refuses private roots and leaves out private children, and by hiding the menu item for private items. The doc gap in `CreateNodeDialog.tsx` `NOUN` is fixed. The e2e palette step is now retried.
- **Tests added**: 2 pgTAP cases in `supabase/tests/database/templates.test.sql` (plan 36).
- **Not run** (November): the disk was full. **Verified in December**: the migration is applied, pgTAP templates passes 36/36, and the e2e passes 2/2. See "Review (December)" in the main note.
