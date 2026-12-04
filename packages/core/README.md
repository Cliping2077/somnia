# @somnia/core

Host-agnostic sleep-stage memory engine. Zero runtime dependencies, no Cordis, no DSH, no network.

```js
import { createSomnia } from '@somnia/core'

const somnia = createSomnia({
  dir: './.somnia', // episodes.jsonl, memory.json, memory/MEMORY.md, snapshots/, dreams/
  generate: async ({ system, user, maxTokens, signal }) => {
    // one JSON completion from your model; return string or { text, usage }
  },
})

somnia.capture('session-1', '以后审稿默认用深色模式') // redacted episodic buffer
await somnia.dream('manual')                          // replay -> consolidate -> rehearse -> downscale
const promptBlock = somnia.injectText('draft review') // context-ranked system prompt block
const recalled = somnia.retrieve('审稿 配色', 8, { contextWindow: 1 })
somnia.syncRules({ file: 'AGENTS.md', scope: 'my-project' }) // idempotent scoped rule sync
```

The host owns three hooks: capturing user turns (`capture`), scheduling idle naps (`dream('idle')` / `interruptDream()`), and invoking its LLM (`generate`). Everything else — header-stripped salience, `Titans`-style surprise gating (`surpriseOf`), scoped `ADD/UPDATE/DELETE/NOOP` consolidation, `SLEEP`-style rehearsal verification (`rehearseConsolidation`), Ebbinghaus downscaling, bidirectional `MEMORY.md` mirrors, restorable snapshots, IDF-weighted stemmed BM25+ retrieval, and all 19 `action()` operations — lives in `@somnia/core`.

Smoke test: `node packages/core/test/smoke.mjs`.
