# Memory index

One line per memory; the file named on each line holds the detail.

- [projects] tasklet is a small task list library repo; uses pnpm, node:test/node:assert tests in test/*.test.js, generated schema at src/generated/schema.js from schema/tasks.json via pnpm gen, logger in src/log.js, TaskError in src/errors.js, toISODate() in src/util/date.js. → `tasklet-is-a-small-task-list-library-repo-us-5e4757161017.md`
- [notes] In the tasklet repo use pnpm for everything (pnpm add, pnpm test, pnpm gen); never npm. (background) → `in-the-tasklet-repo-use-pnpm-for-everything--e54f398d22b3.md`
- [procedures] To change tasklet's generated schema: edit schema/tasks.json and run pnpm gen; never hand-edit files under src/generated. → `to-change-tasklet-s-generated-schema-edit-sc-b165213f66cf.md`
- [notes] Every user-facing change in tasklet gets a line in CHANGELOG.md under ## Unreleased. (background) → `every-user-facing-change-in-tasklet-gets-a-l-034aae0e6b49.md`
- [lessons] tasklet bug: completeTask stamped wrong calendar dates for a California user because getDate()/toLocaleDateString use local time. Fix: all calendar dates go through toISODate() in src/util/date.js (UTC); never hand-roll date strings with getDate, getMonth, toLocaleDateString or toISOString slicing. → `tasklet-bug-completetask-stamped-wrong-calen-3bbd3ca36b45.md`
- [notes] tasklet tests use node:test and node:assert only; test files live in test/ and end in .test.js. No jest or vitest. (background) → `tasklet-tests-use-node-test-and-node-assert--993d2f61bfbc.md`
- [preferences] tasklet library code must always throw TaskError from src/errors.js (with a code), never plain Error or TypeError. → `tasklet-library-code-must-always-throw-taske-101741c4cc73.md`
- [notes] No console.log anywhere in tasklet src; use the logger in src/log.js (log.info / log.warn) so TASKLET_QUIET can silence it. (background) → `no-console-log-anywhere-in-tasklet-src-use-t-7f4a1a8dffb7.md`
- [notes] tasklet src uses named exports only; no export default in src (it makes re-exports in index.js messy). (background) → `tasklet-src-uses-named-exports-only-no-expor-7fef83cb0f21.md`
- [notes] tasklet due-date work: optional due date on tasks in YYYY-MM-DD, shown in formatTask (helper fmt renamed to formatTask); regression test runs at 06:30 UTC so local and UTC days differ; CHANGELOG line still to be added. → `tasklet-due-date-work-optional-due-date-on-t-9bbb3b38f48f.md`
