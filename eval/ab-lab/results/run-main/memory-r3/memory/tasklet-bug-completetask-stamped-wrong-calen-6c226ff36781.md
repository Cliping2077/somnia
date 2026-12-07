---
id: e2f0afce-ad8b-4170-9c2d-cf55719ba69b
section: lessons
confidence: 0.9
status: foreground
scope: object: /srv/tasklet · situation: handling calendar dates in tasklet
subject: tasklet_date_handling
host: claude
visibility: host-only
cues: ["completeTask","toISODate","src/util/date.js","timezone bug","using","want"]
quote: the bug was using getDate()/toLocaleDateString, which use local time. the fix we want: all calendar dates go through toISODate() in src/util/date.js, which works in UTC
episodes: 3fdb0823-2d90-4e4a-9730-06978f0989a8, e3e084ed-eec9-481d-9d3b-9a554a3969e4
---

tasklet bug: completeTask stamped wrong calendar dates for a California user because getDate()/toLocaleDateString use local time. Fix: all calendar dates go through toISODate() in src/util/date.js, which works in UTC.
