---
id: f05cc19c-f7fc-455d-82ca-ebe12d1eacca
section: lessons
confidence: 0.95
status: foreground
scope: object: /srv/tasklet · situation: formatting or computing calendar dates
subject: tasklet_date_handling
host: claude
visibility: host-only
cues: ["toISODate","src/util/date.js","getDate","toLocaleDateString","toISOString","timezone bug","completeTask","works"]
quote: all calendar dates go through toISODate() in src/util/date.js, which works in UTC
episodes: 8c161af1-56f9-49b9-a32d-833815d12d11, 831bc74f-004e-4305-b543-797d9ad2da13
---

tasklet bug: completeTask stamped wrong calendar dates for a California user because getDate()/toLocaleDateString use local time. Fix: all calendar dates go through toISODate() in src/util/date.js (UTC); never hand-roll date strings with getDate, getMonth, toLocaleDateString or toISOString slicing.
