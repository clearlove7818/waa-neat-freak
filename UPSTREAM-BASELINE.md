# 上游依赖基线、已吸收精华映射与演进简账

本文件记录 `waa-neat-freak`（`v4.0.0` 正交双引擎架构）的上游依赖索引、已吸收精华落点、已否决项重看表与滚动演进简账。升级与上游评估流程见 [UPGRADE.md](UPGRADE.md)；日常文档治理不读本文件。

## 一、上游依赖与协同规范索引表

| 依赖 / 协同对象 | 角色定位 | 上游仓库 / 本地雷达路径 | 已核验基线（UTC） | 版本与许可 |
|---|---|---|---|---|
| **`neat-freak`** | 上游核心参考源（一句话同步目标） | [`KKKKhazix/khazix-skills`](https://github.com/KKKKhazix/khazix-skills)（[`neat-freak/`](https://github.com/KKKKhazix/khazix-skills/tree/e9a59f44cf255b2397392a37433be78f524171bd/neat-freak)） · 本地雷达 `~/.cc-switch/skills/neat-freak` | `e9a59f44cf255b2397392a37433be78f524171bd`（仓 HEAD `d7d6b2b20e6372e9be012d57897b7113d49b4f96`，`2026-12-09T21:43:44Z`） | `v4.0.0` · MIT（`Copyright (c) 2026 数字生命卡兹克`） |
| **`doc-vibe-map`** | 宿主地图树结构规范（零抄正本，缺省自带 5 条兜底红线） | `~/.gemini/config/rules/doc-vibe-map.md` | 按宿主现行版本动态协同 | 宿主私有规范 |
| **`waa-relax-go`** | 可选表达协同（地图树上区低负担人类可读表达） | 宿主可选挂载技能（未装静默跳过） | 按需协同，零强依赖 | 自研协同技能 |
| **`tech-doc-style-chinese`** | 可选技术文案协同（下区契约与技术文档规范） | 宿主可选挂载技能（未装静默跳过） | 按需协同，零强依赖 | 独立协同技能 |

## 二、已从上游 `neat-freak` 吸收并升级的 7 项核心精华映射表

后续对比上游 `neat-freak` 新版差异时，先按本表直达 `waa-neat-freak` 对应落点做去重与增量评估：

| # | 上游核心精华 | 在 `waa-neat-freak` 的升级实现 | 仓内现役落点 |
|---|---|---|---|
| 1 | 编辑心智与防膨胀 | 「你是编辑，不是记录员」活文档持平或变短原则 + `verify --after` 实测 `Δ lines` 核验 | [references/distillation-guide.md](references/distillation-guide.md)、[scripts/doc-tool.mjs](scripts/doc-tool.mjs) |
| 2 | 四级证据阶梯与防过期 | 代码/配置/实测线上 > 拍板 > 旧文档 > 旧记忆；区分 `已合入≠已部署≠出口生效`；强制 `截至 YYYY-MM-DD` 绝对日期；未完成计划保活 | [references/distillation-guide.md](references/distillation-guide.md) |
| 3 | 存量冷审计与冗余副本清理 | 任务后蒸馏与存量冷审计双入口；`inventory` 自动标出 `stale_copy_candidates`，核实零独有事实后入第 4 节默认 `- [ ]` 交 `trash` | [SKILL.md](SKILL.md)、[references/distillation-guide.md](references/distillation-guide.md)、[scripts/doc-tool.mjs](scripts/doc-tool.mjs) |
| 4 | 双向残名清扫与引用核验 | 写前全域检索旧术语，写后 `check --retired` 拦截 `RETIRED_TERM_RESIDUE` 并以 `MISSING_REFERENCED_PATH` 提示失效路径引用 | [references/distillation-guide.md](references/distillation-guide.md)、[references/proposal-and-gate.md](references/proposal-and-gate.md)、[scripts/doc-tool.mjs](scripts/doc-tool.mjs) |
| 5 | 规则好坏 6 维诊断尺 | 死引用、规则冲突、缺乏可执行标准、多处重复、历史淹没过长、复发需转脚本或测试（删并优先于硬增），编码为 `vault-tool.mjs` 的 `category` 枚举 | [references/rule-evolution.md](references/rule-evolution.md)、[scripts/vault-tool.mjs](scripts/vault-tool.mjs) |
| 6 | 双轨改进建议与跨仓雷达 | 项目待办归活 Handoff，跨会话规则摩擦归第 5 节 `[Rk]`；跨仓与下游影响显式披露而不越界写盘 | [references/distillation-guide.md](references/distillation-guide.md)、[references/proposal-and-gate.md](references/proposal-and-gate.md) |
| 7 | 对齐 ≠ 删除防误删墙 | 存量保护铁律（不满足新增准入 ≠ 允许删除）+ 零独有事实人工核验 + 获批删文件用 `trash` 不用 `rm` | [SKILL.md](SKILL.md)、[references/distillation-guide.md](references/distillation-guide.md)、[references/proposal-and-gate.md](references/proposal-and-gate.md) |

## 三、已否决与覆盖项重看表

| 上游旧项 / 候选路线 | 本仓裁决 | 否决或覆盖原因 | 唯一重看条件 |
|---|---|---|---|
| **自动扫描/修改项目规则链与四端全局规则** | 永久移除 | 9 项项目规则路径与四端全局规则属用户深度自定义资产；使命 B 仅蓄能与出决策包并永久硬暂停，绝不代改规则 | 永不在本技能内开放直接改规则（仅允许在技能外另起授权任务修改） |
| **触碰 `~/.codex/skills/`** | 永久硬排除 | Codex 全局技能目录受四端全局规则根词法 + `realpathSync` 硬保护 | 永不放开 |
| **自动读写 Agent 机器记忆** | 永久移除 | 机器记忆属宿主私域状态；本技能聚焦现役活文档与显式规则素材库 | 仅当宿主开放统一只读标准且经用户明确拍板时重看 |
| **固定单路径交接或无门禁核销** | 坚决覆盖 | 实盘 Handoff 文件名多样且需防半完成误核销；采用职责优先分类 + `verify` 写前/写后快照门禁与两层隔离三视图 | 永不回退为写死路径或跳过写前/写后门禁 |
| **自动触发与默认自派子代理** | 坚决覆盖 | 文档落盘属低频高影响写盘且须遵守 `NO_SUBAGENT_USE`；采用手动三锁与主会话单兵默认 | 仅当用户显式变更触发策略或单次授权委派时重看 |

## 四、滚动演进简账（保留最近 5 轮）

- **`2026-12-21`（`v4.0.1` 实跑边界补丁）**：修复 `--retired` 扫描误伤 `live_handoff` 迁移待办导致的核销死锁，放宽历史标题正则以识别带定语前缀的演进/历史小节（如 `滚动演进简账`、`版本演进`），并令 T12 自检在安装目录（`~/.gemini/config/skills/` 等受保护全局规则根下）具备零读阻断断言与临时副本便携自检能力。
- **`2026-12-20`（`v4.0.0` 正交双引擎净仓重构与上游 7 项精华全量吸收）**：以正交双引擎重构全仓至 13 文件精简架构——`scripts/doc-tool.mjs` 精简重构并新增 `verify`（写前 5 条件闸门 + 写后三视图与 `delta_lines`）、`stale_copy_candidates`、`--retired`（`RETIRED_TERM_RESIDUE`）、`MISSING_REFERENCED_PATH`、凭据零读保护与 25 项完整诊断码；新增 `scripts/vault-tool.mjs`（`template` / `init` / `capture` / `status` / `close`）将使命 B 的硬脱敏、规范哈希幂等、坏卡容错与原子结案全面脚本化并内置规范模板；参考文档收敛为 3 份，回归测试统一为 `tests/neat-freak.test.mjs`；完整吸收上游 `neat-freak` 7 项核心精华并建立 `UPGRADE.md` 一句话上游同步通道。
- **`2026-12-17`（`v3.0.0` 双使命与单一只读引擎初版）**：以单一 Node.js 只读引擎取代早期 `v2.0.0` 双脚本（`audit-inventory.sh` 与 `check-doc-health.mjs`），建立四档权限矩阵、9 项规则路径硬排除、双载体快照保鲜闭环与规则素材库协议。
- **`2026-12-17`（`v2.0.0` `doc-vibe-map` 与 Handoff 专职治理重构）**：引入手动三锁、5 准入/5 拒收筛选尺、可批注 `.md` 提案单与无 Git 纯文档支持，彻底剥离对自定义规则链的扫描与改写。
