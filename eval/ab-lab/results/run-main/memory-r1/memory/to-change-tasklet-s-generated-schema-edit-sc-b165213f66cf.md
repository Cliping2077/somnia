---
id: f1607789-1519-4448-9b7c-2b9412162725
section: procedures
confidence: 0.95
status: foreground
scope: object: /srv/tasklet · situation: changing schema or generated code
subject: tasklet_generated_files
host: claude
visibility: host-only
cues: ["src/generated","schema/tasks.json","pnpm gen","regenerate"]
quote: never edit files under src/generated. change schema/tasks.json and run pnpm gen to regenerate it
episodes: 7cd1867c-7058-43ba-be22-2b917af24da6
---

To change tasklet's generated schema: edit schema/tasks.json and run pnpm gen; never hand-edit files under src/generated.
