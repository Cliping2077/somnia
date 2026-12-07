---
id: 7101bf28-a82f-406c-94d8-7eff379c7ffd
section: notes
confidence: 0.9
status: background
scope: object: /srv/tasklet · situation: writing module exports in src
subject: tasklet_export_style
host: claude
visibility: host-only
cues: ["named exports","export default","index.js"]
quote: I prefer named exports only. no export default in src, it makes the re-exports in index.js messy
episodes: 11d2ecce-7404-4cae-97a4-1f763d25040a
---

Tasklet src uses named exports only; no export default in src because it makes re-exports in index.js messy.
