# dsh-plugin-sleep-memory

Sleep-stage long-term memory for [DeepSeek Harness](https://github.com/deepseek-ai):
a 30-day episodic replay buffer, surprise-gated background naps with rehearsal verification,
bidirectional `MEMORY.md` file mirrors, restorable snapshots, `AGENTS.md` rule sync, and a sleep indicator in the conversation tail.

## Install

In the DeepSeek Harness **Plugins** page, install a local bundle by selecting
this package directory. Check that the bundle and its `memory` plugin are
enabled. Restart DSH if the Plugin Manager requests it.

To uninstall, remove the bundle from the same page. Memory data stays on disk.

## What it does

- Captures eligible user messages (chunking detailed messages up to 3,300 characters) after secret/PII redaction into `~/.dsh/memory/episodes.jsonl`.
- After `idleMinutes` (default 10) with all observed agents idle, and after a 6-hour minimum cooldown, runs one background nap: gates trivial/redundant sessions via `surpriseOf`, applies scoped `ADD / UPDATE / DELETE / NOOP` operations with verbatim quote checks, verifies updates via Pre- vs. Post-Dream rehearsal (`rehearseConsolidation`), and writes a report and snapshot.
- Injects up to 2,400 characters of memory into the hidden system prompt (`memory:index`), ranked by both the session's working directory and latest user query.
- Never injects visible user-role bubbles into chat; a user message immediately aborts any in-flight nap.

## Config

| Key | Default | Meaning |
| --- | --- | --- |
| `idleMinutes` | `10` | idle minutes before a nap; `0` disables the idle nap |
| `dreamCooldownMinutes` | `360` | minimum interval between automatic attempts; values below 360 use 360 |

Runtime override: `memory { "action": "config", "idleMinutes": 10 }`.

## Tools (`memory` — 19 actions)

| Action | Purpose |
| --- | --- |
| `save` | add a foreground entry (with optional `pinned`, `subject`, `cues`) |
| `recall` | hybrid stemmed BM25+ retrieval across entries + active/archived episodes (with optional `contextWindow`) |
| `search` | rank active entries by query + cues; reinforces use counts |
| `list` | list entries, optional `foreground` / `background` filter |
| `edit` | update an entry's `text`, `scope`, or `cues` with audit history |
| `source` | inspect verbatim quote and supporting episode IDs |
| `pin` | pin or unpin an entry so it never decays or gets overwritten |
| `hide` / `show` | move an entry to `background` / `foreground` |
| `forget` | remove an entry (creating a recovery snapshot first) |
| `pause` / `resume` | pause or resume prompt injection and background dreaming |
| `export` | export all memories and provenance to Markdown |
| `dream` / `wash` | run incremental or full-window consolidation immediately |
| `state` / `config` | inspect runtime state or update `idleMinutes` |
| `snapshots` / `restore` | list or roll back to an earlier snapshot |

## Files

```
~/.dsh/memory/
  episodes.jsonl
  episodes-archive.jsonl
  memory.json
  memory/MEMORY.md
  snapshots/
  dreams/YYYY-MM-DD.md
  dream-report.md
  dream-journal.json
  state.json
```

License: MIT (Adapter) & MPL-2.0 (Core) · [LICENSE](LICENSE).
