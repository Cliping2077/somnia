# Changelog / 更新日志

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
