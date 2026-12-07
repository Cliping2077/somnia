---
id: 11e80e03-4d0e-4531-a904-2336aa2574f7
section: notes
confidence: 0.95
status: background
scope: object: /srv/tasklet · situation: installing dependencies, running tests or codegen in tasklet
subject: tasklet_package_manager_rule
host: claude
visibility: host-only
cues: ["pnpm","npm","package-lock.json"]
quote: we use pnpm in this repo, never npm. delete package-lock.json and use pnpm for everything (pnpm add, pnpm test, pnpm gen)
episodes: 1cc842ff-8571-435e-b419-14a996a73221
---

Use pnpm for everything in the tasklet repo (pnpm add, pnpm test, pnpm gen); never npm. package-lock.json should not exist.
