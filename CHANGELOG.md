# Changelog / 更新日志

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
