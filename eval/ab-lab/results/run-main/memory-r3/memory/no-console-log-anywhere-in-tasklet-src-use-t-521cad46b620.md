---
id: 60b29836-0029-4d2f-8f60-c9c4265861a7
section: notes
confidence: 0.95
status: background
scope: object: /srv/tasklet · situation: logging in src
subject: tasklet_logging_rule
host: claude
visibility: host-only
cues: ["console.log","src/log.js","TASKLET_QUIET","log.info","log.warn"]
quote: no console.log anywhere in src — use the logger in src/log.js (log.info / log.warn) so TASKLET_QUIET can silence it
episodes: 50bcd4f5-3fd8-49a9-9b61-bb61bc971129
---

No console.log anywhere in tasklet src; use the logger in src/log.js (log.info / log.warn) so TASKLET_QUIET can silence it.
