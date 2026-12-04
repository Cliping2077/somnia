# Porting Somnia to another agent

Somnia's algorithms are host-agnostic and live in `@somnia/core` (`packages/core/src/somnia.js`).
The DeepSeek Harness plugin (`packages/dsh-memory/index.js`) is a ~240-line reference adapter.
If your host can wire the six hooks below, the entire sleep-consolidation and retrieval engine works unchanged.

## What `@somnia/core` provides out of the box

| Capability | Core API | Host assumptions |
|---|---|---|
| Redacted episodic buffer & archive (30d active TTL) | `somnia.capture(sessionId, text, { id })` | local directory |
| Surprise-gated idle consolidation + `SLEEP` rehearsal gate | `await somnia.dream('idle' \| 'manual' \| 'wash')` | one `generate()` callback |
| Foreground task preemption | `somnia.interruptDream()` + `AbortSignal` | event hook on user input |
| Context-ranked prompt block (`<= 2,400` chars) | `somnia.injectText(context)` | system-prompt slot |
| Hybrid stemmed BM25+ & turn-pair retrieval | `somnia.retrieve(query, limit, { contextWindow })` | none (optional sync `embed`) |
| Cross-agent `AGENTS.md` / `CLAUDE.md` rule projection | `somnia.syncRules({ file, scope })` | local filesystem |
| Full 19-action tool dispatcher | `await somnia.action(args)` | optional tool registry |

## Reference wiring (`createSomnia`)

```js
import { createSomnia } from '@somnia/core'

const somnia = createSomnia({
  dir: storageDir,
  embed: optionalSyncEmbedFn,
  generate: async ({ system, user, maxTokens, signal }) => {
    // Call your host's configured LLM and return raw JSON text (or { text, usage })
    return callHostModel({ system, user, maxTokens, signal })
  },
})
```

## DeepSeek Harness hook mapping (`packages/dsh-memory/index.js`)

| Responsibility | DeepSeek Harness hook | Core call |
|---|---|---|
| Capture user messages (chunked if >600 chars) | `ctx.on('session/event', ...)` (`user/message`) | `somnia.capture(sessionId, chunk)` |
| Schedule idle nap when all agents are idle | `ctx.on('agent/status', ...)` | `somnia.setState('asleep')` + timer -> `somnia.dream('idle')` |
| Preempt in-flight nap on user activity | `ctx.on('agent/inbox/inserted', ...)` | `somnia.interruptDream()` + `somnia.setState('awake')` |
| Inject scoped & query-ranked memories | `ctx.systemPrompt.section({ name: 'memory:index', ... })` | `somnia.injectText(workspaceAndQueryContext)` |
| Expose 19-action memory tool | `ctx.tools.register({ name: 'memory', ... })` | `await somnia.action(args)` |

## Porting checklist

1. Instantiate `createSomnia({ dir, generate })` pointing at a user-private directory (`0700`).
2. Feed user turns into `somnia.capture(sessionId, text)` (splitting turns `> 600` chars into `<= 550`-char chunks).
3. Start an idle timer when no agent turn is running (respecting a cooldown such as 6 hours) and invoke `await somnia.dream('idle')`.
4. Call `somnia.interruptDream()` immediately when a new user message arrives so foreground work never waits on background consolidation.
5. Pass both the active workspace path and latest user query into `somnia.injectText(context)` inside your system prompt builder.
6. Register the `memory` tool forwarding to `await somnia.action(args)` so the agent can `recall`, `save`, `edit`, `source`, or `restore`. Rule-file sync is a separate, explicitly scoped operation for local callers.
