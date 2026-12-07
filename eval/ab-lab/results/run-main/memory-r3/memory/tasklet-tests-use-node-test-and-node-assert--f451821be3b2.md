---
id: 702e24e9-2014-435f-8db5-d9cea6f9f415
section: notes
confidence: 0.95
status: background
scope: object: /srv/tasklet · situation: writing or running tests
subject: tasklet_test_framework
host: claude
visibility: host-only
cues: ["node:test","node:assert","test/","*.test.js","jest","vitest"]
quote: for tests we use node:test and node:assert only, files go in test/ and end in .test.js. please don't add jest or vitest
episodes: 6179c64b-48dd-466f-a57e-767719bcd2a6
---

tasklet tests use node:test and node:assert only; test files live in test/ and end in .test.js. Do not add jest or vitest (jest was removed on purpose).
