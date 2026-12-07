# Consolidation cost / 整理记忆的开销

When Somnia consolidates with a model, most of the tokens go into the consolidation requests, not into the
memory text that is later put in front of the agent. This page explains what 1.3.4 changes to make those
requests smaller, what each setting does, and what we measured. 中文见下方。

## What changed in 1.3.4

The batch size is unchanged from 1.3.3: up to 60 new excerpts, 18,000 characters of them, and 20 operations
per consolidation. What changed is how much each request carries.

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
  or when you start one yourself (the consolidate button in `somnia ui`, or the memory tool's `dream`
  action). While excerpts wait, they are already searchable; only the consolidated memories arrive later.
  The existing surprise gate still runs first and settles low-surprise chatter without a model call.
- **Optional consolidation model.** Off by default; nothing changes unless you set it.
  - `somnia mcp --provider env` / `somnia ui --provider env`: `SOMNIA_CONSOLIDATION_MODEL` picks the
    model for consolidation requests. If it is unset, `SOMNIA_MODEL` is used, then the provider default
    (for example `deepseek-chat`), as before.
  - `--sampling`: when `SOMNIA_CONSOLIDATION_MODEL` is set, Somnia sends it as a model hint
    (`modelPreferences.hints`). The MCP client decides which model to use and may ignore the hint.
  - DSH plugin: the `consolidationModel` option, either `"provider/model"` or
    `{ "provider": "…", "model": "…" }`. Unset or invalid means the agent's default model, as before.
- **Fix.** A message starting with "Remember:" was treated as a speaker label, so the idle surprise gate
  could miss the instruction. It is now recognised.
- **UI.** The Dream Journal button reads "Consolidate with model" when a model is configured for the page
  and "Consolidate locally" when it is not (it said "Consolidate locally" in both cases before).

## What we measured

LoCoMo held-out set used by `eval/deepseek-pilot.mjs --heldout`: conversations conv-41, conv-42 and conv-44
(1,967 turns, 436 labeled evidence turns), 12 questions, an LLM judge. Both runs used the same script
(`--ablate --judge --arms somnia`) and the same DeepSeek model, on 6 December 2026. The 1.3.3 run was in an
off-peak window and the 1.3.4 run at peak price; token counts do not depend on that.

| | 1.3.3 | 1.3.4 |
|---|---|---|
| Consolidation requests | 35 | 35 |
| Consolidation input tokens | 342,157 | 237,036 (about 31% fewer) |
| Consolidation output tokens | 56,360 | 48,998 |
| End-to-end tokens per question | 33,750 | 24,371 |
| LLM-judge correct (12 questions) | 7 | 8 |
| Exact match / token F1 | 2 / 0.308 | 3 / 0.413 |
| Active memories after consolidation | 341 | 318 |
| Labeled evidence turns cited by a memory | 349 / 436 | 347 / 436 |
| Evidence turns of the 12 questions cited by a memory | 14 / 24 | 15 / 24 |

What this does and does not show:

- Consolidation input dropped by about a third and end-to-end tokens per question by about a quarter on
  this set. The number of requests did not change, because the batch size did not.
- Answer quality on 12 questions was the same or slightly higher by the judge (8 versus 7). One question
  accounts for the difference, and 12 questions are too few to show small differences in either direction.
- Evidence coverage is effectively unchanged (347 versus 349 of 436), but 318 memories were written instead
  of 341, so some consolidations produce fewer memories than before.
- We also tried 120 excerpts per request. It used about half the tokens of 1.3.3 but wrote fewer
  memories (293) and cited fewer evidence turns (315 of 436), so 1.3.4 keeps the 1.3.3 batch size.
- LoCoMo is casual chat. Triage flagged 4 of its 1,967 held-out turns, none of them labeled evidence. The noise
  shortening is meant for coding sessions with pasted logs, which this set does not measure.

Offline, with a local stand-in model and the DeepSeek tokenizer (`eval/consolidation-cost.mjs`), the
consolidation input on the same set went from 368,923 to 259,397 tokens when consolidating every 60 turns.
Those counts are estimates of the requests, not billed tokens.

---

## 中文

用模型整理记忆时，大部分 token 花在整理请求上，而不是最后交给助手的那几百个 token 的记忆文本。这一页说明 1.3.4 怎样让整理请求变小、每个设置做什么，以及我们测到的结果。

### 1.3.4 改了什么

批次大小和 1.3.3 一样：每次整理最多 60 条新片段、18,000 字符、20 个操作。改的是每个请求带的内容。

