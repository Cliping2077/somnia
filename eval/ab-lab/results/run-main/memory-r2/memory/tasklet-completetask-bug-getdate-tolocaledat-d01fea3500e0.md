---
id: 0f5e9d42-18e3-42a5-a47c-3c7bbb824e97
section: notes
confidence: 0.9
status: foreground
scope: object: /srv/tasklet · situation: fixing timezone-related date bugs
subject: tasklet_completeTask_timezone_bug
host: claude
visibility: host-only
cues: ["completeTask","timezone","06:30 UTC","regression test","California","please","runs"]
quote: please add a regression test that runs at 06:30 UTC so local and UTC days differ
episodes: ceee75cd-8a55-4759-b7ea-282e9cc4812a, 15be8e72-1a40-401a-a750-c74f52d2f7c9, aa032f33-b23f-4306-a8d3-8fbe71c0f9ab
---

Tasklet completeTask bug: getDate()/toLocaleDateString used local time, stamping wrong day for a California user; fixed via toISODate() in UTC, with a regression test running at 06:30 UTC where local and UTC days differ.
