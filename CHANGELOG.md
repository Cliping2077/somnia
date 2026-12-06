# Changelog / 更新日志

## Unreleased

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
