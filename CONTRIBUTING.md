# Contributing to Orbit

Thanks for helping! Bug reports, ideas, docs fixes and code are all welcome.

## Before you start

- For anything bigger than a small fix, open an issue first so we can agree on the approach.
- Read [`CLAUDE.md`](CLAUDE.md). Despite the name, it's the shortest guide to how the code fits together and the conventions that matter. It's also what AI coding assistants read.

## Set up

Follow [Quick start](README.md#-quick-start) to run Orbit locally with the demo data.

## Conventions

- **Task writes** go through `updateTasks` / `createTasks` in `src/data/mutations.ts` (optimistic, with Undo). Never update the `tasks` table directly.
- **Database changes** go in a new timestamped file in `supabase/migrations`. Never edit a migration that has already been applied. Add pgTAP tests in `supabase/tests/database` for any new table or policy, then run `npm run db:reset`, `npm run test:db` and `npm run db:types`.
- **UI** must work in light and dark mode, at 375px wide, and from the keyboard.
- **Copy** is plain English. Errors shown to people go through `errorMessage()` and a toast.

## Before you open a pull request

```bash
npm run typecheck
npm run lint
npm test
npm run test:db     # if you touched the database
npm run test:e2e    # if you changed a flow
```

Keep pull requests focused on one change, and describe what you changed and how you tested it.

## License

By contributing, you agree that your contributions are licensed under the [AGPL-3.0](LICENSE).
