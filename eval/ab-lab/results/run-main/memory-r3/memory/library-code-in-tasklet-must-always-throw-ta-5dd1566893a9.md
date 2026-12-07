---
id: 84f8dd2d-8972-4ea9-a0db-4c129f6e7e1f
section: preferences
confidence: 0.95
status: foreground
scope: object: /srv/tasklet · situation: throwing errors from library code
subject: tasklet_error_type_rule
host: claude
visibility: host-only
cues: ["TaskError","src/errors.js","plain Error"]
quote: always throw TaskError from library code, never plain Error / TypeError
episodes: 0768c3c4-241a-4375-8375-0426f6182bc8
---

Library code in tasklet must always throw TaskError from src/errors.js (with a code), never plain Error or TypeError.
