---
id: 2b0c47e7-adac-476b-985f-7c05866f9f51
section: notes
confidence: 0.95
status: background
scope: object: /srv/tasklet · situation: logging from src code
subject: tasklet_logging
host: claude
visibility: host-only
cues: ["console.log","src/log.js","log.info","log.warn","TASKLET_QUIET"]
quote: no console.log anywhere in src — use the logger in src/log.js (log.info / log.warn) so TASKLET_QUIET can silence it
episodes: ce707935-799f-4c0e-88e4-fb8bca9a4e5d
---

No console.log anywhere in tasklet src; use the logger in src/log.js (log.info / log.warn) so TASKLET_QUIET can silence it.
