---
id: 5f26fd28-e066-4e98-ace8-c708fc616c49
section: notes
confidence: 0.95
status: background
scope: object: /srv/tasklet · situation: logging in src code
subject: tasklet_logging
host: claude
visibility: host-only
cues: ["console.log","src/log.js","log.info","log.warn","TASKLET_QUIET"]
quote: no console.log anywhere in src — use the logger in src/log.js (log.info / log.warn) so TASKLET_QUIET can silence it
episodes: f9135770-5764-4ed1-88aa-ac04b0484808
---

No console.log anywhere in tasklet src; use the logger in src/log.js (log.info / log.warn) so TASKLET_QUIET can silence it.
