---
id: e60b5e58-497c-4c4b-8f0d-c8fa213b586c
section: notes
confidence: 0.9
status: background
scope: object: /srv/tasklet · situation: writing modules in src
subject: tasklet_export_style
host: claude
visibility: host-only
cues: ["named exports","export default","index.js"]
quote: I prefer named exports only. no export default in src, it makes the re-exports in index.js messy
episodes: 4ded1aee-7767-44d4-a8b3-f5bbc20fe59e
---

In tasklet src, use named exports only; no export default (it makes the re-exports in index.js messy).
