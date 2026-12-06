# Memory design

> **Status note.** Sections below that describe a whole-store LLM rewrite and the benchmark table
> are superseded by the operation-based pipeline: see `docs/adoption/memory.md` for the current
> data model (`scope`, `source`, validity), the write ops, and the failure-mode evaluation. The
> rewrite design is kept only as history.
Status: experimental. This is not a brain model and must not be marketed as one.

## Goal

Keep episodic evidence, derive a slow semantic view, retrieve per task, and let retrieval
reinforce what is used. A single nightly rewrite is not allowed to be the only memory.

## Architecture

```
session events -> episodes.jsonl (append-only, active 30d)
                    |                    \
                    |                     -> episodes-archive.jsonl (never deleted)
                    v
              dream: interleaved replay (new + sampled old)
                    v
              memory.json (derived semantic cache; rebuildable)
                    v
              injection: pinned + identity/preferences verbatim
              recall: lexical top-k over entries + active + archive episodes
```

Key properties:

- **Append-only episodic store.** `trimEpisodes` moves old episodes to
  `episodes-archive.jsonl`; it never drops them. `recall` searches both stores.
- **Derived semantic cache.** `memory.json` is a cache; a failed dream falls back without
  wiping it, and snapshots are written before rewrites.
- **Pinned anchors.** Pinned entries survive rewrites, downscale, save-time trimming, and
  are injected verbatim.
- **Interleaved replay.** A dream replays new salient episodes plus an evenly sampled set of
  older episodes, but only when new episodes exist.
- **Forgetting curve.** `retentionOf` is an Ebbinghaus-style score based on age, uses,
  confidence, and pinning; low-retention entries are demoted or dropped, pinned ones never.
- **Reconsolidation.** `recall` increments `uses` and `lastUsedAt` for retrieved entries.
- **Knowledge update.** Factual entries may carry a `subject`; retrieval marks older same-subject
  values `superseded` while keeping their provenance. Without an explicit subject, a lexical
  content-overlap heuristic (Jaccard over words + CJK unigrams, threshold 0.5) clusters same-fact
  versions. This is latest-wins with provenance, not free-text entity linking.
- **Temporal ordering.** `retrieve` returns a `timeline` of matched episodes sorted by time,
  so order-of-events questions can be answered from provenance.
- **Local semantic recall (optional, opt-in).** `createSomnia({ semantic })` takes a provider with a synchronous `vectorOf(text)`; Somnia's own provider (`packages/core/src/semantic.js`, enabled by `somnia semantic on`) uses a local static embedding model and adds a similarity bonus to keyword scores. See [semantic-recall.md](semantic-recall.md).
- **Embedding (optional).** `createSomnia({ embed })` accepts a synchronous `text -> number[]`
  function; capture stores the vector and `retrieve` blends cosine similarity with lexical/BM25.
  The DSH adapter passes through `config.embed`. DeepSeek's API has no embeddings endpoint
  (multiple provider docs confirm), DSH exposes no embeddings service, and the bundled runtime
  has no local embedding model, so a real embedding source is external. Example (OpenAI-compatible):

```js
// any OpenAI-compatible /embeddings endpoint (OpenAI, Ollama, ONNX server, ...)
const embed = async (text) => {
  const res = await fetch(EMBED_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ input: text, model: 'text-embedding-3-small' }),
  })
  const json = await res.json()
  return json.data[0].embedding
}
```

The interface is synchronous in the core, so wrap an async provider before passing it in.

## Literature mapping

