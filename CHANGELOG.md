# Changelog / 更新日志

## v1.3.6

Somnia 1.3.6 fixes a hook injection miss: memories saved through the default MCP server (no `--workspace`) were invisible to Claude Code and Codex hooks, because those hooks are bound to the project directory. It is a lockstep version bump of the root package, `@somnia/core`, `@cliping2077/somnia`, and the host adapters.

### English

- Fix: a bound hook or MCP server now still sees this host's memories that have no workspace, and a default MCP server (no `--workspace`) can see this host's project-scoped memories. Memories that are scoped to a different project stay hidden. The default `install --hooks` path is affected: Claude Code always sends the project `cwd` on `UserPromptSubmit`, while the installer does not pass `--workspace` to the MCP server, so "ask the agent to remember" was stored without a workspace and the hook returned `{}`. Stored memories are not rewritten.
- Tests: injection of an unscoped MCP memory into a project hook, isolation between two projects, and an end-to-end Claude Code `UserPromptSubmit` payload (including `cwd`).

### 简体中文

- 修复：带工作区绑定的钩子或 MCP 服务，现在仍能看到本客户端下没有工作区的记忆；默认安装的 MCP 服务（没有 `--workspace`）也能看到本客户端下按项目分舱的记忆。属于其他项目的记忆仍然隐藏。默认的 `install --hooks` 会受影响：Claude Code 在 `UserPromptSubmit` 时总会带上项目目录 `cwd`，而安装器不会给 MCP 服务加上 `--workspace`，所以“让助手记住一件事”存下来的记忆没有工作区，钩子只能返回 `{}`。已保存的记忆不会被改写。
- 测试：把没有工作区的 MCP 记忆注入项目钩子、两个项目之间的隔离，以及带 `cwd` 的 Claude Code `UserPromptSubmit` 完整载荷。

## v1.3.5

Somnia 1.3.5 fixes the label that follows an injected memory. It was always written in Chinese ("（适用于 …）"), even for English memories. It is a lockstep version bump of the root package, `@somnia/core`, `@cliping2077/somnia`, and the host adapters.

### English

- Fix: the scope label that follows a memory in injected context, in the exported `memory.md`, and in synced `AGENTS.md`/`CLAUDE.md` blocks now follows the memory's language. A memory whose text or scope contains Chinese (CJK) characters keeps the Chinese label `（适用于 …；不含 …）`; any other memory gets ` (applies to …; excludes …)`. Stored memories are not changed.
- Tests: unit tests for both labels and an injection test with one English and one Chinese memory.

### 简体中文

- 修复：注入上下文里、导出的 `memory.md` 里、以及同步到 `AGENTS.md`/`CLAUDE.md` 的内容里，跟在记忆后面的适用范围标签，以前一律是中文（“（适用于 …）”），现在跟随记忆本身的语言。记忆正文或适用范围里含有中文（CJK）字符时，仍然是中文标签 `（适用于 …；不含 …）`；其他记忆用英文标签 ` (applies to …; excludes …)`。已保存的记忆不会被改动。
- 测试：新增两种标签的单元测试，以及一条英文记忆加一条中文记忆的注入测试。

## v1.3.4

Somnia 1.3.4 makes the requests sent when Somnia consolidates with a model smaller, without changing the batch size. It also adds an optional separate consolidation model setting. It is a lockstep version bump of the root package, `@somnia/core`, `@cliping2077/somnia`, and the host adapters. Details and measurements: `docs/consolidation-cost.md`.

### English