- **更短的说明文字。** 整理用的说明文字缩短到大约一半，规则不变：带日期的事实、回放、合并、适用范围、偏好、原文引用、不记录密钥，以及更新/删除/不变。
- **更紧凑的请求。** JSON 结构不变。长 id（比如 UUID）用短别名（`E1`、`M1`……）发送，写入前换回真实 id；重复的对话日期只发一次；记录时间只在变化时发送；同一日期下逐字重复的片段只发一次；大段粘贴的日志或报错堆栈在请求里缩成 `[…]`。保存的原始片段不变，引用仍然对照原文校验。
- **发给模型之前先筛一遍。** 不可能包含长期事实的片段不放进请求：只有客套话的消息（"Thanks!"、"Bye!"、"You too, take care!"）以及几乎没有文字的工具输出。任何像指令或纠正的内容（"记住……"、"不对……"）一律保留。没放进请求的片段仍然保存、仍然能搜到。
- **空闲时攒够再整理。** 后台（空闲）整理时，如果新片段少于 30 条且不到 6,000 字符，就先等一等，让更多片段共用一次请求的固定开销。以下情况会立即整理：有待处理的指令或纠正、最早的片段已经等了 6 小时、或者你手动整理（`somnia ui` 里的整理按钮，或记忆工具的 `dream` 操作）。等待期间片段已经可以搜索，只是整理好的记忆晚一点出现。原有的"意外度"闸门仍然先运行，低意外度的闲聊不调用模型就处理掉。
- **可选的整理专用模型。** 默认关闭，不设置就和以前一样。
  - `somnia mcp --provider env` / `somnia ui --provider env`：`SOMNIA_CONSOLIDATION_MODEL` 指定整理用的模型；没设置时依次用 `SOMNIA_MODEL` 和服务商默认模型（比如 `deepseek-chat`），和以前一样。
  - `--sampling`：设置了 `SOMNIA_CONSOLIDATION_MODEL` 时，Somnia 会把它作为模型提示（`modelPreferences.hints`）发给 MCP 客户端。用哪个模型由客户端决定，客户端也可以忽略这个提示。
  - DSH 插件：`consolidationModel` 选项，写成 `"provider/model"` 或 `{ "provider": "…", "model": "…" }`。不设置或格式不对时，用助手的默认模型，和以前一样。
- **修复。** 以 "Remember:" 开头的消息会被当成说话人标签，空闲时的意外度闸门因此可能漏看这条指令。现在能正确识别。
- **界面。** 梦境手账的按钮在为页面配置了模型时显示"用模型整理"，没有配置时显示"整理本地记忆"（以前两种情况都显示"整理本地记忆"）。

### 测量结果

数据是 `eval/deepseek-pilot.mjs --heldout` 用的 LoCoMo 留出集：conv-41、conv-42、conv-44（1,967 轮对话，436 条标注证据轮），12 道题，由大模型评判。两次运行用同一个脚本（`--ablate --judge --arms somnia`）、同一个 DeepSeek 模型，在 2026 年 12 月 6 日运行。1.3.3 那次在低谷时段，1.3.4 这次在高峰价时段，token 数量与时段无关。

| | 1.3.3 | 1.3.4 |
|---|---|---|
| 整理请求次数 | 35 | 35 |
| 整理输入 token | 342,157 | 237,036（约少 31%） |
| 整理输出 token | 56,360 | 48,998 |
| 每道题端到端 token | 33,750 | 24,371 |
| LLM 评判答对（12 题） | 7 | 8 |
| 完全匹配 / token F1 | 2 / 0.308 | 3 / 0.413 |
| 整理后的有效记忆条数 | 341 | 318 |
| 被记忆引用的标注证据轮 | 349 / 436 | 347 / 436 |
| 12 道题的证据被记忆引用 | 14 / 24 | 15 / 24 |

这能说明什么、不能说明什么：

- 在这组数据上，整理输入少了约三分之一，每道题的端到端 token 少了约四分之一。请求次数没变，因为批次大小没变。
- 12 道题按评判结果答对数持平或略高（8 对 7）。差别只来自一道题；12 道题太少，无论哪个方向的小差别都看不出来。
- 证据覆盖基本不变（436 条中 347 条对 349 条），但写入的记忆是 318 条而不是 341 条，说明有些整理产出的记忆比以前少。
- 我们也试过每次 120 条。它的 token 约为 1.3.3 的一半，但写入的记忆更少（293 条），被引用的标注证据也更少（436 条中 315 条），所以 1.3.4 沿用 1.3.3 的批次大小。
- LoCoMo 是日常闲聊。筛选在留出集 1,967 轮里只标出了 4 轮，都不是标注证据；去除日志噪音是为带大段粘贴日志的编程会话准备的，这组数据测不到。

离线测量（本地模拟模型 + DeepSeek 分词器，`eval/consolidation-cost.mjs`）：同一组数据上，每 60 轮整理一次时，整理输入从 368,923 降到 259,397 token。这些是对请求大小的估算，不是计费的 token。
