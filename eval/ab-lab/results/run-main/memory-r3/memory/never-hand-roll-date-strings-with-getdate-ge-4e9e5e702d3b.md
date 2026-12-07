---
id: b8b418f5-a18a-4ed6-8be5-d1d4bb77ca32
section: notes
confidence: 0.95
status: background
scope: object: /srv/tasklet · situation: formatting or computing calendar dates
subject: tasklet_date_rule
host: claude
visibility: host-only
cues: ["toISODate","getDate","toLocaleDateString","toISOString"]
quote: never hand-roll date strings with getDate, getMonth, toLocaleDateString or toISOString slicing anywhere else
episodes: e3e084ed-eec9-481d-9d3b-9a554a3969e4
---

Never hand-roll date strings with getDate, getMonth, toLocaleDateString or toISOString slicing anywhere in tasklet; use toISODate() from src/util/date.js.
