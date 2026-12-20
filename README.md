# waa-neat-freak

手动三锁（`MANUAL-ONLY`）的正交双引擎 Agent Skill（`v4.0.1`），以零依赖只读引擎 `scripts/doc-tool.mjs` 驱动活文档蒸馏、存量冷审计与 Handoff 防丢核销，以零依赖脚本 `scripts/vault-tool.mjs` 承接显式规则素材库沉淀与复盘，全程死守「绝不修改用户自定义规则链」硬边界。

本技能持续以开源 [`KKKKhazix/khazix-skills`](https://github.com/KKKKhazix/khazix-skills)（`neat-freak/`，MIT）作为上游演进参考并支持一句话只读同步评估（见 [UPGRADE.md](UPGRADE.md) 与 [UPSTREAM-BASELINE.md](UPSTREAM-BASELINE.md)），署名与完整 MIT 许可原文见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 双核心使命与上游同步

1. **使命 A · 活文档蒸馏与冷审计（`scripts/doc-tool.mjs`）**
   - 覆盖**任务后蒸馏**与**存量冷审计**两种场景，兼容单篇、多单篇与 `doc-vibe-map` 地图树，有无 Git 均适用。
   - 遵循「你是编辑，不是记录员」、四级证据阶梯、绝对日期防腐坏、5 准入/5 拒收与存量保护、双向残名清扫及双轨改进建议。
   - 统一经 `inventory → verify（写前门禁）→ 写母本 → check（承接与 --retired 扫残）→ Handoff 核销 → verify --after` 输出三张互不撒谎独立视图与 `Δ lines`。
2. **使命 B · 规则进化素材库（`scripts/vault-tool.mjs`，仅显式触发）**
   - 仅在用户勾选提案 `[Rk]`、手工直录或发起复盘时运行；内置模板、硬脱敏闸门、规范哈希幂等、坏卡容错与未绑定 `状态：暂未入库` 降级，绝不阻断使命 A。
   - 复盘按 6 维诊断尺与体积预算输出《规则进化决策包》后**永久硬暂停**，由用户在技能外改完规则后再回库 `close` 原子归档。
3. **升级路由 · 一句话上游同步（[UPGRADE.md](UPGRADE.md)）**
   - 显式调用并说明上游 `neat-freak` 或 `doc-vibe-map` 有更新时，自动绕过素材库、只读对比本地上游雷达或远端差异，输出四段式决策包并在 0 写盘处硬暂停。

## 运行前提与四端调用

- **运行时**：宿主仅需 **Node.js >= 18**（零 npm 外部依赖）；无 Node 时诚实降级为手工抽检（`manual_partial`）。
- **四端零强依赖**：独立运行于 Claude Code、OpenAI Codex、OpenCode 与 Antigravity CLI；未挂载 `doc-vibe-map`、`waa-relax-go` 或 `tech-doc-style-chinese` 时以内置 5 条兜底红线自足、静默跳过未装技能。

| 客户端 | 手动显式调用入口 |
|---|---|
| **Claude Code / OpenCode / Antigravity CLI** | `/waa-neat-freak ...` |
| **OpenAI Codex** | `$waa-neat-freak ...` |

常用口令示例（Codex 将 `/waa-neat-freak` 替换为 `$waa-neat-freak`）：

```text
# 1. 使命 A：任务后收尾或存量冷审计
/waa-neat-freak 目标目录：<文档目录>；以 <代码仓或最终产物路径> 为基线对齐活文档并核销 handoff 中的 <任务X>
/waa-neat-freak 好久没收拾了，对 <文档目录> 做一次冷审计并列出冗余副本与过期表述

# 2. 使命 A：按批注后的 .md 提案单落盘
使用 /waa-neat-freak 按批注后的提案执行落盘：<提案文件路径>

# 3. 使命 B：显式复盘规则素材库（只出决策包，永久不改规则）
/waa-neat-freak 复盘规则素材

# 4. 升级路由：一句话上游同步评估（只读出决策包，0 写盘）
/waa-neat-freak neat-freak 有更新，waa-neat-freak 需要做适配更新
```

## 引擎命令与回归自测

```bash
# 运行完整自动化回归测试
node --test tests/neat-freak.test.mjs

# 活文档只读引擎（盘点 / 体检 / 快照 / 写前与写后门禁）
node scripts/doc-tool.mjs inventory [targetDir] [--scope <rel>] [--archive-dir <dir>] [--code-repo <dir>] [--json]
node scripts/doc-tool.mjs check [targetDir] [--scope <rel>] [--archive-dir <dir>] [--code-repo <dir>] [--retired <t1,t2>] [--json]
node scripts/doc-tool.mjs snapshot <file...> [--json]
node scripts/doc-tool.mjs verify [targetDir] [--proposal <file>] [--expect <spec>...] [--evidence <spec>...] [--after] [--json]

# 规则素材库引擎（模板 / 初始化绑定 / 存卡 / 状态聚合 / 结案移卡）
node scripts/vault-tool.mjs template <card|evolution>
node scripts/vault-tool.mjs init <vaultDir> [--bind] [--force-bind] [--json]
node scripts/vault-tool.mjs capture --input <jsonFile|-> [--vault <dir>] [--dry-run] [--json]
node scripts/vault-tool.mjs status [--vault <dir>] [--json]
node scripts/vault-tool.mjs close --input <jsonFile|-> [--vault <dir>] [--json]
```

## 目录结构（13 文件精简净仓）

```text
waa-neat-freak/
├── SKILL.md                           # 手动三锁总控入口（v4.0.1，≤ 105 行）
├── README.md                          # 定位说明、四端调用、双引擎命令与目录索引
├── LICENSE                            # 本仓 MIT 许可
├── THIRD_PARTY_NOTICES.md             # 上游 khazix-skills 署名与 MIT 许可原文
├── UPGRADE.md                         # 一句话上游同步与受控升级协议（S0→S5，只读硬暂停）
├── UPSTREAM-BASELINE.md               # 上游依赖索引、7 项已吸收精华映射、重看表与演进简账
├── agents/
│   └── openai.yaml                    # Codex 手动触发锁元数据
├── scripts/
│   ├── doc-tool.mjs                   # 零依赖只读活文档引擎（inventory / check / snapshot / verify）
│   └── vault-tool.mjs                 # 零依赖规则素材库引擎（template / init / capture / status / close）
├── references/
│   ├── distillation-guide.md          # 编辑心智、证据阶梯、5/5 与存量保护、doc-vibe-map 落点与双轨建议
│   ├── proposal-and-gate.md           # 审阅路由、.md 提案骨架、doc-tool.mjs 隔离墙与 25 项诊断码
│   └── rule-evolution.md              # 规则 6 维诊断尺、四档权限矩阵与 vault-tool.mjs 契约
└── tests/
    └── neat-freak.test.mjs            # 双引擎正负控自动化回归测试套件
```

## 许可与致谢

本仓自主设计与重构内容采用 [MIT License](LICENSE)；上游开源参考 `KKKKhazix/khazix-skills`（`neat-freak/`）的完整署名与 MIT 许可原文见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
