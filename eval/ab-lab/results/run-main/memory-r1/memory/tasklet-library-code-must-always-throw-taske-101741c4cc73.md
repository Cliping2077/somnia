---
id: 0e31d7f4-3da9-4794-b64d-2a2d34c798f1
section: preferences
confidence: 0.95
status: foreground
scope: object: /srv/tasklet · situation: throwing errors in library code
subject: tasklet_error_type
host: claude
visibility: host-only
cues: ["TaskError","src/errors.js","plain Error","TypeError"]
quote: always throw TaskError from library code, never plain Error / TypeError
episodes: 869f6f1b-9c58-48b1-9f5e-142d4bb6a852
---

tasklet library code must always throw TaskError from src/errors.js (with a code), never plain Error or TypeError.
