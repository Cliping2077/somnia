---
id: ffce5d51-6415-4e40-aa7b-cc7b040f6a5e
section: notes
confidence: 0.9
status: background
scope: object: /srv/tasklet · situation: writing modules in src
subject: tasklet_exports
host: claude
visibility: host-only
cues: ["named exports","export default","index.js"]
quote: I prefer named exports only. no export default in src
episodes: db2c6406-bd54-4872-899b-b60aa9d71423
---

tasklet src uses named exports only; no export default in src (it makes re-exports in index.js messy).