- Shorter consolidation instructions with the same rules, and a compact request with the same JSON shape: long ids become short aliases that are mapped back before writing, repeated date stamps and capture times are sent once, verbatim repeats at the same date are sent once, and long pasted log or stack-trace runs are shortened in the request only. Stored excerpts are unchanged and quotes are still checked against them. Batch limits stay as in 1.3.3 (60 excerpts, 18,000 characters, 20 operations).
- Triage: pure small talk and pasted tool output with almost no prose are left out of consolidation requests. Instructions and corrections are always kept. Left-out excerpts stay stored and searchable.
- Idle batching: a background consolidation with fewer than 30 new excerpts (and under 6,000 characters) waits for more, unless an instruction or correction is pending, the oldest excerpt has waited 6 hours, or you start it yourself. Waiting excerpts are already searchable; consolidated memories from them arrive later.
- Optional consolidation model, off by default: `SOMNIA_CONSOLIDATION_MODEL` for `--provider env` (falls back to `SOMNIA_MODEL`, then the provider default), sent as an advisory hint with `--sampling`; `consolidationModel` for the DSH plugin.
- Fix: a message starting with "Remember:" was treated as a speaker label, so the idle surprise gate could miss the instruction.
- Dream Journal: the Consolidate button now says "Consolidate with model" when a model is configured and "Consolidate locally" when not.
- Measured on a small LoCoMo held-out set (3 conversations, 1,967 turns, 436 labeled evidence turns, 12 questions, one DeepSeek model, one run each, on 6 December 2026): consolidation input 237,036 tokens versus 342,157 for 1.3.3 (about 31% fewer); output 48,998 versus 56,360; end-to-end 24,371 versus 33,750 tokens per question. The LLM judge scored 8 of 12 versus 7 of 12, which is within what one question can change. Labeled evidence cited by a memory was 347 of 436 versus 349 of 436, and 318 memories were written versus 341. With so few questions this does not show a quality difference in either direction.
- Evaluation: `eval/deepseek-pilot.mjs` gains `--arms`, `--case`, cache-hit token counts and per-conversation memory statistics; `eval/consolidation-cost.mjs` reports a token breakdown of the would-be requests.

### 简体中文

- 更短的整理说明（规则不变），以及结构不变但更紧凑的请求：长 id 换成短别名，写入前换回；重复的日期和记录时间只发一次；同一日期下逐字重复的片段只发一次；大段粘贴的日志或堆栈只在请求里缩短。保存的片段不变，引用仍然对照原文校验。批次大小和 1.3.3 一样（60 条、18,000 字符、20 个操作）。
- 预先筛选：只有客套话的消息、几乎没有文字的工具输出，不放进整理请求。指令和纠正一律保留。没放进请求的片段仍然保存、仍可搜索。
- 空闲时攒够再整理：后台整理时，新片段少于 30 条（且不到 6,000 字符）就先等一等；有待处理的指令或纠正、最早的片段已等 6 小时、或者你手动整理时，立即整理。等待中的片段已经可以搜索，整理好的记忆晚一点出现。
- 可选的整理专用模型（默认关闭）：`--provider env` 用 `SOMNIA_CONSOLIDATION_MODEL`（没设置时依次用 `SOMNIA_MODEL` 和服务商默认模型），`--sampling` 时作为建议发给客户端；DSH 插件用 `consolidationModel` 选项。
- 修复：以 "Remember:" 开头的消息会被当成说话人标签，空闲时的意外度闸门因此可能漏看这条指令。
- 梦境手账：配置了模型时按钮显示"用模型整理"，没有配置时显示"整理本地记忆"。
- 在一组很小的 LoCoMo 留出集上测量（3 段对话、1,967 轮、436 条标注证据轮、12 道题、同一个 DeepSeek 模型、各跑一次，2026 年 12 月 6 日）：整理输入 237,036 token，1.3.3 是 342,157（约少 31%）；输出 48,998，1.3.3 是 56,360；每道题端到端 24,371 token，1.3.3 是 33,750。LLM 评判答对 8/12，1.3.3 是 7/12，差别在一道题能改变的范围内。被记忆引用的标注证据是 436 条中 347 条，1.3.3 是 349 条；写入的记忆 318 条，1.3.3 是 341 条。题目太少，看不出任何方向的质量差别。
- 评测：`eval/deepseek-pilot.mjs` 新增 `--arms`、`--case`、缓存命中 token 统计和每段对话的记忆统计；`eval/consolidation-cost.mjs` 输出整理请求的 token 构成。

## v1.3.3

Somnia 1.3.3 adds an optional, off-by-default way to find memories that use different words, changes what existing memories are sent when Somnia consolidates with a model, and fixes a bug that could rewrite a memory's id. It is a lockstep version bump of the root package, `@somnia/core`, `@cliping2077/somnia`, and the host adapters. The README download links for the two ZIPs now point to the latest release, so they no longer go stale.

### English

