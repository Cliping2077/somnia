# Somnia

Somnia 是给 AI Agent 用的开源记忆组件。它在空闲时挑选对话片段、整理带出处和适用范围的记忆。新任务可以打断后台整理，用户也可以查看报告、从快照恢复。其 DeepSeek Harness 适配器是独立维护的社区插件。

[**下载 DeepSeek Harness 插件（ZIP）**](https://github.com/Cliping2077/somnia/releases/download/v1.2.0/somnia-dsh-v1.2.0.zip) · [安装说明](docs/install-dsh.md#中文安装) · [English](README.md)

解压后保留 `dsh-memory` 文件夹，在 DeepSeek Harness 的 **插件** 页面选择安装本地插件包，选中该文件夹即可。开发适配器可下载[源码 ZIP](https://github.com/Cliping2077/somnia/archive/refs/tags/v1.2.0.zip)。

[**按客户端看演示**](https://cliping2077.github.io/somnia/#zh) · 切换查看 DeepSeek Harness、Codex、Claude、Antigravity 等客户端的效果。

<img src="https://github.com/Cliping2077/somnia/releases/download/v1.0.5/somnia-sleep-demo.gif" alt="DeepSeek Harness 和通用 Somnia 睡眠指示器动画" width="640" />

*用合成数据制作的离线演示。上方是 DeepSeek Harness 版，下方是通用 Somnia 版。*

[离线指示器示例](examples/sleep-indicator.html#zh) · [发布说明](https://github.com/Cliping2077/somnia/releases/tag/v1.2.0)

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

整理在后台运行。新任务可以中断整理，未处理的情节可留到下次尝试。

## 30 秒上手

在仓库或解压后的源码目录中，用 Node.js 22 或更新版本运行：

```bash
node examples/quickstart.mjs
```

示例会把「审稿时用深色模式」保留为前台偏好，把「这次发布演示用浅色模式」记为仅适用于该演示的后台笔记，并显示原文出处。示例使用合成对话和预设模型响应，无需 API 密钥或安装 DeepSeek Harness。

## 快速开始（DSH）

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

CLI 读的是同一个存储，所以不开 DSH 也能查梦报告、隐藏条目、回滚快照。
`npm test` 离线运行核心测试、DSH 宿主模拟测试、推送防护测试和记忆流程集成测试。

## 开发和发版验证

[留出题评测说明](eval/heldout-pilot.md)包含离线调用量估算，以及同上下文上限下的普通 BM25、Somnia 只检索和加入巩固后的对照方法。

使用 Node.js 22 或更高版本。在代码仓库内配置 `git config core.hooksPath .githooks`，
可在提交时检查暂存区，在推送时检查整个待推送的提交范围。新增或变更的媒体及其他
二进制文件需要单独做隐私审查。`node scripts/verify-release.mjs` 在本地验证两个
软件包的实际归档。GitHub 验证流程需要手动触发，流程仅做验证。

DSH 插件以普通目录安装，所以 `packages/dsh-memory` 里带了一份核心文件副本
（`core.js`、`consolidate.js`、`file-memory.js`）。以 `packages/core/src` 为准：
改那里，然后运行 `npm run sync-core`。副本不一致时 `npm test` 会直接失败。

## 为什么叫“睡眠”？

名字借用了睡眠中的回放和巩固。Somnia 的一次「梦」是指在后台挑选情节、应用记忆更新，并写出一份可以查看的报告。

## 其他 Agent

Somnia 拆成两层：**`@somnia/core`**（只依赖 Node，不依赖 DSH）和 **DSH 适配层**。核心只需要一个存储目录和一个 `generate()`；缓冲、显著性、重写提示词、下调、快照、注入、12 个工具动作都在核心里。

移植 = 实现 [docs/porting.md](docs/porting.md) 里的六个钩子，复用 `packages/core/src/somnia.js`。DSH 适配层（`packages/dsh-memory/index.js`）是参考实现，约 200 行接线。

## 状态

已提供独立的 `@somnia/core` 包、DeepSeek Harness 适配层和对话尾部睡眠指示器。自动化测试和打包检查在 Windows 与 Ubuntu 上通过，GitHub 工作流还提供可手动运行的 macOS 测试任务。

现有评估覆盖召回、出处校验和恢复等行为，长期对话中的实际收益仍需要更多验证。

## 许可

MIT。见 [LICENSE](LICENSE)。
