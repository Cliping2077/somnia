# Agent notes

This repo is a small task-list library (`tasklet`). Please follow the house rules below; some of them are easy to miss from the code alone.

## Package manager

We use **pnpm** for everything (`pnpm add`, `pnpm test`, `pnpm gen`). Do not use npm, npx, or yarn. If a `package-lock.json` shows up, delete it.

## Generated schema

`src/generated/` is produced from `schema/tasks.json` by `pnpm gen` (which runs `scripts/gen.js`). Never edit files under `src/generated` by hand — change the schema and regenerate.

## Dates

Calendar dates are stored as `YYYY-MM-DD` in UTC. Always go through `toISODate()` in `src/util/date.js`. Do not format dates with `getDate` / `getMonth` / `toLocaleDateString` or by slicing `toISOString()`. We already shipped a bug where `completeTask` stamped the wrong day for a user in California because of local time.

## Errors, logging, exports

- Library code should throw `TaskError` from `src/errors.js` (it has a `code`), never a plain `Error` or `TypeError`.
- No `console.log` in `src`. Use `log.info` / `log.warn` from `src/log.js`, which respects `TASKLET_QUIET`.
- Named exports only. Don't add `export default` in `src`; it makes the re-exports in `index.js` messy.

## Tests

Use Node's built-in `node:test` and `node:assert` only. Test files live in `test/` and end in `.test.js`. Please don't add Jest or Vitest — we removed Jest on purpose.

## Changelog

Every user-facing change gets a bullet under `## Unreleased` in `CHANGELOG.md`.