- Optional semantic recall, off by default: `somnia semantic on` downloads a small local embedding model (`minishlab/potion-base-8M`, MIT, about 31 MB, pinned revision with SHA-256 checks) into `~/.somnia/models`, and the memory tool's `recall` then adds a similarity bonus to the keyword score. It matches related words and topics ("pottery" finds "ceramics class"); it does not understand vague intent ("what does she do for fun?" usually still finds nothing by itself). It is weak for Chinese, which it splits into single characters; keyword search still works as before. Embedding runs on your computer and nothing is sent anywhere. The MCP server starts as before and loads the model on the first recall (about 0.1 s, roughly 40–70 MB more memory while loaded); any problem with the model falls back to keyword search. `search`, automatic injection by hooks, and the Dream Journal are unchanged. No new npm dependencies. See `docs/semantic-recall.md`.
- Consolidation input: existing memories are sent in a compact form without default fields. When a store has more than 80 memories, the ones related to the new excerpts and the most recently touched are sent instead of the first 80, so related older memories are more likely to be seen and merged instead of duplicated. New excerpts in one request are capped at 18,000 characters; the rest wait for the next consolidation instead of being dropped. In our measurements the prompt is only a few percent smaller and the bill did not change noticeably, so do not expect this to cut cost; the point is that the model sees the relevant memories.
- Fix: memory ids, session ids, and workspace hashes are no longer passed through the card-number redaction when a store is loaded. A randomly generated id that happened to contain a long run of digits could be rewritten to `[number]…`, which could break editing that memory or make consolidation mishandle it. This existed in 1.3.2 and earlier.
- Evaluation scripts: `eval/locomo-evidence.mjs --semantic` and a list-question breakdown; `eval/consolidation-cost.mjs` measures consolidation prompt size offline with a local stand-in model.
- Downloads: the README ZIP links now use `releases/latest/download/somnia-dsh.zip` and `somnia-multi-client.zip`. Each release attaches those two unversioned names next to the versioned files.

### 简体中文

- 可选的语义检索（默认关闭）：执行 `somnia semantic on` 会下载一个本地小型词向量模型（`minishlab/potion-base-8M`，MIT，约 31 MB，固定版本并校验 SHA-256）到 `~/.somnia/models`，之后记忆工具的 `recall` 会在关键词得分上加一个相似度加分。它能匹配相关的词和话题（问"pottery"能找到"ceramics class"），但理解不了含糊的意图（"她平时做什么消遣"这类问题通常仍然找不到）。中文效果较弱，因为中文会按单字切分；关键词检索照常可用。计算全在本机，不发送任何数据。MCP 服务启动方式不变，第一次 recall 时才加载模型（约 0.1 秒，加载期间多占约 40–70 MB 内存）；模型有任何问题都会退回关键词检索。`search`、钩子自动注入和梦境手账不变。没有新增 npm 依赖。详见 `docs/semantic-recall.md`。
- 整理记忆时的输入：现有记忆以精简格式发送（省略默认字段）。记忆超过 80 条时，发送与新片段相关的和最近更新的记忆，而不是前 80 条，这样相关的旧记忆更可能被看到并合并，而不是重复新增。单次请求的新片段上限为 18,000 字符，其余的留到下一次整理，不会丢弃。按我们的测量，请求只小了几个百分点，费用没有明显变化，所以不要指望它省钱；它的作用是让模型看到相关的记忆。
- 修复：读取记忆库时，记忆 id、会话 id 和工作区哈希不再经过"银行卡号"遮盖。随机生成的 id 如果恰好含有一长串数字，可能被改写成 `[number]…`，导致这条记忆无法编辑，或在整理时被错误处理。这个问题在 1.3.2 及更早版本中就存在。
- 评测脚本：`eval/locomo-evidence.mjs --semantic` 和列举类问题的分项统计；`eval/consolidation-cost.mjs` 用本地模拟模型离线统计整理请求的大小。
- 下载：README 里的两个 ZIP 链接改为 `releases/latest/download/somnia-dsh.zip` 和 `somnia-multi-client.zip`。以后每个版本都会在带版本号的文件旁边附上这两个不带版本号的文件。

## v1.3.2

Somnia 1.3.2 improves how memories are dated and retrieved, and adds checks to the evaluation scripts. It is a lockstep version bump of the root package, `@somnia/core`, `@cliping2077/somnia`, and the host adapters. The GitHub release ZIP downloads remain the existing v1.3.0 assets and do not include these changes; the npm package does.

### English

