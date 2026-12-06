# @cliping2077/somnia

[简体中文](#本地-mcp)

Long-term memory for AI coding agents, as a local stdio MCP server for saving, searching, and reviewing memories. "Sleep" in the name refers to consolidating while the agent is idle; Somnia is not a sleep-health app. By default it sends nothing to any model or server.

## Claude Code plugin

This folder is also the Somnia plugin for Claude Code. It runs `bin.js` as a local stdio MCP server, keeps memories in the local Somnia directory, and makes no model calls unless you explicitly enable a provider.

```text
/plugin marketplace add Cliping2077/somnia
/plugin install somnia@somnia-marketplace
```

## npm

Requires Node.js 22 or newer. Add a local stdio server to your MCP client:

```json
{
  "mcpServers": {
    "somnia": {
      "command": "npx",
      "args": ["-y", "@cliping2077/somnia"]
    }
  }
}
```

Add `"--dir", "/absolute/path/to/memory"` to `args` to keep a separate memory directory for one client. `npx @cliping2077/somnia --help` lists the options.

From an extracted preview ZIP, see the [first-run checklist](../../README.md#quick-start)
for supported clients. The installer configures one client at a time.

For a client outside the installer list, configure a local stdio server with
the paths to Node.js 22 or newer, the extracted CLI, and a memory directory
for this client:

```json
{
  "mcpServers": {
    "somnia": {
      "command": "/absolute/path/to/node",
      "args": [
        "/absolute/path/to/somnia/bin/somnia.mjs",
        "mcp",
        "--dir",
        "/absolute/path/to/this-client-memory"
      ]
    }
  }
}
```

Replace the three paths with paths on your system. On Windows, you can use
forward slashes in JSON paths. Keep the extracted CLI accessible while the
client uses this configuration. Reopen the client and check for the `memory`
tool. Clients outside the installer list can use a separate memory directory
for each connection you want to keep independent.

The normal mode uses local memory tools and makes no background model calls.
Automatic capture of eligible user prompts is available through the
preview’s optional Claude Code and Codex hooks. The Codex CLI footer
provider requires manual selection in a compatible build.
[Codex status line provider](https://github.com/openai/codex/pull/61988)

## 本地 MCP

此服务通过本地 stdio 提供 `memory` 工具，用于保存、搜索和审阅记忆。预览版安装器每次接入一个客户端，见[首次运行说明](../../README.zh.md#一键安装)。

如果设置的客户端不在安装器列表中，可按上面的 JSON 自行添加本地 MCP 服务。将三个路径分别替换为本机的 Node.js 22 或更新版本、解压后的 CLI 和该客户端的记忆目录。Windows 的 JSON 路径也可以用正斜杠。使用期间请保留 CLI 所在目录。重开客户端后，检查工具列表里是否有 `memory`。需要独立存储时，请为手动接入的每个客户端指定不同的 `--dir`。

默认模式提供本地记忆工具，后台不调用模型。Claude Code 和 Codex 的可选钩子可自动采集符合条件的用户输入。Codex CLI 的状态栏需要在兼容版本中手动选择提供方。

MIT (Adapter) & MPL-2.0 (Core) · [LICENSE](LICENSE)
