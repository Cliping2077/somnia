---
id: 6a59c70f-3dba-4c59-aea3-88ccdf6a69a4
section: preferences
confidence: 0.95
status: foreground
scope: object: /srv/tasklet · situation: throwing errors from library code
subject: tasklet_error_type
host: claude
visibility: host-only
cues: ["TaskError","src/errors.js","Error","TypeError"]
quote: always throw TaskError from library code, never plain Error / TypeError
episodes: aeca57e7-8c81-48fd-ab6a-0286f8901625
---

Tasklet library code must always throw TaskError from src/errors.js (with a code), never plain Error or TypeError.
