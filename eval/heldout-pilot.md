# Held-out LoCoMo pilot

Fetch the pinned LoCoMo data using the instructions from `node eval/fetch-datasets.mjs`. From the repository root, estimate the run offline.

```sh
node eval/deepseek-pilot.mjs --heldout --ablate
```

The pilot selects the first scorable question in each of categories 1–4 from `conv-41`, `conv-42`, and `conv-44`. The archived DeepSeek pilots used `conv-26`, `conv-43`, and `conv-50`. This split measures performance on different conversations from the archived pilots. The corpus has previously been used to develop retrieval, so it does not establish a split independent of all tuning.

The three retrieval arms share a limit of 10 passages and 2,000 UTF-8 bytes per question. `bm25Only` ranks raw excerpts with the shared BM25 scorer. `somniaRetrievalOnly` uses Somnia’s ranking on an independent store of the same excerpts. `somnia` adds verified, model-consolidated memories to the ranking and charges all consolidation input and output tokens to that arm. `noMemory` and `appendOnly` provide zero-context and full-transcript references. All arms use the same question, answer prompt, and scoring. Consolidation receives conversation excerpts and existing memory. The runner uses the gold answer during scoring.

A paid run requires `DEEPSEEK_API_KEY`, `--run`, and an explicit `--max-usd` at least as large as the offline plan’s conservative estimate. The offline plan simulates empty dream outputs, and real consolidation requests can be larger once the store contains memories. The runner checks each request against the spending limit and aborts on failed consolidation. Reports include exact match, stemmed token F1, and measured input and output tokens. The USD field estimates uncached cost from those token counts. Aggregates are printed by default. `--details` adds the question, gold answer, and each arm’s answer.
