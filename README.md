# Somnia

Somnia is an open-source memory component for AI agents. During an idle
period, it turns selected conversation excerpts into scoped memory updates
with citations. Reports and snapshots let you inspect changes and recover
an earlier memory state. Its DeepSeek Harness adapter is an independently
maintained community plugin.

<img src="https://github.com/Cliping2077/somnia/releases/download/v1.0.5/somnia-sleep-demo.gif" alt="Animated DeepSeek Harness and universal Somnia sleep indicators" width="640" />

*Offline demo with synthetic data. The Harness indicator is above the universal indicator.*

[简体中文](README.zh.md)

## Download and first run

For DeepSeek Harness, [download the stable v1.2.0 bundle](https://github.com/Cliping2077/somnia/releases/download/v1.2.0/somnia-dsh-v1.2.0.zip), extract it, and select the `dsh-memory` folder in **Plugins → Install local bundle**. See the [stable release notes](https://github.com/Cliping2077/somnia/releases/tag/v1.2.0) and [DSH installation guide](docs/install-dsh.md).

### Try the v1.3.0 multi-client preview

Extract the supplied preview ZIP to its own directory. Open PowerShell from
that directory on Windows, or open Terminal on macOS or Linux and change into
the extracted directory. Run `node --version` to check that Node.js is 22 or
newer. The commands below work on all three platforms.

1. Run the offline example. It shows how Somnia preserves a durable preference, keeps a one-off instruction scoped to its task, and records the supporting quote. It uses synthetic data and a local model fixture.

   ```sh
   node examples/quickstart.mjs
   ```

2. See which clients Somnia detects, then preview the configuration files for one installation target. The commands below use Codex as an example.

   ```sh
   node bin/somnia.mjs doctor
   node bin/somnia.mjs install --host codex --dry-run
   ```

3. Install for that client. Reopen the client and check that its MCP tools include Somnia’s `memory` tool.

   ```sh
   node bin/somnia.mjs install --host codex
   ```

4. Open the local Dream Journal to review entries, sources, and snapshots. The Journal lets you choose whether to share an individual entry.

   ```sh
   node bin/somnia.mjs ui --lang en
   ```

Add `--hooks` to both the installation preview and the installation command for Claude Code or Codex if you want automatic capture of eligible user prompts and relevant memory at prompt time. In Codex, review and trust the hooks in the client before they can run. To remove the Codex integration and keep the local memory files, run `node bin/somnia.mjs uninstall --host codex`.

Use `--workspace "<absolute path>"` on the preview and install commands to bind MCP to a project. Hooks use the workspace reported by their client. A user-wide MCP connection does not read those project-scoped entries. In the Dream Journal, **Share this memory** shares the summary with other clients in the same workspace, and **Stop sharing** revokes access. The local CLI also supports `share <id>` and `unshare <id>`.

The preview keeps prior memory files on disk. Older entries with no recorded client ownership remain visible in the local journal and are excluded from client-bound recall until you review and explicitly share the desired entries. Keep the stable DSH bundle for everyday use while testing the preview on a separate store.

The included launchers also offer a menu to choose one installation target. On
Windows, run `.\install-windows.cmd` in PowerShell. On macOS, run
`bash install-macos.command`. On Linux, run `bash install.sh`. Use the
`--dry-run` command above to see the configuration paths first. Targets that
cover related installed clients, such as Gemini CLI and Antigravity, can list
more than one configuration file.

### What each client gets

The new integrations are a preview. Configuration and adapter tests use local fixtures. Live activation, capture, context delivery, and visual behavior in the third-party clients below have not been verified end to end.

| Client | Preview integration | Sleep indicator |
| --- | --- | --- |
| **DeepSeek Harness** (`dsh`) | Local plugin with its own capture, recall, and idle consolidation. Enable the bundle in the Harness Plugin Manager. | Conversation-tail whale and shimmer through the existing Harness adapter. |
| **Claude Code** (`claude`) | Local MCP. Optional hooks for capturing qualifying user prompts and adding relevant scoped memory. Claude Desktop registration provides the local MCP tool. | The preview does not install an in-app Clawd animation. |
| **Codex** (`codex`) | Local MCP. Optional trusted hooks for capturing qualifying user prompts and adding relevant scoped memory. | The CLI footer provider requires separate selection in a compatible Codex build. The installer does not enable it. |
| **Gemini CLI / Google Antigravity** (`gemini`) | Local MCP. | The preview does not enable a hook or terminal animation for these clients. |
| **Cursor / Windsurf** (`cursor` / `windsurf`) | Local MCP. | No client indicator is installed. |
| **Gemini, Claude, ChatGPT, and DeepSeek on the web** | [Load the unpacked Chrome / Edge extension](packages/web-sleep/README.md) separately. | An idle overlay based on the webpage’s visible state. It shows no memory or consolidation status. |

Local MCP gives a client the `memory` tool to save, search, and review entries. MCP installs start in local mode with no remote model provider or automatic background model calls. Entries are private to their host by default. To make an entry available to another client, share it explicitly in the Dream Journal. Project-scoped recall still requires a matching workspace, and the receiving client gets the shared memory entry without its raw conversation evidence. The Journal is also where you review or turn off sharing.

[Offline indicator example](examples/sleep-indicator.html)

## LoCoMo pilot with the DeepSeek API

This exploratory run used the Gemini-prepared Somnia v1.2.0 pre-release candidate.
The consolidation prompt included examples that overlapped with the benchmark
questions and was used only in the Somnia arm. The archived runner could also
accept a fallback window after another window succeeded. These results are
unsuitable for comparative accuracy claims about Somnia or the corrected candidate.

| Context supplied to `deepseek-flash` | QA exact match | Stemmed Token F1 | Mean QA tokens / question | Mean end-to-end tokens / question |
| --- | ---: | ---: | ---: | ---: |
| No memory | 0/12 (0.0%) | 0.0000 | 49 | 49 |
| Append-only full transcript | 4/12 (33.3%) | 0.5081 | 25,399 | 25,399 |
| Somnia pre-release candidate (consolidated memory + retrieved excerpts) | 5/12 (41.7%) | 0.4753 | 1,566 | 9,246 |

The pilot covered 12 questions across three conversations. Of the 45 requests,
nine were consolidation calls. Including those calls, the candidate used 63.6%
fewer tokens than the full-transcript arm in this run. [Candidate aggregate report](eval/results/deepseek-locomo-pilot-v1.2.0-candidate.json)

The earlier v1.0.5 pilot used the same question selection with one consolidation
call per conversation. Its Somnia arm averaged 2,004 end-to-end tokens per
question, compared with 9,246 for the three-window candidate run. [v1.0.5 aggregate report](eval/results/deepseek-locomo-pilot.json)

After fetching LoCoMo, `node eval/deepseek-pilot.mjs` estimates the request budget
offline. With `DEEPSEEK_API_KEY` set, `node eval/deepseek-pilot.mjs --run --max-usd 0.60`
starts a new paid pilot with the corrected runner. The command aborts if a
consolidation window falls back and prints aggregates by default.

## Offline LoCoMo evidence retrieval

`node eval/fetch-datasets.mjs` prints the download instructions for the pinned
LoCoMo corpus. After downloading it, run `node eval/locomo-evidence.mjs` to compare
recent turns, standalone BM25, and Somnia episode recall on the same questions.
Each ranking gets up to 10 excerpts and 2,000 UTF-8 bytes. The evaluator checks
exact annotated turn IDs. It scored 1,527 questions with verifiable evidence across
10 conversations.

| Ranking in the candidate checkout | At least one gold turn | All gold turns | Mean context bytes |
| --- | ---: | ---: | ---: |
| Recent turns | 17/1,527 | 14/1,527 | 1,599 |
| Standalone BM25 | 1,079/1,527 | 881/1,527 | 1,725 |
| Somnia episode recall | 1,163/1,527 | 966/1,527 | 1,754 |

With the same limits, Somnia episode recall in the earlier checkout hit at least
one gold turn on 930 questions and all gold turns on 763. The tokenizer changed
for both standalone BM25 and Somnia episode recall, so this check measures the
combined changes in retrieval. [Candidate report](eval/results/locomo-evidence-candidate.json) · [Historical report](eval/results/locomo-evidence-offline.json)

## What a nap does (Sleep-Time Compute)

1. **Surprise-Gated & Stratified Replay** — strips timestamp headers before scoring salience, preserves turns across all sessions without early-window truncation, and gates background `idle` consolidation via token-containment *surprise* (`surpriseOf`, inspired by Google `Titans` & Zhang `arXiv:2605.12978`) so trivial chatter or already-stored facts spend zero LLM tokens.
2. **Sleep-Time Precomputation & Consolidation** — converts relative dates (`"yesterday"`, `"4 years ago"`) into explicit calendar dates, synthesizes same-entity multi-episode facts, precomputes search `cues` (synonyms, hypernyms, aliases) for zero-embedding recall, distills `feedback` guardrails & `procedures`, and verifies verbatim source quotes.
3. **Dream Rehearsal Gate, Downscale & Freshness** — runs deterministic Pre- vs. Post-Dream synthetic rehearsal (`rehearseConsolidation`, inspired by Google Research `SLEEP` `arXiv:2606.03979` & Anthropic `Dreams`) to seed omitted quote anchors into `cues` and revert destructive `UPDATE` operations that erase concrete facts without a change cue; unused entries fade via Ebbinghaus retention, and dynamic entries older than 24h carry `[verified YYYY-MM-DD]` stamps.
4. **Archive & Cross-Agent Rule Sync** — rotates restorable snapshots and writes human-readable `MEMORY.md` mirrors. From the project directory, explicitly sync the project's rules into `AGENTS.md` or `CLAUDE.md` with `node bin/somnia.mjs sync-rules --scope my-project --out AGENTS.md`.

The DeepSeek Harness adapter runs consolidation in the background and can
interrupt it when a new task starts. Pending episodes remain available for
later attempts.

```
day  ──►  episodes.jsonl        (fast, 30-day replay window, never injected)
             │
        nap  ▼
        replay → consolidate → downscale → archive
             │              │
             ▼              ▼
        memory.json     snapshots/ + dream-report.md
        (slow, injected, foreground / background)
```

## DeepSeek Harness adapter

In DSH's **Plugins** page, [install the local bundle](docs/install-dsh.md)
from this repository's `packages/dsh-memory` directory. Verify that its
`memory` plugin is enabled. Memory lives in `~/.dsh/memory/`:

| File | Purpose |
| --- | --- |
| `episodes.jsonl` | redacted recent episodes (30-day replay window, capped at 5,000 during consolidation) |
| `memory.json` | long-term entries available for session context |
| `snapshots/` | restorable history of memory changes |
| `dreams/YYYY-MM-DD.md` | human-readable dream report |
| `dream-journal.json` | current or most recent consolidation phase |

The `memory` tool includes these actions:

```
memory save | search | list | hide | show | forget
memory dream | wash | state | config | snapshots | restore
```

## Why not just append?

Append-only memory rots. Entries duplicate, contradict each other, keep stale
plans alive, and never forget. Every conversation makes the store a little
worse.

Somnia stores the scope and source of a memory so you can see where it applies
and what prompted it. The [design notes](docs/adoption/memory.md) document the
related projects and published designs that informed it.

## Design principles

- **Task first.** A user message always outranks a dream.
- **Record scope.** A one-off instruction can stay in the notes for its task.
- **Keep a review trail.** Sources, reports, and `restore` let you inspect
  memory changes and recover earlier entries.
- **Keep the store on disk.** When DSH uses a remote provider for
  consolidation, selected excerpts and memory entries go to that provider.
- **Redact common sensitive patterns.** The filter covers common credentials,
  emails, and card numbers. Treat the store and its archives as sensitive.

## Review without the UI

```bash
node bin/somnia.mjs state
node bin/somnia.mjs list --status foreground
node bin/somnia.mjs search "间距"
node bin/somnia.mjs snapshots
node bin/somnia.mjs restore 2026-11-17T...
node bin/somnia.mjs report
node bin/somnia.mjs sync-rules --scope my-project --out AGENTS.md
```

Point the CLI at the store used by the adapter to audit a dream, hide an entry,
or roll back a snapshot without opening the app. `npm test` runs the
core, mock DSH host, publication safety, and end-to-end memory tests offline.

## Development and release verification

The [held-out pilot instructions](eval/heldout-pilot.md) include an offline
request estimate and a matched-context comparison protocol for plain BM25,
Somnia retrieval, and Somnia with consolidation.

Use Node.js 22 or newer. Set `git config core.hooksPath .githooks` in the
checkout to validate staged Git objects and the complete outbound commit range.
New or changed media and other binary files require a separate privacy review.
Run `node scripts/verify-release.mjs` to verify all five package archives (`@somnia/core`, `dsh-plugin-sleep-memory`, `@somnia/mcp`, `claude-plugin-sleep-memory`, `gemini-plugin-sleep-memory`) locally.
The GitHub verification workflow starts only when dispatched and does not
publish packages automatically.

The DSH plugin installs as a plain directory, so `packages/dsh-memory` carries
its own copy of the core files (`core.js`, `consolidate.js`, `file-memory.js`).
`packages/core/src` is the source of truth: edit it there, then run
`npm run sync-core`. `npm test` fails if the copies drift.

## Why "sleep"?

The name comes from an analogy with replay and consolidation during sleep.
In Somnia, a dream is a background round of selecting episodes, applying
memory updates, and writing a report you can review.

## Other agents

**`@somnia/core`** provides the host-independent memory engine. It takes a
storage directory and a `generate()` function. **`@somnia/mcp`** exposes memory
tools to compatible local clients. The DeepSeek Harness adapter connects the
core to the Harness lifecycle and interface.

To port, implement the six hooks in [docs/porting.md](docs/porting.md) and reuse
`packages/core/src/somnia.js`. The DSH adapter in `packages/dsh-memory/index.js` is
the reference implementation.

## Current design and how to verify it

The engine applies `ADD / UPDATE / DELETE / NOOP` operations. An added entry needs
a scope object and traceable evidence. Somnia can demote a one-off decision to
`notes` and can mark an older claim as superseded when a newer claim concerns
the same subject and scope. See the [design and attribution notes](docs/adoption/memory.md).

The machine store is `memory.json`; it is mirrored to a Claude-style `memory/MEMORY.md` index
plus one markdown file per entry. **Editing a file is authoritative** — the next load takes the
file over the JSON.

Run the verification suites (no dataset download needed):

```sh
node packages/core/test/units.mjs
node packages/dsh-memory/test-adapter.mjs
node eval/adoption-eval.mjs
node eval/integration-eval.mjs
node eval/file-sync-eval.mjs
node eval/fetch-datasets.mjs   # tells you how to fetch LoCoMo / LongMemEval-S
```

The evaluation scripts measure behaviors such as retrieval, source validation
and restoration. Long-running conversations and the effect of memory on final
answers still need broader evaluation.

## License

MIT. See [LICENSE](LICENSE).
