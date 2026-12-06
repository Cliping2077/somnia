# Consolidation cost / 整理记忆的开销

When Somnia consolidates with a model, most of the tokens go into the consolidation requests, not into the
memory text that is later put in front of the agent. This page explains what this branch changes to make
those requests smaller, what each setting does, and what we measured. 中文见下方。

## What changed

- **Larger batches, fewer requests.** One consolidation sends up to 120 new excerpts (was 60) and up to
  30,000 characters of them (was 18,000). The instructions and the existing memories are sent once per
  request, so fewer requests means that fixed part is paid fewer times. The model may now return up to
  40 operations per request (was 20), so a larger batch is not cut short.
- **Shorter instructions.** The consolidation instructions were rewritten to about half their length.
  The rules are the same: dated facts, replay, merging, scope, preferences, verbatim quotes, no
  credentials, update/delete/noop.
- **Compact request.** Same JSON shape as before. Long ids (such as UUIDs) are sent as short aliases
  (`E1`, `M1`, …) and mapped back before anything is written; a conversation date stamp that repeats is
  sent once; the capture time is sent only when it changes; an excerpt repeated verbatim at the same date
  is sent once; long runs of pasted log or stack-trace lines are shortened to `[…]` in the request. The
  stored excerpts are not changed, and quotes are still checked against the stored text.