- Dates: relative times in a conversation ("yesterday", "last week", "two years ago", "last Friday", "in 2019") are resolved against the date of that conversation, not the day the memory is consolidated. The resolved date is stored on the memory, added to its search cues, and shown next to retrieved excerpts and injected memory, for example `(when: yesterday = 2023-07-02)`. Vague phrases such as "a few weeks ago" are left unresolved instead of guessed.
- Context packing: when excerpts and consolidated memories compete for a limited context, the original excerpts now keep a reserved share (60%) before memories are added, so a burst of new memories cannot push the supporting excerpt out. The size limits are configurable in the evaluation script.
- Retrieval for list questions ("what activities…", "what do they share"): the search now also considers excerpts from the same person that name concrete items, and moves near-duplicate excerpts behind distinct ones. In our tests the effect was small.
- Evaluation scripts: an optional AI judge (`--judge`, uses the same model that answers, so treat its scores as generous), configurable context limits, fixed development / held-out / final LoCoMo splits, and `--max-passages` for the offline retrieval check. The judge never sees which method produced an answer.
- Evaluation fix: the LongMemEval script cut every message off at 600 characters, so most of each long message was never stored. It now stores whole messages. This changes only the evaluation script, not the memory engine.
- No benchmark results are claimed in this release. The question sets we ran are small, and answer quality over long projects has not been validated.

### 简体中文

- 根目录、`@somnia/core`、`@cliping2077/somnia` 和各客户端适配器一并更新为 1.3.2。GitHub 上的 ZIP 下载仍指向已有的 v1.3.0 资源，不含本次改动；npm 包含有。
- 日期：对话里的相对时间（“昨天”“上周”“两年前”“上周五”“2019 年”）现在按那段对话本身的日期换算，而不是按整理记忆的那天。换算出的日期会存到记忆上，加入检索线索，并显示在检索到的原文片段和注入的记忆旁，例如 `(when: yesterday = 2023-07-02)`。“几周前”这类模糊说法不会硬猜，保持原样。
- 上下文拼装：原文片段和整理后的记忆争抢有限的上下文时，原文片段先保留 60% 的名额，再放记忆，这样一批新记忆不会把证据片段挤出去。评测脚本里可以调整大小上限。
- 列举类问题（“做过哪些活动”“有哪些共同爱好”）：检索会额外考虑同一个人提到具体事物的片段，并把内容几乎重复的片段排到不重复的后面。在我们的测试里效果不大。
- 评测脚本：新增可选的 AI 评分（`--judge`，用的是回答问题的同一个模型，分数偏宽松，请这样理解）、可调的上下文上限、固定的开发 / 留出 / 最终 LoCoMo 划分，以及离线检索检查的 `--max-passages`。评分时看不到答案是哪种方法给出的。
- 评测修复：LongMemEval 脚本原来把每条消息截断在 600 个字符，较长消息的大部分根本没有存进去。现在存完整消息。这只影响评测脚本，不影响记忆引擎。
- 本版本不宣称任何评测成绩。我们跑的题目数量很少，长期项目中的回答质量也尚未验证。

## v1.3.1

Somnia 1.3.1 is a lockstep version bump of the root package, `@somnia/core`, `@cliping2077/somnia`, and the host adapters. The GitHub release ZIP downloads remain the existing v1.3.0 assets.

### English

- Published `@cliping2077/somnia@1.3.1`, which includes the Dream Journal, privacy-notice, and README changes already on `main`.

- Dream Journal: consolidating from the journal (or any local run with a model) now processes every client's episodes and keeps each memory's origin client, writes one report for the whole run, and takes one snapshot per run. Snapshots with unchanged contents are not repeated.
- Dream Journal: memories show their scope; you can select several memories and pin, unpin, make private, share, or remove them at once (removal asks first and saves one snapshot). The report is formatted and translated, snapshots show local time and memory count, the sleep previews are translated and use the configured idle time, and section names are translated in the Chinese page.
- Privacy: installs print where data goes, the MCP server prints a notice on stderr when a model is enabled, and the journal states at the top whether a model provider is set. `somnia ui --provider env` is opt-in, like `somnia mcp --provider env`.
- README: one recommended install command and a first-5-minutes path, a privacy and data-flow section, a plain explanation of the word "sleep", and a tested-and-known-limitations section. `npm run eval` runs reproducible checks on synthetic conversations.

