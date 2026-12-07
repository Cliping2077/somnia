# Somnia

### 你上周告诉 AI 编程助手的话，这周它就忘了。Somnia 帮你在本地记住。

<p align="center"><img src="https://cliping2077.github.io/somnia/somnia-sleep-demo.gif" alt="DeepSeek Harness、Claude、Codex、Gemini 与通用 Somnia 睡眠指示器动画" width="560" /></p>
<p align="center"><sub>助手闲着的时候，Somnia 在后台整理记忆，客户端里会显示它在打盹；你一打字它就醒。</sub></p>

有些项目规矩只存在于对话里：“我们用 pnpm，不用 npm”“别手改生成的文件”。Somnia 在你说的时候就把它们记下来，连同原话一起存在你电脑上的文件夹里，之后的会话里再交还给助手。不需要你另外写一份规矩文件，也不用费心维护。

```sh
npx github:Cliping2077/somnia install
```

支持 **Claude Code · Codex · Gemini CLI · Cursor · Windsurf · DeepSeek Harness**，以及任何 MCP 客户端。需要 Node.js 22+。默认情况下 Somnia 不调用任何模型，也不会把数据发到任何地方（DeepSeek Harness 用的是你在那里选的模型）。安装器会先列出将要改动的文件，确认后才动手。在 Claude Code 和 Codex 里，加上 `--hooks` 才有下面演示里的自动效果（见[一键安装](#一键安装)）。

[English](README.md) · **[✦ 漫游 3D 梦境星系交互页](https://cliping2077.github.io/somnia/#zh)** · [npm](https://www.npmjs.com/package/@cliping2077/somnia)

<p align="center"><img src="docs/media/demo.gif" alt="三步演示。第 1 步：在第一次会话里用户输入“Always use pnpm in this project, never npm”。第 2 步：梦境手账把它整理成记忆“This project uses pnpm. Never run npm or npx.”，并保留用户那句话作为原文出处。第 3 步：之后的会话里，Somnia 的钩子把这条记忆放进助手的上下文，助手运行 pnpm install。" width="760" /></p>

<sub>**演示说明（动图里的文字是英文）。** 第一次会话：你说出一条规矩。闲置一段时间（默认 10 分钟）或点一下“整理”后，Somnia 把它整理成记忆，并保留你的原话作为出处。第二次会话：开始前，Somnia 的钩子把这条记忆放进助手的上下文。钩子输出、梦境手账和上下文内容都是 Somnia 的真实输出；处理整理请求的模型是本地的替身，助手那行 `pnpm install` 是预先写好的，所以录制这个演示不需要任何付费调用。重新生成：`node docs/media/demo/build.mjs`。</sub>

## 有用吗？

我们做了一个小实验。先用三次对话让用户说出八条项目规矩（只用 pnpm、不手改生成的文件、每次面向用户的改动都要写更新记录，等等），然后给助手六个新的编程任务，任务里完全不提这些规矩。每个任务在四种设置下各跑 3 次，每种共 18 次，全部使用 `deepseek-flash`：

- **A：** 没有记忆。
- **B：** Somnia 的记忆，由前三次对话整理而来。
- **C：** 同样的八条规矩手写进 `AGENTS.md`，不用 Somnia。
- **D：** `AGENTS.md` 加 Somnia。

| | A：没有记忆 | B：Somnia | C：`AGENTS.md` | D：两者都用 |
| --- | ---: | ---: | ---: | ---: |
| 违反规矩的次数（8 项检查 × 18 次） | 27 | 5 | 2 | 4 |
| 一条规矩都没违反的次数 | 1/18 | 13/18 | 16/18 | 14/18 |
| 隐藏功能测试通过 | 18/18 | 18/18 | 18/18 | 18/18 |
| 助手输入 tokens（18 次调用） | 33,090 | 44,007 | 40,740 | 51,657 |

**怎么看这个结果。** 你已经手写下来的规矩，一份规矩文件本来就能覆盖，这次实验里它比单用 Somnia 还略好一点（违规 2 次对 5 次）。在文件之外再加 Somnia，没有比只用文件更好（4 次对 2 次）。Somnia 的用处在于那些你只在对话里说过、从没写下来的规矩：它自动记下来，不需要维护文件。有记忆的助手违反了 5 条，没有记忆的违反了 27 条。

**局限。** 这只是一个小型的合成仓库（14 个文件），规矩和任务都是我们自己写的，所以只能理解为“Somnia 把这些说过的规矩带进了之后的会话”，不是效率数字，也不是正式跑分。助手是简化的单次调用版本，没有工具循环，也看不到测试输出；真实的助手会跑测试，可能自己就能发现其中一些错误。每种设置只有 18 次、只用一个模型（温度 0.7），A/B 和 C/D 又是在不同时段分两次跑的，小差距请当作误差。记忆还要多花输入 tokens（B 比 A 多约 33%）。A 的错误大多是用 `npm test` 代替 `pnpm test`，另外还有漏写更新记录和手改生成文件。用了 Somnia 之后剩下的 5 次违规，是 3 次修改生成文件（助手随后也运行了生成器）和 2 次在只改测试的任务里漏写更新记录。仓库自带的测试，每种设置都通过了 16 到 17 次（共 18 次），失败来自助手自己写的测试，与这些规矩无关。实验设置、评分脚本、原始回答和重跑命令：[`ab-experiment` 分支 `8e5fb29` 提交上的 `eval/ab-lab`](https://github.com/Cliping2077/somnia/tree/8e5fb29/eval/ab-lab)。

## 一键安装

需要 Node.js 22+。一行命令会自动检测本机的 AI 客户端，列出将要改动的文件，确认后才安装：

```sh
npx github:Cliping2077/somnia install
```

### 最初 5 分钟

1. **安装。** 运行上面的命令，选择你的客户端，看一眼文件清单并确认，然后重启客户端。
2. **使用。** 照常工作。让助手记一件事，比如“记住这个项目用 pnpm，不用 npm”，之后再问它记得这个项目的什么。助手通过 Somnia 的 `memory` 工具读写记忆。
3. **查看。** 运行 `npx github:Cliping2077/somnia ui --lang zh-CN` 打开《梦境手账》。每条记忆都显示适用范围，整理出来的记忆还显示原话出处。可以置顶、共享给其他客户端或删除，也能一次选多条批量操作，还能恢复旧快照。
4. **了解哪些数据会离开电脑。** 默认什么都不会，DeepSeek Harness 除外（它用你在那里选的模型）。自动整理空闲对话需要你自己开启一个模型，详见[隐私与数据流向](#隐私与数据流向)。

<details>
<summary><strong>其他安装方式</strong>（单个客户端、插件市场、MCP 配置、ZIP 下载）</summary>

也可直接指定单个目标客户端安装（`claude`、`codex`、`gemini`、`dsh`、`cursor`、`windsurf`）：

```sh
npx github:Cliping2077/somnia install --host claude --hooks
gemini extensions install https://github.com/Cliping2077/somnia
```

Claude Code 插件市场：

```text
/plugin marketplace add Cliping2077/somnia
/plugin install somnia@somnia-marketplace
```

其他支持本地 stdio 的 MCP 客户端，可直接用 npm 包 [`@cliping2077/somnia`](https://www.npmjs.com/package/@cliping2077/somnia)：

```json
{ "mcpServers": { "somnia": { "command": "npx", "args": ["-y", "@cliping2077/somnia"] } } }
```

- **DeepSeek Harness 专用插件包**：[直接下载 `somnia-dsh.zip`](https://github.com/Cliping2077/somnia/releases/latest/download/somnia-dsh.zip)，解压后在 **插件 → 安装本地插件包** 中选择 `dsh-memory` 文件夹启用（参见 [DSH 安装指南](docs/install-dsh.md)）。
- **离线多客户端安装包**：[下载 `somnia-multi-client.zip`](https://github.com/Cliping2077/somnia/releases/latest/download/somnia-multi-client.zip)（内含 Windows `install-windows.cmd`、macOS `install-macos.command`、Linux `install.sh` 双击脚本及 Chrome/Edge 网页扩展 `packages/web-sleep`）。
- **本地《梦境手账》面板**：运行 `npx github:Cliping2077/somnia ui --lang zh-CN`。
- **可选的语义检索**（默认关闭）：运行 `npx github:Cliping2077/somnia semantic on`（或 `npx -y @cliping2077/somnia semantic on`）会一次性下载一个小模型（约 31 MB，存放在 `~/.somnia/models`），回忆（recall）时也能找到用词相近的记忆。计算全在你的电脑上，数据不会外传，唯一的联网就是这次下载。用 `semantic off` 关闭；模型缺失时会自动退回关键词检索。中文效果较弱。使用代理时，下载需要同时设置 `HTTPS_PROXY` 和 `NODE_USE_ENV_PROXY=1`。详见 [docs/semantic-recall.md](docs/semantic-recall.md)。

</details>

## Somnia 是什么

Somnia 是给 Claude Code、Codex、Gemini CLI 等 AI 编程助手用的长期记忆。记忆保存在你电脑上的文件夹里，每条整理后的记忆都附着它来源的那句对话原文，你可以在本地的《梦境手账》里查看、共享或删除。“睡眠”只是名字：指助手空闲时（默认 10 分钟）对记忆做整理，Somnia 不是睡眠健康类应用。助手空闲时，支持的客户端会在自己的界面里显示一个小小的睡眠标记，一敲键盘就立刻醒来。

## 隐私与数据流向

- 记忆、对话片段、快照和报告都是 `~/.somnia/memory`（或你用 `--dir` 指定的文件夹）下的普通文件。Somnia 自己没有服务器。
- 默认不调用任何模型，所以不会向任何地方发送数据。安装器会打印这条说明；开启模型时，MCP 服务会在 stderr 打印提示；《梦境手账》页面顶部会写明当前属于哪种情况。
- **只有你主动开启，才会用模型。** `--provider env`（用于 `somnia mcp` 和 `somnia ui`）会把选中的对话片段和现有记忆发送给你环境变量里 API 密钥对应的服务商（`SOMNIA_API_KEY`、`DEEPSEEK_API_KEY`、`OPENAI_API_KEY`、`ANTHROPIC_API_KEY` 或 `GEMINI_API_KEY`）。`--sampling` 则改为请求你所用 MCP 客户端自己的模型。想只给整理记忆换一个模型，可以设置 `SOMNIA_CONSOLIDATION_MODEL`（见 [docs/consolidation-cost.md](docs/consolidation-cost.md)）。
- **DeepSeek Harness 不一样。** 它的适配器用你在 Harness 里选定的模型整理记忆。如果那是远程服务商，选中的片段和记忆条目会发送给它。
- 常见的密钥、邮箱和银行卡号在存储前会被遮盖，但这个过滤是尽力而为。请把存储目录及归档当作敏感数据。

### 旧版 v1.2 记忆库迁移

原 v1.2 DeepSeek Harness 用户请先关闭客户端，在接入新客户端前预览并迁移旧记忆库（可用 `--rollback` 无损回退）：

```sh
node bin/somnia.mjs migrate-dsh
node bin/somnia.mjs migrate-dsh --apply
```

## DeepSeek API 试跑存档（LoCoMo）

这次探索性试跑使用 Gemini 整理的 Somnia v1.2.0 候选版。只有 Somnia 组使用了后台整理提示词，其中有示例与评估题重合。当时的脚本在任一窗口成功后允许其他窗口回退。以下数据记录这一次试跑，不能用于比较正式版本或修订后候选版的答题表现。

| 提供给 `deepseek-flash` 的上下文 | 问答精确匹配 | 词干 Token F1 | 平均问答 tokens / 题 | 平均端到端 tokens / 题 |
| --- | ---: | ---: | ---: | ---: |
| 无记忆 | 0/12（0.0%） | 0.0000 | 49 | 49 |
| 纯追加完整对话 | 4/12（33.3%） | 0.5081 | 25,399 | 25,399 |
| Somnia 候选版（整理后的记忆和检索片段） | 5/12（41.7%） | 0.4753 | 1,566 | 9,246 |

这次试跑覆盖三段对话中的 12 道题。45 次请求中有 9 次用于后台整理，计入这部分后，候选版在本次试跑中的端到端 token 用量比完整对话组少 63.6%。[候选版汇总报告](eval/results/deepseek-locomo-pilot-v1.2.0-candidate.json)

早期 v1.0.5 试跑使用同一组选题，每段对话只有一次后台整理，Somnia 组平均每题消耗 2,004 个端到端 tokens。本次按三个窗口整理的候选版为 9,246。[v1.0.5 汇总报告](eval/results/deepseek-locomo-pilot.json)

获取 LoCoMo 后，运行 `node eval/deepseek-pilot.mjs` 可离线估算请求预算。设置 `DEEPSEEK_API_KEY` 后，运行 `node eval/deepseek-pilot.mjs --run --max-usd 0.60` 将用修订后的脚本发起一次新的付费试跑。任一整理窗口回退时会中止，默认只输出汇总。

## LoCoMo 离线证据检索

`node eval/fetch-datasets.mjs` 会显示固定版本 LoCoMo 的下载方式。下载后，运行 `node eval/locomo-evidence.mjs`，用同一组选题对比最近轮次、独立 BM25 和 Somnia 情节召回。三组都最多使用 10 个片段、2,000 个 UTF-8 字节，按标注的对话轮次 ID 逐一核验。这次共计分 10 段对话中的 1,527 道题，每道题都有可核验的证据。

| 候选版中的排序方式 | 命中至少一条证据 | 命中全部证据 | 平均上下文字节数 |
| --- | ---: | ---: | ---: |
| 最近轮次 | 17/1,527 | 14/1,527 | 1,599 |
| 独立 BM25 | 1,079/1,527 | 881/1,527 | 1,725 |
| Somnia 情节召回 | 1,163/1,527 | 966/1,527 | 1,754 |

在相同限制下，早期版本的 Somnia 情节召回有 930 题命中至少一条证据，763 题命中全部证据。分词器的更新同时影响独立 BM25 和 Somnia 情节召回，这次评估衡量的是检索改动的整体效果。[候选版报告](eval/results/locomo-evidence-candidate.json) · [历史报告](eval/results/locomo-evidence-offline.json)

## 一次打盹做什么（Sleep-Time Compute 离线预计算）

1. **惊讶度门控与分层回放（Surprise-Gated Replay）**：剥离时间戳前缀评估真实显著性，跨长窗口均匀分层抽样防止早期会话被截断；后台空闲触发时按非对称词干覆盖率计算新颖惊讶度（`surpriseOf`，借鉴 Google `Titans` 与 Zhang `arXiv:2605.12978`），纯闲聊或重复已知记忆直接跳过大模型调用（零 Token 消耗、零过度重写退化）。
2. **睡眠期预计算与巩固（Consolidate）**：离线将“昨天/四年前”锚定为绝对日历日期，跨多轮片段合成结论，预生成检索线索词 `cues`（上位词、同义词、隐含领域词，无需向量库即可命中改写提问），提炼纠偏护栏 `feedback` 与排障流程 `procedures`，并逐条核验原文引文。
3. **做梦自测门控与新鲜度防毒（Dream Rehearsal & Freshness）**：落盘前执行本地 `Pre-Dream vs. Post-Dream` 合成探针自测（`rehearseConsolidation`，借鉴 Google Research `SLEEP` `arXiv:2606.03979` 与 Anthropic `Dreams`），自动把原文关键锚点补种进 `cues`，并拦截无变更依据却抹掉数字/日期/命令细节的劣化 `UPDATE`；动态条目超 24 小时自动标注 `[verified YYYY-MM-DD]`。
4. **归档与跨工具规则同步** — 保留可恢复的轮换快照和可编辑的 `MEMORY.md` 镜像。在项目目录中主动运行 `node bin/somnia.mjs sync-rules --scope 项目名 --out AGENTS.md`，可把指定项目的规则同步到 `AGENTS.md` 或 `CLAUDE.md`。

DeepSeek Harness 适配器可以在后台整理记忆，并在新任务开始时中断整理。未处理的对话片段可留到下次尝试。

## DeepSeek Harness 适配器

在 DSH 的「插件」页面安装 `packages/dsh-memory` 目录后，确认插件包及其 `memory` 插件已启用。若插件管理提示需要重启，请重启 DSH。数据保存在 `~/.dsh/memory/`：

| 文件 | 作用 |
| --- | --- |
| `episodes.jsonl` | 脱敏后的近期情节（回放窗口 30 天，巩固时上限 5,000 条） |
| `memory.json` | 可注入会话的长期记忆条目 |
| `snapshots/` | 可用于恢复的记忆历史 |
| `dreams/YYYY-MM-DD.md` | 人可读的梦报告 |
| `dream-journal.json` | 阶段日志 |

工具：

```
memory save | search | list | hide | show | forget
memory dream | wash | state | config | snapshots | restore
```

## 为什么不是继续追加？

追加式记忆会腐烂：重复、自相矛盾、死计划一直活着、只进不出。每聊一次，库就脏一点。

Somnia 给每条整理出的记忆保留适用范围和原文证据，方便你检查它该在什么时候用。相关项目和采用的设计见[设计出处](docs/adoption/memory.md)。

## 设计原则

- **范围清晰**。一次性的指令可以归入对应任务的笔记。
- **可以检查**。来源、报告和快照帮助你追踪修改，并恢复较早的记忆。
- **存储在本地**。若 DSH 配置了远程模型，整理时会把选中的对话片段和记忆条目发给该服务商。
- **过滤常见敏感内容**。过滤器识别常见凭据、邮箱和卡号格式，记忆文件与归档仍应视为敏感数据。

## 不打开界面也能审阅

```bash
node bin/somnia.mjs state
node bin/somnia.mjs list --status foreground
node bin/somnia.mjs search "间距"
node bin/somnia.mjs snapshots
node bin/somnia.mjs restore 2026-11-17T...
node bin/somnia.mjs report
node bin/somnia.mjs sync-rules --scope 项目名 --out AGENTS.md
```

将 CLI 指向适配器使用的存储目录，即可查梦报告、隐藏条目或回滚快照。
`npm test` 离线运行核心测试、DSH 宿主模拟测试、推送防护测试和记忆流程集成测试。

## 开发和发版验证

[留出题评测说明](eval/heldout-pilot.md)包含离线调用量估算，以及同上下文上限下的普通 BM25、Somnia 只检索和加入巩固后的对照方法。

使用 Node.js 22 或更高版本。在代码仓库内配置 `git config core.hooksPath .githooks`，
可在提交时检查暂存区，在推送时检查整个待推送的提交范围。新增或变更的媒体及其他
二进制文件需要单独做隐私审查。`node scripts/verify-release.mjs` 在本地验证全部五个发布包（`@somnia/core`、`dsh-plugin-sleep-memory`、`@cliping2077/somnia`、`claude-plugin-sleep-memory`、`gemini-plugin-sleep-memory`）的实际归档与入口加载。GitHub 验证流程需要手动触发，流程仅做验证。

DSH 插件以普通目录安装，所以 `packages/dsh-memory` 里带了一份核心文件副本
（`core.js`、`consolidate.js`、`file-memory.js`）。以 `packages/core/src` 为准：
改那里，然后运行 `npm run sync-core`。副本不一致时 `npm test` 会直接失败。

## 为什么叫“睡眠”？

Somnia 是给 AI 编程助手用的长期记忆。“睡眠”指助手空闲时对记忆做整理，名字借用了睡眠中的回放和巩固，它不是睡眠健康类应用。Somnia 的一次「梦」是指在后台挑选情节、应用记忆更新，并写出一份可以查看的报告。

## 其他 Agent

**`@somnia/core`** 是独立于客户端的记忆引擎，需要一个存储目录和一个 `generate()` 函数。**`@cliping2077/somnia`** 为兼容的本地客户端提供记忆工具。DeepSeek Harness 适配器将记忆引擎接入 Harness 的生命周期和界面。

移植 = 实现 [docs/porting.md](docs/porting.md) 里的六个钩子，复用 `packages/core/src/somnia.js`。DSH 适配层（`packages/dsh-memory/index.js`）是参考实现。

## 验证范围与已知局限

**已测试的内容**

- `npm test` 离线运行完整测试：核心引擎、各客户端适配器、安装器、《梦境手账》服务和推送安全检查。
- `npm run eval` 在随仓库提供的合成对话（[`eval/fixtures/synthetic-conversations.json`](eval/fixtures/synthetic-conversations.json)）上运行可复现的检查。脚本里用一个预设的“模型替身”，其中故意包含错误答案，所以检查的是 Somnia 自己的防线：原话核验、冲突处理、客户端与工作区之间的隔离，以及本地整理时每条记忆保留来源客户端。每项检查输出 PASS 或 FAIL，任何一项失败就以错误退出。它不调用真实模型，也不衡量回答质量。
- 上文的 LoCoMo 试跑和证据检索只是存档的探索，局限已在原处说明。

**已知局限**

- 试跑数据很少（12 道题），而且整理提示里的示例与评测题有重叠，可能存在提示泄漏，所以不能据此说 Somnia 比别的方案回答得更准。
- 长期项目、长对话里的回答质量还没有验证。
- 冲突处理只在预设场景里检查过，真实模型面对相互矛盾或含糊的说法时表现如何还没有验证。
- 错误的记忆可能被带进之后的会话，共享后还会带进其他客户端。原话、适用范围、《梦境手账》、客户端隔离和快照能帮你发现并撤销，但大规模下是否有效还没有验证。
- 原话核验只能证明这些话确实出现在对话里，不能证明记忆对它的理解是对的。
- 遮盖是按模式匹配的，可能漏掉不常见的密钥。
- 记住什么取决于你为整理选择的模型。


## 开源协议与所有权保护

Copyright © 2026 [@Cliping2077](https://github.com/Cliping2077)。睡眠蒸馏核心引擎与《梦境手账》（`packages/core`、`lib`、`bin`）采用 **`MPL-2.0`** 协议（任何修改核心文件后的再分发均须开源回馈并保留署名），各宿主薄适配层采用 **`MIT`** 协议，品牌与视觉标识受 [`TRADEMARK.md`](TRADEMARK.md) 保护。
