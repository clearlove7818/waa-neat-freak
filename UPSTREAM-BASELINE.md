# 上游依赖基线、已吸收精华映射与演进台账
<!-- doc-vibe-map
角色与主权：演进台账；本文唯一维护上游依赖索引、已吸收精华映射、已否决重看表与全仓倒序演进记录；现行契约与全局基线归属树干 README.md，升级评估流程归属分枝 UPGRADE.md。
结构与冷热：纯表格与倒序台账冷层（不套产品上半区）；顶部指向主文档全局基线 #baseline。
维护自检：写前重读磁盘最新稿；严格时间倒序、同源记录不重复拆行、仅树干留 #baseline；零私有路径。
-->

> 仅供 Agent 与现场审计查阅，现行规则以 [主文档全局基线](./README.md#baseline) 为准。

本台账记录 `waa-neat-freak`（`v5.1.0` 双深模块底座与正交双引擎架构）的上游依赖索引、已吸收精华与自研机制落点、已否决项重看表与倒序演进记录。升级评估流程见 [UPGRADE.md](UPGRADE.md)；日常文档治理不读本文件。

## 一、上游依赖与协同规范索引表

| 依赖 / 协同对象 | 角色定位 | 上游仓库 / 本地雷达路径 | 已核验基线（UTC） | 版本与许可 |
| --- | --- | --- | --- | --- |
| **`neat-freak`** | 上游核心参考源（一句话同步目标） | [`KKKKhazix/khazix-skills`](https://github.com/KKKKhazix/khazix-skills)（[`neat-freak/`](https://github.com/KKKKhazix/khazix-skills/tree/ccc441b85914c02d72455ab00bbe0e79b755dcb3/neat-freak)） · 本地雷达 `~/.cc-switch/skills/neat-freak` | `ccc441b85914c02d72455ab00bbe0e79b755dcb3`（仓 HEAD `ccc441b85914c02d72455ab00bbe0e79b755dcb3`，`2026-12-26T08:48:21Z`，`PR #120`） | `v4.0.1` · MIT（`Copyright (c) 2026 数字生命卡兹克`） |
| **`doc-vibe-map`** | 宿主地图树结构规范（零抄正本，缺省自带 5 条兜底红线） | `~/.gemini/config/rules/doc-vibe-map.md` | 按宿主现行版本动态协同 | 宿主私有规范 |
| **`waa-relax-go`** | 可选表达协同（地图树上区低负担人类可读表达） | 宿主可选挂载技能（未装静默跳过） | 按需协同，零强依赖 | 自研协同技能 |
| **`tech-doc-style-chinese`** | 可选技术文案协同（下区契约与技术文档规范） | 宿主可选挂载技能（未装静默跳过） | 按需协同，零强依赖 | 独立协同技能 |

## 二、已吸收上游精华与 `v5.1.0` 自研机制落点映射表

后续对比上游 `neat-freak` 新版差异时，先按本表直达 `waa-neat-freak` 对应落点做去重与增量评估：

| # | 来源与核心能力 | 在 `waa-neat-freak` 的升级实现 | 仓内现役落点 |
| --- | --- | --- | --- |
| 1 | 上游 · 编辑心智与防膨胀 | 「你是编辑，不是记录员」活文档持平或变短原则 + `verify --after` 实测 `Δ lines` 与 `UNDECLARED_LITERAL_LOSS` 反静默丢失门禁 | [references/distillation-guide.md](references/distillation-guide.md)、[scripts/doc-tool.mjs](scripts/doc-tool.mjs) |
| 2 | 上游 · 四级证据阶梯与防过期 | 代码/配置/实测线上 > 拍板（区分方向拍板与完成态冲突） > 旧文档 > 旧记忆；区分 `已合入≠已部署≠出口生效`（`?nocache=1` 仅作排障、单出口明写范围）；强制绝对日期并在 `check` 内机检 `UNDATED_TEMPORAL_ASSERTION` | [references/distillation-guide.md](references/distillation-guide.md)、[scripts/doc-tool.mjs](scripts/doc-tool.mjs) |
| 3 | 上游 · 存量冷审计、夹具剪枝与冗余副本清理 | `sense` 零参数自动分流（`resume_lock`/`post_task_distill`/`cold_audit`）；`inventory` 标出 `stale_copy_candidates`（含空格 ` 副本` 与零读 `*.md(x).(bak|orig)`，排除受保护备份），非受保护断链 `.md` 软链暴露为 `UNREADABLE_FILE`，自动剪枝测试夹具（`__fixtures__/`、`test(s)/__tests__/fixtures/`、`spec(s)/fixtures/`）与同级含构建清单的 `vendor/`/`target/`（保留 `examples/`/`samples/`），核实零独有事实（不以年龄/体积/`.gitignore` 替代）后默认 `- [ ]` 交 `trash` | [SKILL.md](SKILL.md)、[references/distillation-guide.md](references/distillation-guide.md)、[scripts/doc-tool.mjs](scripts/doc-tool.mjs) |
| 4 | 上游 · 双向残名清扫、代码真值与 30 码门禁 | 写前全搜旧术语，写后 30 码 `check` 拦截 `RETIRED_TERM_RESIDUE`（ASCII 边界精确匹配）并附 `MISSING_REFERENCED_PATH`、`STALE_PACKAGE_SCRIPT`、`STALE_CLI_FLAG` 与 `SENSITIVE_LITERAL_LEAK`（活文档敏感字面量防泄、豁免占位符且不回显原密文），叠加反绕过门禁红线 | [references/distillation-guide.md](references/distillation-guide.md)、[references/proposal-and-gate.md](references/proposal-and-gate.md)、[scripts/doc-tool.mjs](scripts/doc-tool.mjs) |
| 5 | 上游 · 规则好坏 6 维诊断尺与毕业分流 | 6 维诊断尺编码为 `vault-tool.mjs` `category` 枚举（多机同步规则死引用先跨机核实）；`triage_summary` 三级毕业分流与档位 3 显式只读 `status --audit-rules` 覆盖 `.claude/CLAUDE.md`、`.mdc`、软链元数据（`is_symlink`/`symlink_target`）、`coexistence_warnings`（`CLAUDE_AGENTS_UNLINKED_COEXISTENCE`）及 Codex `32 KiB` 合并链下界提示 | [references/rule-evolution.md](references/rule-evolution.md)、[scripts/vault-tool.mjs](scripts/vault-tool.mjs) |
| 6 | 上游 · 双轨改进建议与跨仓雷达 | 项目待办归活 Handoff，跨会话规则摩擦归 `[Rk]`；跨仓、下游及非改名类配置/Schema/部署影响显式披露并核对关联活文档（不新造文件、不越界写盘） | [references/distillation-guide.md](references/distillation-guide.md)、[references/proposal-and-gate.md](references/proposal-and-gate.md) |
| 7 | 上游 · 对齐 ≠ 删除防误删墙 | 存量保护铁律 + 零独有事实人工核验 + 获批删文件用 `trash` 不用 `rm` + 写后 `UNDECLARED_LITERAL_LOSS` 拦截隐蔽删失 | [SKILL.md](SKILL.md)、[references/distillation-guide.md](references/distillation-guide.md)、[references/proposal-and-gate.md](references/proposal-and-gate.md) |
| 8 | 自研 `v5.0.0`–`v5.1.0` · 双深模块共享底座、扩展零读墙与无哈希决策卡 | `core-guard.mjs` 统一两引擎安全/软链/凭据守卫（`isCredentialFilePath` 含 `secrets.*`）、敏感行扫描与脱敏原语（`scanSensitiveLineRules`）、扩展零读规则墙（`AGENTS.local.md`/`.windsurfrules`/`.qoder/`–`.codebuddy/`）、测试夹具判别、文件锁、原子写、严格 CLI（退出码 `64`）；`role-classifier.mjs` 完整兼容 v3 194 用例与显式 `role:` 键；`freeze` 机锁 `.scratch/P-*.lock.json` + `<= 5` 行无哈希决策卡 | [scripts/lib/core-guard.mjs](scripts/lib/core-guard.mjs)、[scripts/lib/role-classifier.mjs](scripts/lib/role-classifier.mjs)、[scripts/doc-tool.mjs](scripts/doc-tool.mjs)、[scripts/vault-tool.mjs](scripts/vault-tool.mjs) |

## 三、已否决与覆盖项重看表

| 上游旧项 / 候选路线 | 本仓裁决 | 否决或覆盖原因 | 唯一重看条件 |
| --- | --- | --- | --- |
| **自动扫描/修改项目规则链与四端全局规则** | 永久移除 | 9 类项目规则路径与四端全局规则属用户深度自定义资产；使命 B 仅蓄能、显式只读 `--audit-rules` 体检并永久硬暂停，绝不代改规则 | 永不在本技能内开放直接改规则（仅允许在技能外另起授权任务修改） |
| **触碰 `~/.codex/skills/`** | 永久硬排除 | Codex 全局技能目录受四端全局规则根词法 + 64 跳深解析硬保护 | 永不放开 |
| **自动读写 Agent 机器记忆** | 永久移除 | 机器记忆属宿主私域状态；本技能聚焦现役活文档与显式规则素材库 | 仅当宿主开放统一只读标准且经用户明确拍板时重看 |
| **固定单路径交接或无门禁核销** | 坚决覆盖 | 实盘 Handoff 文件名多样且需防半完成误核销；采用 3 层职责分类 + `freeze`/`verify` 快照门禁、`CHECK_FAILED` 归因与两层隔离三视图 | 永不回退为写死路径或跳过写前/写后门禁 |
| **自动触发与默认自派子代理** | 坚决覆盖 | 文档落盘属低频高影响写盘且须遵守 `NO_SUBAGENT_USE`；采用手动三锁与主会话单兵默认 | 仅当用户显式变更触发策略或单次授权委派时重看 |

## 四、倒序演进记录（保留近 5 轮）

- **`2026-12-26`（`v5.1.0` 上游 `neat-freak v4.0.1` 联网同步、共享底座去重与全量缺口加固，承接 `v5.0.1` `main@050345d` / `PR #2`）**：联网核验上游 `neat-freak v4.0.1`（`ccc441b85914c02d72455ab00bbe0e79b755dcb3`，`2026-12-26T08:48:21Z`，`PR #120`）并完成四项底座去重与全量缺口加固——① `scripts/lib/core-guard.mjs` 统一导出 `isCredentialFilePath`（覆盖 `secrets.*`）、`scanSensitiveLineRules`（严格脱敏与活文档占位符豁免双模式）与 `isTestFixtureDirSegments`，同步扩展零读规则墙纳入 `AGENTS.local.md`、`.windsurfrules` 与 `.qoder/`、`.trae/`、`.iflow/`、`.codebuddy/`；② `scripts/doc-tool.mjs` 新增第 30 项诊断码 `SENSITIVE_LITERAL_LEAK`（Advisory，检出未脱敏密文/凭据 URI/私钥头/本机家目录路径且不回显原密文），新增零读 `*.md(x).(bak|orig)` 冗余副本检测（受保护备份去后缀拦截）、非受保护断链 `.md` 软链 `UNREADABLE_FILE`（`BROKEN_SYMLINK`）暴露，以及测试夹具目录与同级构建清单门控 `vendor/`/`target/` 剪枝（保留 `examples/`、`samples/` 与无清单 `docs/fixtures/`、`docs/vendor/`、`docs/target/`）；③ `scripts/vault-tool.mjs` 去重改调统一 `isCredentialFilePath`，`--audit-rules` 扩展覆盖 `.claude/CLAUDE.md`、`.mdc` 规则与安全规则软链元数据（`is_symlink`/`symlink_target`），并新增同项目 `CLAUDE.md` 族与 `AGENTS.md` 未联动共存告警 `coexistence_warnings`（`CLAUDE_AGENTS_UNLINKED_COEXISTENCE`）；④ 同步刷新 8 份活文档与参考文档（补齐证据阶梯冲突、缓存参数排障边界、反绕过门禁红线、多机死引用复核、Codex `32 KiB` 合并链下界与非改名类关联活文档核对）并在 `tests/neat-freak.test.mjs` 新增 `T23` 回归组使全量隔离回归扩展至 `23/23` 全通。
- **`2026-12-24`（`v5.0.1` Antigravity CLI 实跑加固补丁，承接 `v5.0.0` `main@3039726` / `PR #1`，`PR #2`）**：基于 Antigravity CLI（`agy`）安装态四工友全链路实跑与对抗证伪完成三项安全与校验加固及回归补齐——① 扩展 `scripts/lib/core-guard.mjs` 规则与凭据防护，纳入 Antigravity 下划线目录 `_agents/`/`_agent/`、定制文件 `hooks.json`/`plugin.json`、MCP 凭据配置 `mcp_config.json`/`.mcp.json`（含 `vault-tool.mjs --audit-rules` 拒读）与可选 `$GEMINI_CLI_HOME` 全局根，并同步补齐 `references/rule-evolution.md` 对 `v5.0.0` 既有 5 类脱敏扩展（URI 凭据与 camelCase / 连字符 / 缩写凭据赋值）的契约文档说明；② 收紧 `scripts/doc-tool.mjs` `freeze --plan` 输入 Schema 与嵌套标量类型校验，凡未知顶层或条目键、非法标量、缺失/空/非数组 `evidences` 或 `targets`/`handoff` 路径逃逸 `targetDir` 一律报 `INVALID_PLAN`（退出码 `1`）；③ 为 `.lock.json` 各目标快照、`handoff_snapshot` 与每条 item 写入本地防误改完整性铅封（`snapshot_seal`、`item_seal` 与顶层 `lock_seal`，并校验 `git`/`file` 依据非空合法 SHA；锁单误改或损坏在 `verify --lock` 报结构化 JSON `INPUT_INVALID`，退出码 `1`），`verify --after` 保持单 SHA 与 `pre->post` 双规格零回退并自动解析 `handoff_snapshot` 的 `delta_lines`/`delta_bytes`；同步在 `tests/neat-freak.test.mjs` 新增 `T22` 回归组使全量隔离回归扩展至 `22/22` 全通，并在 `references/proposal-and-gate.md`、`UPGRADE.md`（S0 非 Git 安装目录跳过 `git status`）与活文档地图树补齐零上下文接手契约。
- **`2026-12-24`（`v5.0.0` 双深模块底座重构、五项机制升级与全仓 `doc-vibe-map` 活文档基线升级，`PR #1`）**：提取共享底层模块 `scripts/lib/core-guard.mjs`（统一路径/软链/凭据含 `id_rsa*` 后缀防护、5 类扩展脱敏、文件锁 `.vault.lock`、`fsync` 原子写、只读 Git 与退出码 `64` 严格 CLI）与 `scripts/lib/role-classifier.mjs`（完整恢复 v3 194 项分类用例、修复 `【Handoff】Protocol`/`handoff-process.md` 误放行并新增 `role:` 显式键），全仓演进为 15 文件；`scripts/doc-tool.mjs` 新增零参数 `sense`、`freeze` 机锁 `.scratch/P-*.lock.json` + `<= 5` 行无哈希决策卡、`verify --lock/--approve/--skip`、`UNDECLARED_LITERAL_LOSS`、`UNAUTHORIZED_TARGET_WRITE`、`CHECK_FAILED`、`--scope` 祖先树干探针与 29 项诊断码（新增 `DUPLICATE_TRUNK`、`UNDATED_TEMPORAL_ASSERTION`、`STALE_PACKAGE_SCRIPT`、`STALE_CLI_FLAG`）；`scripts/vault-tool.mjs` 新增 3 级毕业分流 `triage_summary`、显式只读 `status --audit-rules`、`status --include-card`、`close --dry-run`、`CARD_ALREADY_CLOSED`、preflight 原子结案及 v3 历史库完整兼容（`followup_archived`、`项目归属更正`、`本技能自身` 与 64-hex 前缀匹配）；本仓 `README.md`（树干 `#baseline`）、`UPGRADE.md`（分枝）与 `UPSTREAM-BASELINE.md`（演进台账）同步升级为标准 `doc-vibe-map` 地图树，全量隔离自动化回归测试扩展至 `21/21` 项全通。
- **`2026-12-21`（`v4.0.1` 实跑边界补丁，`main@4a279b5`）**：修复 `--retired` 扫描误伤 `live_handoff` 迁移待办导致的核销死锁，放宽历史标题正则以识别带定语前缀的演进/历史小节（如 `滚动演进简账`、`版本演进`），并令 T12 自检在安装目录（`~/.gemini/config/skills/` 等受保护全局规则根下）具备零读阻断断言与临时副本便携自检能力。
- **`2026-12-20`（`v4.0.0` 正交双引擎净仓重构与上游 7 项精华全量吸收，`9e966f8`）**：以正交双引擎重构全仓至 13 文件精简架构——`scripts/doc-tool.mjs` 新增 `verify`（写前 5 条件闸门 + 写后三视图与 `delta_lines`）、`stale_copy_candidates`、`--retired`（`RETIRED_TERM_RESIDUE`）、`MISSING_REFERENCED_PATH`、凭据零读保护与 25 项完整诊断码；新增 `scripts/vault-tool.mjs`（`template` / `init` / `capture` / `status` / `close`）；参考文档收敛为 3 份，回归测试统一为 `tests/neat-freak.test.mjs`；完整吸收上游 `neat-freak` 7 项核心精华并建立 `UPGRADE.md` 一句话上游同步通道。