| Design choice | Source |
|---|---|
| Two systems, interleaved replay, avoid catastrophic interference | McClelland, McNaughton & O'Reilly 1995, *Psychol Rev* — [PubMed 7624455](https://pubmed.ncbi.nlm.nih.gov/7624455/) |
| Sleep replay / systems consolidation | Brodt et al. 2023, *Neuron* — [PubMed 37023710](https://pubmed.ncbi.nlm.nih.gov/37023710/) |
| Synaptic downscaling preserves salient traces | Tononi & Cirelli 2014, *Neuron* — [PubMed 24411729](https://pubmed.ncbi.nlm.nih.gov/24411729/) |
| Virtual context / tiered memory, interrupts | Packer et al. 2023, MemGPT — [arXiv:2310.08560](https://arxiv.org/abs/2310.08560) |
| Ebbinghaus forgetting curve, memory updating | Zhong et al. 2023, MemoryBank — [arXiv:2305.10250](https://arxiv.org/abs/2305.10250) |
| Saved memories + reference chat history, user controls | OpenAI, [Memory and new controls for ChatGPT](https://openai.com/index/memory-and-new-controls-for-chatgpt/) |
| "Memories" from past chats, user controls | Google, [Gemini personalisation](https://blog.google/company-news/inside-google/around-the-globe/google-europe/united-kingdom/gemini-launches-new-personalisation-features-in-the-uk/) |

## Alignment with OpenAI / Gemini (public behaviour only)

| Capability | OpenAI (public) | Gemini (public) | Somnia |
|---|---|---|---|
| Explicit saved memories | yes | yes ("Memories") | yes, entries with pin |
| Reference past conversations | yes | yes | yes, append-only episodes + recall |
| User view/delete | yes | yes | list/forget |
| Per-task retrieval | yes (history reference) | yes | `recall` lexical top-k; not wired to every turn yet |
| Provenance | not public | not public | `source` + episode timestamps |
| Forgetting/decay | not public | not public | Ebbinghaus-style `retentionOf` |
| Internal mechanism claims | not public | not public | explicitly not claimed |

## Reference selection (timeliness and self-review)

Selection rule: use 2023–2026 work for system design and 1995/2014 classics only for the
mechanistic claims they established. Reviews are used for synthesis, primary papers for
specific mechanisms. No claim here depends on a single blog post.

Additional recent references reviewed:

- A-MEM: agentic, Zettelkasten-style memory with note linking and evolution — [arXiv:2502.12110](https://arxiv.org/abs/2502.12110)
- Mem0: production-oriented extract/update memory pipeline — [arXiv:2504.19413](https://arxiv.org/abs/2504.19413)
- LongMemEval: five long-term memory abilities, including knowledge update and abstention — [ICLR 2025 / arXiv:2410.10813](https://arxiv.org/abs/2410.10813)
- Survey: memory forms, functions and dynamics in the agent era — [arXiv:2512.13564](https://arxiv.org/abs/2512.13564)
- Survey: mechanisms, evaluation and evolution of LLM memory — [arXiv:2509.18868](https://arxiv.org/abs/2509.18868)

Self-review limits: these are public abstracts/pages, not full reproductions; no claim is made
that Somnia matches their reported scores. The LoCoMo protocol below is retrieval-only and
uses a different metric from published QA accuracy.

## Matched-budget LoCoMo evidence retrieval

The offline check uses the same 1,527 questions with verifiable evidence from
all 10 conversations for each ranking. It allows up to 10 excerpts and 2,000
UTF-8 bytes per question. A hit requires the exact annotated evidence `dia_id`.
The report counts questions with any and all gold turns and lists the exclusions.

| Ranking in the candidate checkout | At least one gold turn | All gold turns | Mean context bytes |
|---|---:|---:|---:|
| Recent turns | 17/1,527 | 14/1,527 | 1,599 |
| Standalone BM25 | 1,079/1,527 | 881/1,527 | 1,725 |
| Somnia episode recall | 1,163/1,527 | 966/1,527 | 1,754 |

The earlier checkout used the same dataset, limits and evaluator. Somnia
retrieved at least one gold turn on 930 questions and all gold turns on 763.
For category 1, complete coverage was 19 of 278 questions in the earlier
checkout and 51 of 278 in the candidate. Changes to the tokenizer affect both
BM25 and Somnia, so this comparison captures the combined retrieval changes.
[Candidate report](../eval/results/locomo-evidence-candidate.json) · [Historical report](../eval/results/locomo-evidence-offline.json)

After downloading the pinned corpus using the instructions printed by
`node eval/fetch-datasets.mjs`, run `node eval/locomo-evidence.mjs`. The evaluator
measures passage retrieval. The archived DeepSeek pilot separately records model
answers from a pre-release prompt with examples that overlapped its selected
questions, which makes its accuracy unsuitable for comparing systems.
[Archived candidate pilot](../eval/results/deepseek-locomo-pilot-v1.2.0-candidate.json)

Invisible injection & recall: the adapter injects pinned, profile (`identity`/`preferences`/`feedback`),
and context-ranked summary entries via the hidden `systemPrompt` section (`memory:index`) and exposes
on-demand `recall` (with optional `contextWindow`) through the `memory` tool—never prepending visible
user-role bubbles into `agent/pre-step` (guarded by regression test in `test-adapter.mjs`).

## Reproducible evaluation

`npm test` runs the offline verification suite without the benchmark datasets.
The exact turn-ID evaluator above takes the downloaded `eval/locomo10.json`.
After obtaining LongMemEval-S, run `node eval/longmemeval-eval.mjs 500 10` to
measure **session-level retrieval recall**. The script maps the top 10 retrieved
episodes to sessions and checks whether at least one session ID matches the
labeled `answer_session_ids`.

## Self-review (known gaps)

- P0: none found in the current code paths under test; no claim of end-to-end QA accuracy is made.
- P1: retrieval defaults to lexical + BM25 (no bundled embedding model), so paraphrase and
  synonym recall is weak unless an `embed` function is provided; `subject`-based knowledge
  update needs the model to emit `subject`, not free-text entity linking.
- P1: per-step `agent/pre-step` injection is unit-tested (handler + guard + capture), but a live
  turn with a real memory hit has not been observed end-to-end.
- P2: `estimateCostCny` models flash off-peak pricing only; O(n) retrieval over the full
  episode pool is unindexed.

Verification matrix: capture (`session/event` → episode) unit-tested; per-step injection
(handler + superseded filter + guard) unit-tested; pinned survival, knowledge update, temporal
ordering, abstention, and LoCoMo retrieval measured. Not verified: a real embedding model, a
live turn, LongMemEval.

## Non-claims

- Not "close to the human brain"; the mapping is an engineering analogy.
- Not internal alignment with OpenAI or Gemini; only public behaviour is compared.
- No embedding retrieval yet; `recall` is lexical (CJK bigrams + word overlap).
- No formal benchmark results yet; `eval/memory-eval.mjs` is a smoke evaluation.

## Evaluation

Run:

```
node eval/memory-eval.mjs
```

It checks: pinned survival across a dream, retrieval over entries/episodes, reinforcement,
and fallback behaviour. This is a regression check, not a research benchmark.
