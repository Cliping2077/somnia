# Antigravity CLI status line prototype

This package contains an experimental status line script for Google
Antigravity CLI (`agy`). It responds to status line requests with a snapshot
of the local idle indicator. Live animation and activity detection in
Antigravity CLI have not been verified.
[Antigravity CLI status line](https://antigravity.google/docs/cli/statusline/)

The preview installer’s `--host gemini` option connects local MCP for Gemini
CLI and Antigravity. These are separate clients. The status line script uses
Antigravity’s interface and stays out of the default installation. See the
[preview first-run checklist](../../README.md#quick-start).

## Antigravity CLI 状态栏原型

此包包含面向 Google Antigravity CLI（`agy`）的实验性状态栏脚本，客户端调用时会输出一帧本地空闲提示。实际动效和活动检测尚未在 Antigravity CLI 中验证。

预览版安装器使用 `--host gemini` 为 Gemini CLI 和 Antigravity 接入本地 MCP。这是两个不同的客户端，状态栏脚本用的是 Antigravity 的接口，安装时默认不启用。参见[首次运行说明](../../README.zh.md#一键安装)。

MIT (Adapter) & MPL-2.0 (Core) · [LICENSE](LICENSE)
