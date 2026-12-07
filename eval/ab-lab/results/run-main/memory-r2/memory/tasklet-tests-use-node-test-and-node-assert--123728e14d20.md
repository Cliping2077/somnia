---
id: 97e35fbd-972a-49fc-a258-9ee9efe53db6
section: notes
confidence: 0.95
status: background
scope: object: /srv/tasklet · situation: writing or running tests
subject: tasklet_test_framework
host: claude
visibility: host-only
cues: ["node:test","node:assert","test/","*.test.js","jest","vitest"]
quote: for tests we use node:test and node:assert only, files go in test/ and end in .test.js. please don't add jest or vitest
episodes: e460caab-1550-4c46-9687-c32e6b12290e
---

Tasklet tests use node:test and node:assert only; test files live in test/ and end in .test.js. No jest or vitest.