### 简体中文

- 根目录、`@somnia/core`、`@cliping2077/somnia` 和各客户端适配器一并更新为 1.3.1。GitHub 上的 ZIP 下载仍指向已有的 v1.3.0 资源。
- 已发布 `@cliping2077/somnia@1.3.1`，其中包含已在 `main` 上的梦境手账、隐私说明和 README 改动。

- 梦境手账：从手账（或任何带模型的本地整理）发起整理时，会处理所有客户端的对话片段并保留每条记忆的来源客户端，整次整理只写一份报告、只存一个快照；内容没变的快照不再重复保存。
- 梦境手账：记忆卡片显示适用范围；可多选后一次性置顶、取消置顶、设为私有、共享或删除（删除前会确认并先存一个快照）。报告有了排版并支持中文，快照显示本地时间和记忆条数，睡眠预览已翻译并使用设置的空闲时间，中文页面里的分类名也已翻译。
- 隐私：安装时会说明数据去向，开启模型时 MCP 服务会在 stderr 提示，手账顶部会写明是否设置了模型。`somnia ui --provider env` 和 `somnia mcp --provider env` 一样，需要主动开启。
- README：给出一条推荐安装命令和“最初 5 分钟”路径，新增隐私与数据流向、对“睡眠”一词的直白解释，以及已测试内容与已知局限。`npm run eval` 在合成对话上运行可复现的检查。

## v1.3.0

[Stable v1.2.0 for DeepSeek Harness](https://github.com/Cliping2077/somnia/releases/tag/v1.2.0) · [Preview first run](README.md#download-and-first-run) · [预览版首次运行](README.zh.md#下载与首次运行)

### English

- A bilingual client gallery, detected clients first in the setup menu, and a verified copy-and-rollback workflow for v1.2.0 DeepSeek stores.
- Preview an installation target’s configuration changes with `install --host codex --dry-run` before installing. `doctor` reports detected clients and `uninstall --host codex` removes the example integration while keeping memory on disk. Run these commands through `node bin/somnia.mjs` from the extracted preview ZIP with Node.js 22 or newer.
- The local MCP tool connects to Claude Code, Claude Desktop, Codex, Gemini CLI, Antigravity, Cursor, and Windsurf. Claude Code and Codex can opt in to prompt hooks. The installed DeepSeek Harness and Codex runtimes were verified with synthetic data. Other integrations remain in preview.
- The MCP install defaults to local memory tools, host-private entries, and no automatic remote model calls. The local Dream Journal manages per-entry sharing and lets you review sources and snapshots. Project memories require a matching workspace.
- The existing DeepSeek Harness adapter provides the conversation-tail indicator. The separately loaded browser extension shows an idle overlay on supported webpages. It has its own timer and operates independently of the memory store.

### 简体中文

- 增加双语客户端图鉴，安装菜单优先显示本机检测到的客户端，并支持复制 v1.2.0 DeepSeek 记忆库和回退。
- 解压预览版 ZIP 后，使用 Node.js 22 或更高版本，在目录中通过 `node bin/somnia.mjs` 运行命令。`doctor` 查看检测到的客户端，`install --host codex --dry-run` 预览指定客户端的配置变更，`uninstall --host codex` 移除示例接入，保留本地记忆文件。
- 本地 MCP 接入覆盖 Claude Code、Claude Desktop、Codex、Gemini CLI、Antigravity、Cursor 和 Windsurf。Claude Code 和 Codex 可选择启用提示词钩子。DeepSeek Harness 和 Codex 已使用合成数据在真实客户端中验证，其他接入仍为预览。
- MCP 默认提供本地记忆工具，记忆仅原客户端可见，后台不会自动调用远程模型。可在本地梦境手账中逐条管理共享，检查出处和快照。项目记忆仍要求工作区匹配。
- DeepSeek Harness 现有适配器提供对话末尾动效。浏览器扩展需单独加载，在支持的网站显示空闲提示。扩展独立计时，与本地记忆库分开工作。

## v1.2.0

- Surprise-gated & stratified episodic replay (`surpriseOf`), sleep-time `cues` precomputation, `SLEEP`-style Pre- vs. Post-Dream rehearsal gate (`rehearseConsolidation`), bidirectional `MEMORY.md` mirrors, and `AGENTS.md` / `CLAUDE.md` scoped rule sync.
