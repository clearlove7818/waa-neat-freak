# waa-neat-freak

完全自主维护的**手动三锁（`MANUAL-ONLY`）**双使命 Agent Skill，以单一零依赖 Node.js 引擎 `scripts/doc-tool.mjs` 驱动活文档蒸馏、活 Handoff 先验后核销闭环与规则进化素材蓄能，全程死守「绝不修改用户自定义规则链」硬边界。

早期知识对齐与证据优先理念受开源 [`KKKKhazix/khazix-skills`](https://github.com/KKKKhazix/khazix-skills)（`neat-freak v4.0.0`，MIT）启发，`v3.0.0` 已完全演进为自主架构，致谢与上游 MIT 许可原文见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 双核心使命

1. **使命 A · 活文档蒸馏与保活（主高频）**
   - 兼容单篇文档、同目录多篇独立 `单篇` 与多文档 `doc-vibe-map` 地图树；兼容同仓 Git、独立 `--code-repo` 与纯文档无 Git 项目。
   - 按「5 准入 / 5 拒收」防流水账标准筛选高信号增量，同时保护存量正文与作者个人笔记不被误删。
   - 双载体同权审批（`.md` 可批注提案单与精简对话确认均执行相同的双向快照绑定、现状核实 vs 固定历史快照区分与 5 条件 Fail-Closed 闸门）。
   - 严格按 `3A → 3B → 3C → 3D` 防丢闭环落盘：承接母本落笔前即刻复验并过 `doc-tool.mjs check` 与待办-条目全量门禁，再核销活 Handoff 并执行两层精确隔离写后终验，输出三张互不撒谎独立视图（零自动全盘回滚、零持续后台监控）。
2. **使命 B · 规则进化素材蓄能与复盘（低频显式）**
   - 仅在用户显式勾选提案第 5 节或手工直录后，经四分支内容校验幂等入库至单一本地规则素材库（指针 `~/.config/waa-neat-freak/rule_vault_root`，支持 `--vault <目录>`；未初始化透明降级为 `状态：暂未入库` 脱敏草稿，不阻断使命 A）。
   - 仅在用户显式触发复盘时跨项目聚类归因、只读核对具体目标规则与体积预算并产出《规则进化决策包》，**永久硬暂停交由技能外部改规则**，事后按 `adopted` / `rejected` / `followup_archived` / `deferred` 结案与非覆盖移卡。

## 运行前提与零强依赖契约

- **运行时**：仅需宿主 **Node.js >= 18**（零 npm 外部依赖）即可运行唯一现役脚本 `scripts/doc-tool.mjs`；若宿主无 Node.js，诚实降级为手工只读抽检（`coverage=manual_partial`），绝不宣称全树机械体检通过。
- **跨技能与跨规则零强依赖**：独立运行于 Claude Code、Codex、OpenCode、Antigravity CLI 四端；未挂载 `doc-vibe-map`、`waa-relax-go`、`tech-doc-style-chinese` 或 `waa-agent-delegation` 时自动以内置最小结构红线兜底、静默跳过未装协同技能并单兵执行，绝不报错催装。

## 四端手动调用方式

受 `disable-model-invocation: true`、`agents/openai.yaml`（`allow_implicit_invocation: false`）与 `MANUAL-ONLY.` 前缀三重保护，四端均须显式调用：

| 客户端 | 显式调用入口 |
|---|---|
| **Claude Code / OpenCode / Antigravity CLI** | `/waa-neat-freak ...` |
| **OpenAI Codex** | `$waa-neat-freak ...` |

常用口令示例（Codex 将 `/waa-neat-freak` 替换为 `$waa-neat-freak`）：

```text
# 1. 使命 A：日常收尾并同步活文档与 Handoff
/waa-neat-freak 目标目录：<文档目录>；收尾 handoff 中的 <任务X> 并新增 <下轮待办>；以 <代码仓或最终产物路径> 为最新基线同步文档

# 2. 使命 A：按批注后的 .md 提案单精准落盘
使用 /waa-neat-freak 按批注后的提案执行落盘：<提案文件路径>

# 3. 使命 B：显式复盘规则素材库或评估外部标杆（只出决策包，不改规则）
/waa-neat-freak 复盘规则素材
/waa-neat-freak 评估外部标杆 <参考源路径或说明>
```

## 引擎命令与本地自测

在仓库根目录直接运行（零外部依赖）：

```bash
# 运行完整自动化回归测试
node --test tests/doc-tool.test.mjs

# 统一引擎只读盘点、机械体检与文件快照
node scripts/doc-tool.mjs inventory [targetDir] [--scope <rel>] [--archive-dir <dir>] [--code-repo <dir>] [--max-display <n>] [--max-scan <n>] [--json]
node scripts/doc-tool.mjs check [targetDir] [--scope <rel>] [--archive-dir <dir>] [--max-scan <n>] [--json]
node scripts/doc-tool.mjs snapshot <file...> [--json]
```

## 目录结构

```text
waa-neat-freak/
├── SKILL.md                                           # 手动三锁总控入口（v3.0.0，≤ 190 行）
├── README.md                                          # 定位说明、四端手动调用、依赖边界与自测命令
├── LICENSE                                            # 本仓 MIT 许可
├── THIRD_PARTY_NOTICES.md                             # 早期灵感来源 khazix-skills 致谢与 MIT 许可原文
├── UPGRADE.md                                         # 本技能自升级与外部标杆吸收协议（S0→S5）
├── UPSTREAM-BASELINE.md                               # 演进基线、已否决项重看表、架构暗礁与演进简账
├── agents/
│   └── openai.yaml                                    # Codex 手动触发锁元数据
├── assets/
│   └── rule-vault-template/                           # 单一权威规则素材库起步包
│       ├── README.md                                  # 建库说明、目录约定与指针初始化指引
│       └── templates/
│           ├── rule-card-template.md                  # 冻结模板：规则素材卡/1
│           └── rule-evolution-template.md             # 冻结模板：规则演进/1
├── scripts/
│   └── doc-tool.mjs                                   # 统一零依赖 Node.js 只读引擎（inventory / check / snapshot）
├── references/
│   ├── protection-boundaries.md                       # 四档权限矩阵、9 项规则路径硬排除、跨链零读与归档剪枝
│   ├── proposal-template.md                           # 可批注 .md 提案单模板、全局 ID、双指纹与 5 条件闸门
│   ├── map-doc-workflow.md                            # 四路输入、5/5 准入与存量保护、职责优先识别与四级协同序
│   ├── sync-matrix.md                                 # 变更类型（含纯文档无 Git）→ 全树落点与去噪矩阵
│   ├── verification.md                                # 引擎契约、3A→3D 全周期保鲜、两层写后隔离与三张独立视图
│   └── rule-evolution-protocol.md                     # 单一权威库指针、四分支幂等、条件只读 03/ 与中断恢复
└── tests/
    └── doc-tool.test.mjs                              # 统一引擎正负控自动化回归测试套件
```

## 许可与致谢

本仓全部自主设计与重构内容采用 [MIT License](LICENSE)；早期参考来源 `KKKKhazix/khazix-skills` 的署名与完整 MIT 许可原文见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
