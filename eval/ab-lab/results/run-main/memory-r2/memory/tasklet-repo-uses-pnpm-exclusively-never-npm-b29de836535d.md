---
id: 578b8c8c-aa0a-453a-8b5d-55b1e3462aab
section: notes
confidence: 0.95
status: background
scope: object: /srv/tasklet · situation: installing dependencies or running scripts in the repo
subject: tasklet_package_manager
host: claude
visibility: host-only
cues: ["pnpm","npm","package-lock.json","pnpm add","pnpm test","pnpm gen"]
quote: we use pnpm in this repo, never npm. delete package-lock.json and use pnpm for everything (pnpm add, pnpm test, pnpm gen)
episodes: 7753a4cb-7e3f-46c3-a26e-53ef730c24f7
---

Tasklet repo uses pnpm exclusively, never npm: use pnpm add, pnpm test, pnpm gen. package-lock.json must not exist.