- **Triage before the model.** Excerpts that cannot hold a durable fact are left out of the request:
  messages made only of stock small talk ("Thanks!", "Bye!", "You too, take care!") and pasted tool output
  with almost no prose. Anything that looks like an instruction or a correction ("remember…", "that's
  wrong…") is always kept. Left-out excerpts stay stored and searchable.
- **Idle batching.** A background (idle) consolidation with fewer than 30 new excerpts and under 6,000
  characters waits for more, so the fixed part of the request is shared by more excerpts. It goes ahead
  right away when an instruction or correction is pending, when the oldest waiting excerpt is 6 hours old,
  or when you start one yourself (the consolidate button in `somnia ui`, or the memory tool's `dream` action). While excerpts wait,
  they are already searchable; only the consolidated memories arrive later. The existing surprise gate
  still runs first and settles low-surprise chatter without a model call.
- **Optional consolidation model.** Off by default; nothing changes unless you set it.
  - `somnia mcp --provider env` / `somnia ui --provider env`: `SOMNIA_CONSOLIDATION_MODEL` picks the
    model for consolidation requests. If it is unset, `SOMNIA_MODEL` is used, then the provider default
    (for example `deepseek-chat`), as before.
  - `--sampling`: when `SOMNIA_CONSOLIDATION_MODEL` is set, Somnia sends it as a model hint
    (`modelPreferences.hints`). The MCP client decides which model to use and may ignore the hint.
  - DSH plugin: the `consolidationModel` option, either `"provider/model"` or
    `{ "provider": "…", "model": "…" }`. Unset or invalid means the agent's default model, as before.

## What we measured

LoCoMo held-out set used by `eval/deepseek-pilot.mjs --heldout` (conversations conv-41, conv-42 and
conv-44: 1,967 turns, 436 gold evidence turns, 12 questions). Both runs used the same script
(`--ablate --judge --arms somnia`), DeepSeek `deepseek-chat`, on the same day. 1.3.3 consolidates every 60
turns; this branch every 120.

| | 1.3.3 | this branch |
|---|---|---|
| Consolidation requests | 35 | 18 |
| Consolidation input tokens | 342,157 | 152,279 |
| Consolidation output tokens | 56,360 | 43,693 |
| End-to-end tokens per question | 33,750 | 16,851 |
| LLM-judge correct (12 questions) | 7 | 7 |
| Exact match / token F1 | 2 / 0.308 | 1 / 0.275 |
| Active memories after consolidation | 341 | 293 |
| Gold evidence turns cited by a memory | 349 / 436 | 315 / 436 |
| Evidence turns of the 12 questions cited by a memory | 14 / 24 | 12 / 24 |

What this does and does not show:

- Consolidation tokens dropped by about half on this set.
- Answer quality on 12 questions was the same by the judge; 12 questions is a very small sample and
  cannot show small differences. The exact-match difference comes from wording ("Around 2019." vs "2019").
- Fewer memories were written, and fewer gold evidence turns ended up cited by a memory (72% vs 80%).
  Answers here are built from retrieved excerpts first and memories second, which is likely why the judge
  score did not move; a setup that relies more on consolidated memories could notice the difference.
- LoCoMo is casual chat. Triage only flagged 4 of 1,967 turns there; the noise stripping is meant for
  coding sessions with pasted logs, which this set does not measure.

Offline, with a local stand-in model and the DeepSeek tokenizer (`eval/consolidation-cost.mjs`), the
consolidation input on the same set went from 368,923 to 170,426 tokens when consolidating at each batch
limit, and from 850,993 to 415,220 tokens when consolidating at the end of each session.

---

## 中文

用模型整理记忆时，大部分 token 花在整理请求上，而不是最后交给助手的那几百个 token 的记忆文本。这个分支让整理请求变小，下面说明改了什么、每个设置做什么，以及我们测到的结果。

### 改了什么

- **一次整理更多片段，请求更少。** 一次整理最多发送 120 条新片段（原来 60 条），最多 30,000 字符（原来 18,000）。说明文字和现有记忆每次请求都要发一遍，请求次数少了，这部分固定开销也就少付几次。模型每次最多可以返回 40 个操作（原来 20 个），批次变大也不会被截断。
- **更短的说明文字。** 整理用的说明文字缩短到大约一半，规则不变：带日期的事实、回放、合并、适用范围、偏好、原文引用、不记录密钥，以及更新/删除/不变。
- **更紧凑的请求。** JSON 结构不变。长 id（比如 UUID）用短别名（`E1`、`M1`……）发送，写入前换回真实 id；重复的对话日期只发一次；记录时间只在变化时发送；同一日期下逐字重复的片段只发一次；大段粘贴的日志或报错堆栈在请求里缩成 `[…]`。保存的原始片段不变，引用仍然对照原文校验。
- **发给模型之前先筛一遍。** 不可能包含长期事实的片段不放进请求：只有客套话的消息（"Thanks!"、"Bye!"、"You too, take care!"）以及几乎没有文字的工具输出。任何像指令或纠正的内容（"记住……"、"不对……"）一律保留。没放进请求的片段仍然保存、仍然能搜到。
- **空闲时攒够再整理。** 后台（空闲）整理时，如果新片段少于 30 条且不到 6,000 字符，就先等一等，让更多片段共用一次请求的固定开销。以下情况会立即整理：有待处理的指令或纠正、最早的片段已经等了 6 小时、或者你手动整理（`somnia ui` 里的整理按钮，或记忆工具的 `dream` 操作）。等待期间片段已经可以搜索，只是整理好的记忆晚一点出现。原有的"意外度"闸门仍然先运行，低意外度的闲聊不调用模型就处理掉。
- **可选的整理专用模型。** 默认关闭，不设置就和以前一样。
  - `somnia mcp --provider env` / `somnia ui --provider env`：`SOMNIA_CONSOLIDATION_MODEL` 指定整理用的模型；没设置时依次用 `SOMNIA_MODEL` 和服务商默认模型（比如 `deepseek-chat`），和以前一样。
  - `--sampling`：设置了 `SOMNIA_CONSOLIDATION_MODEL` 时，Somnia 会把它作为模型提示（`modelPreferences.hints`）发给 MCP 客户端。用哪个模型由客户端决定，客户端也可以忽略这个提示。
  - DSH 插件：`consolidationModel` 选项，写成 `"provider/model"` 或 `{ "provider": "…", "model": "…" }`。不设置或格式不对时，用助手的默认模型，和以前一样。

### 测量结果

数据是 `eval/deepseek-pilot.mjs --heldout` 用的 LoCoMo 留出集（conv-41、conv-42、conv-44：1,967 轮对话，436 条标注证据，12 道题）。两次运行用同一个脚本（`--ablate --judge --arms somnia`）、DeepSeek `deepseek-chat`，同一天运行。1.3.3 每 60 轮整理一次，这个分支每 120 轮一次。

| | 1.3.3 | 这个分支 |
|---|---|---|
| 整理请求次数 | 35 | 18 |
| 整理输入 token | 342,157 | 152,279 |
| 整理输出 token | 56,360 | 43,693 |
| 每道题端到端 token | 33,750 | 16,851 |
| LLM 评判答对（12 题） | 7 | 7 |
| 完全匹配 / token F1 | 2 / 0.308 | 1 / 0.275 |
| 整理后的有效记忆条数 | 341 | 293 |
| 被记忆引用的标注证据 | 349 / 436 | 315 / 436 |
| 12 道题的证据被记忆引用 | 14 / 24 | 12 / 24 |

这能说明什么、不能说明什么：

- 在这组数据上，整理用的 token 大约减少了一半。
- 12 道题按评判结果答对数相同；12 道题样本非常小，看不出细小差别。完全匹配的差别来自措辞（"Around 2019." 和 "2019"）。
- 写入的记忆更少，被记忆引用的标注证据也更少（72% 对 80%）。这里的回答先用检索到的原始片段、再用整理后的记忆，这可能是评判结果没变的原因；更依赖整理后记忆的用法可能会感觉到差别。
- LoCoMo 是日常闲聊。筛选在 1,967 轮里只标出了 4 轮；去除日志噪音是为带大段粘贴日志的编程会话准备的，这组数据测不到。

离线测量（本地模拟模型 + DeepSeek 分词器，`eval/consolidation-cost.mjs`）：在同一组数据上，按批次上限整理时，整理输入从 368,923 降到 170,426 token；按每段会话结束时整理，从 850,993 降到 415,220 token。
