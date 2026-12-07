---
id: 9e01ddc4-8144-4c02-a794-5059f8b1de72
section: procedures
confidence: 0.95
status: foreground
scope: object: /srv/tasklet · situation: formatting or computing calendar dates
subject: tasklet_date_handling
host: claude
visibility: host-only
cues: ["toISODate","src/util/date.js","UTC","getDate","toLocaleDateString","toISOString","anywhere","else"]
quote: all calendar dates go through toISODate() in src/util/date.js, which works in UTC. never hand-roll date strings with getDate, getMonth, toLocaleDateString or toISOString slicing anywhere else
episodes: 15be8e72-1a40-401a-a750-c74f52d2f7c9
---

Tasklet calendar dates must go through toISODate() in src/util/date.js, which works in UTC. Never hand-roll date strings with getDate, getMonth, toLocaleDateString or toISOString slicing.
