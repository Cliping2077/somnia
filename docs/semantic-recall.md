# Optional semantic recall / 可选的语义检索

Somnia finds memories with keyword search (BM25) by default. Keyword search misses a memory that uses different words, for example a question about "pottery" against "I signed up for a ceramics class", or "car trouble" against "the mechanic said my vehicle needs new brakes". Semantic recall adds a small local embedding model so such matches can still be found. It is **off by default** and nothing changes until you turn it on.

## Turn it on or off

```sh
npx github:Cliping2077/somnia semantic on       # one-time ~31 MB download, then turns it on
npx github:Cliping2077/somnia semantic status
npx github:Cliping2077/somnia semantic off      # back to keyword search only
```

If you use the npm package directly, the same commands are `npx -y @cliping2077/somnia semantic on | off | status`.

If your clients run Somnia with a custom `--dir`, add the same `--dir <folder>` to these commands, because the setting is saved in that memory folder. Restart your MCP clients after turning it on or off. For a single process you can also set `SOMNIA_SEMANTIC=1` or `SOMNIA_SEMANTIC=0`, which overrides the saved setting.

## What it downloads and where

- Model: [`minishlab/potion-base-8M`](https://huggingface.co/minishlab/potion-base-8M) (MIT license), a *static* embedding model: a word-piece lookup table that is averaged per text. There is no neural-network runtime and no native module, and Somnia still has no npm dependencies.
- Download: two files, about 31 MB in total, from huggingface.co at a pinned revision. Both files are checked against SHA-256 digests built into Somnia; a mismatch installs nothing.
- Location: `~/.somnia/models/potion-base-8M` (or the folder in `SOMNIA_MODEL_DIR`). Delete that folder to remove the model.
- Behind a proxy: Node's built-in download ignores `HTTPS_PROXY` unless you also set `NODE_USE_ENV_PROXY=1` (Node 22.21+ or 24+) when you run `semantic on`. If the download cannot finish, nothing is installed and semantic recall stays off.
- The setting is stored in `semantic.json` inside your memory folder (`~/.somnia/memory` by default).

## Privacy

Embedding runs on your computer. No memory text, question, or vector is sent anywhere. The only network access is the one-time download you start with `semantic on`; the MCP server, hooks, and Dream Journal never download anything.

## Trade-offs

- **Startup:** the MCP server starts exactly as before. The model loads the first time a recall runs (about 0.1–0.3 s, including embedding the stored excerpts); later recalls cost about the same as keyword search.
- **Memory use:** about 40–70 MB more while the model is loaded.
- **Hooks:** unchanged. The prompt hook never loads the model, so it adds no time to your prompts.
- **What it matches:** related words and topics (pottery and ceramics, pets and puppy, car and vehicle). It does not understand vague intent: a question like "what does she do for fun?" usually still finds nothing by itself.
- **Languages:** the model is trained mainly on English. Chinese text is split into single characters, so semantic matching for Chinese is weak; keyword search still works as before.
- **Fallback:** if the model files are missing, damaged, or cannot be read, Somnia prints one notice (on stderr for the MCP server) and uses keyword search only.
- **Scope:** it changes the order of the memory tool's `recall` results only. The memories the prompt hook injects automatically, the `search` action (the exact lookup of saved memories used before `edit` or `forget`), and the Dream Journal stay as before. It never changes, adds, or removes memories.

## How the scores are combined

Each excerpt and memory keeps its keyword score. When semantic recall is on, a similarity bonus is added: `0.8 × max(0, (cosine − 0.2) / 0.8)`. The two numbers were chosen on the LoCoMo development conversations only (conv-26, conv-43, conv-50) with `node eval/locomo-evidence.mjs --split dev --semantic`, then frozen before checking other conversations.

---

## 中文说明

Somnia 默认用关键词检索（BM25）。如果问题和记忆用词不同（比如问"pottery"，记忆写的是"ceramics class"；问"car trouble"，记忆写的是"vehicle needs new brakes"），关键词检索会漏掉。语义检索会加一个很小的本地模型来补上这类匹配。**默认关闭**，不打开就什么都不变。

- 打开：`npx github:Cliping2077/somnia semantic on`（首次下载约 31 MB），关闭：`semantic off`，查看：`semantic status`。只用 npm 包时也可以运行 `npx -y @cliping2077/somnia semantic on`。如果客户端用了自定义的 `--dir`，这些命令也要加上同样的 `--dir <文件夹>`。改完后重启 MCP 客户端。
- 模型：`minishlab/potion-base-8M`（MIT 许可），是"静态词向量"，没有神经网络运行时、没有原生模块，Somnia 仍然零依赖。下载文件固定版本并校验 SHA-256，不一致就不安装。
- 公司网络/代理：运行 `semantic on` 时除了 `HTTPS_PROXY` 还要加 `NODE_USE_ENV_PROXY=1`（Node 22.21+ 或 24+）。下载失败时什么都不会安装，语义检索保持关闭。
- 存放位置：`~/.somnia/models/potion-base-8M`（或 `SOMNIA_MODEL_DIR`），删掉这个文件夹即可移除。
- 隐私：向量计算全部在本机进行，不会发送任何记忆、问题或向量。唯一的联网是你手动执行 `semantic on` 时的那次下载。
- 代价：第一次 recall 时加载模型约 0.1–0.3 秒，之后和关键词检索差不多快；内存多占约 40–70 MB；提示词钩子不会加载模型，不增加每次提问的时间。
- 能力范围：能匹配相关的词和话题（陶器和陶艺、宠物和小狗、汽车和车辆），但理解不了含糊的意图，比如"她平时做什么消遣"这种问题通常还是找不到。
- 语言：模型主要针对英文，中文按单字切分，语义效果较弱；关键词检索照常可用。
- 出错时：模型缺失或损坏时自动退回关键词检索，只提示一次。它只调整记忆工具 `recall` 结果的排序；钩子自动注入的记忆、`search`（修改或删除前精确查找已存记忆）和梦境手账都和以前一样。不会修改、新增或删除记忆。
