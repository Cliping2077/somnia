# Install the DSH adapter

Somnia ships as a DeepSeek Harness bundle named `dsh-plugin-sleep-memory`.

Before upgrading from v1.2, [copy the original memory store](../README.md#copy-a-legacy-deepseek-harness-store).

升级前请先[复制旧记忆库](../README.zh.md#复制旧版-deepseek-harness-记忆库)。

## Install from the release ZIP

1. [Download the DeepSeek Harness plugin ZIP](https://github.com/Cliping2077/somnia/releases/download/v1.3.0/somnia-dsh-v1.3.0.zip).
2. Unzip it into a folder you’ll keep. In DeepSeek Harness, open **Plugins**, choose the local bundle install option, and select the extracted `dsh-memory` folder.
3. Check that the bundle and its `memory` plugin are enabled. Restart Harness if it asks.

The plugin ZIP contains the installable bundle. The release’s source archives are for development.

## 中文安装

1. [下载 DeepSeek Harness 插件 ZIP](https://github.com/Cliping2077/somnia/releases/download/v1.3.0/somnia-dsh-v1.3.0.zip)。
2. 解压到一个会保留的位置。在 DeepSeek Harness 的 **插件** 页面选择安装本地插件包，再选中解压后的 `dsh-memory` 文件夹。
3. 确认插件包及其 `memory` 插件已启用。如果界面提示重启，重启 Harness 即可。

## Install a local bundle from source

1. In the DeepSeek Harness **Plugins** page, install a local bundle using the
   absolute path of the checkout's `packages/dsh-memory` directory. Keep the
   directory available because the installation links to it.
2. Check that the bundle and its `memory` plugin are enabled. Restart DSH if
   the Plugin Manager reports that a restart is required.

The equivalent Harness tool is
`plugin_manager({ action: 'install_bundle', target: '/absolute/path/to/packages/dsh-memory' })`.

To prepare a standalone bundle directory, run
`node scripts/install-dsh.mjs /path/to/dsh-memory` and use the resulting directory
as the Plugin Manager target. The script copies the packaged files. The Plugin
Manager registers and activates the bundle for the current profile.

## What you get

- `episodes.jsonl` buffer under `~/.dsh/memory`
- background consolidation after 10 idle minutes by default, with a
  six-hour minimum cooldown between automatic attempts
- a synthesized `memory.json` injected into the system prompt
- `dream-report.md`, `dreams/`, `snapshots/`
- the `memory` tool for saving, reviewing, and restoring memories
- the sleep row in the conversation tail

The Somnia sleep row estimates idle time from the conversation status in the client.
The `memory` tool's `state` action shows the actual consolidation state and
configured idle interval.

When a successful background pass leaves eligible episodes queued, the next idle
pass observes the same cooldown. Foreground activity cancels the pending pass.
Each model call accepts up to 60 total excerpts, using any spare room for recent
replay. Manual `memory dream` and `memory wash` can resume their pending batches.

## Uninstall

Remove the bundle in the DSH Plugin Manager. Memory data stays in `~/.dsh/memory`.
