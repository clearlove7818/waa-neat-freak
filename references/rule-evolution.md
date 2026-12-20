# 规则进化素材库、6 维诊断尺与 `vault-tool.mjs` 协议

使命 B 全部存储、脱敏、幂等与结案动作均由唯一零依赖脚本 `scripts/vault-tool.mjs` 确定性执行（无手工算哈希，无纸面空转协议）。本技能在任何模式下均**永久零修改**用户自定义规则链。

## 一、规则好坏 6 维诊断尺（删并优先于硬增）

提炼或评审规则素材卡时，先按以下 6 维定位真问题（另保留 `有效正向经验` 记录可复用好做法），**治则严格遵守「删冗余与合并 > 改窄旧句 > 降维转脚本/测试 > 新增条款」**：

| 维度（对应 `category` 枚举） | 典型症状 | 优先解法 |
|---|---|---|
| `死引用` | 规则指向已删文件、退役脚本、失效路径或旧命令 | 直接删改死引用 |
| `规则冲突` | 同层或跨层规则彼此打架，模型陷入随机遵从 | 明确单源裁决并删重 |
| `缺乏可执行标准` | 充斥「优雅、全面、高质量」等不可证伪空话 | 改写为可判过线的触发与验收条件，否则删除 |
| `多处重复` | 同一约束抄在多份规则或技能内导致漂移 | 收敛回唯一权威信源，其余只留单句外指 |
| `历史淹没过长` | 旧补丁堆积挤占上下文预算，稀释核心红线 | 压缩合并过时补丁，守住宿主预算上限 |
| `复发需转脚本或测试` | 同一机械失误靠文字提醒仍反复发生 | 降维转为确定性校验脚本或自动化回归测试 |

## 二、四档权限矩阵

| 档位与触发场景 | 业务文档 | 自定义规则链（项目 + 四端全局） | 规则素材库（`vault-tool.mjs`） |
|---|---|---|---|
| **档位 1 · 仅整理/更新文档** | 按使命 A 执行 | **零读零写** | **零调用**（连指针文件也不读） |
| **档位 2 · 勾选 `[Rk]` 或显式直录** | 同档位 1（素材库异常绝不阻断文档主干） | **零读零写** | 运行 `vault-tool.mjs capture`（硬脱敏、幂等、坏卡容错与未绑定降级） |
| **档位 3 · 显式触发「复盘规则素材」** | 零修改 | **仅只读核对聚类指向的目标规则与体积预算**；零写 | 运行 `vault-tool.mjs status`，输出《规则进化决策包》后**永久硬暂停** |
| **档位 4 · 技能外改规则后回库结案** | 本技能外执行 | 由用户亲自或在技能外另起授权任务修改 | 回到本技能运行 `vault-tool.mjs close` 原子写 `RE-*` 并移卡 |

## 三、`scripts/vault-tool.mjs` 命令与确定性契约

指针默认位于 `~/.config/waa-neat-freak/rule_vault_root`（可通过环境变量 `WAA_NEAT_FREAK_CONFIG_DIR` 覆盖配置目录，或以 `--vault <dir>` 仅覆盖当次调用而不改指针）。脚本同时以词法路径与 `realpathSync` 拒绝任何落在 `.git` 或受保护规则目录内的库路径。

```bash
node scripts/vault-tool.mjs template <card|evolution>
node scripts/vault-tool.mjs init <vaultDir> [--bind] [--force-bind] [--json]
node scripts/vault-tool.mjs capture --input <jsonFile|-> [--vault <dir>] [--dry-run] [--json]
node scripts/vault-tool.mjs status [--vault <dir>] [--json]
node scripts/vault-tool.mjs close --input <jsonFile|-> [--vault <dir>] [--json]
```

### 1. 建库与模板（`template` / `init`）
- `template card` 与 `template evolution` 输出唯一内置规范模板（`格式: "规则素材卡/1"` 与 `格式: "规则演进/1"`）。
- `init <vaultDir> [--bind]` 以 create-only 模式创建 `01-待聚合素材/`、`02-已吸收归档/`、`03-规则演进记录/`、`模板/` 与说明文档（绝不覆写既有文件）。`--bind` 仅在指针未绑定或指向同一真实路径时写入；指向别处或指针畸形时返回 `pointer_conflict`（退出码 `1`，须显式 `--force-bind` 才覆写）。

### 2. 存卡（`capture`）
- **必填 JSON 字段**：`idempotency_key`、`title`、`target_layer`（`doc-vibe-map`｜`项目规则`｜`四端全局规则`｜`跨技能协同`｜`waa-neat-freak`）、`category`（6 维诊断尺或 `有效正向经验`）、`project`（项目 slug 或 `未知`）、`trigger_fact`、`rule_gap`、`minimal_draft`、`falsifiable_case`、`scope_and_unknowns`；可选 `related_root`（默认 `无`）、`source_ref`（默认 `manual`）、`record_date`。缺字段或枚举非法报 `SCHEMA_INVALID`（退出码 `1`）。
- **硬脱敏闸门（`REDACTION_VIOLATION`）**：扫描全部字符串字段；命中本机绝对家目录路径（macOS / Linux / Windows 用户目录绝对路径，须改写为 `~/` 或相对路径）、密钥 token（`sk-`/`gh*`/`AKIA`/`AIza`）、`Bearer` / 私钥块或 `.env` 密钥赋值即拒绝写盘（退出码 `1`，仅报字段与规则名，不回显原密文）。
- **确定性幂等与坏卡容错**：脚本规范化计算 `fact_hash` 与 `content_hash`，扫描 `01/` 与 `02/`：
  - 同 `idempotency_key` + 同 `content_hash` → `exact_retry`（`0`）；同键异内容 → `key_conflict`（`1`）；异键同 `fact_hash` 且 `related_root == "无"` → `duplicate_fact_candidate`（`2`）；其余原子写 `.tmp-R-*`、回读校验头与双哈希后非覆盖更名入 `01-待聚合素材/`（`persisted`，`0`）。
  - 既有坏卡或手改缺键卡记入 `malformed_cards[]` 警告，**绝不锁库阻断**正常存卡。
- **未绑定透明降级**：指针 `unbound` / `invalid` / 不可写或 `--dry-run` 时返回 `status: "draft_not_persisted"` 与 `状态: "暂未入库"` 的脱敏草稿及 `init --bind` 指引，绝不静默切库或阻断使命 A。

### 3. 复盘决策包（`status`）与外部结案（`close`）
- **复盘**：先跑 `status --json` 读取各 `target_layer` 的 `root_event_count`（按 `related_root` 归并独立事件）、`distinct_known_projects`（排除 `未知`）、`interrupted_moves[]`、`malformed_cards[]` 与 `orphan_temps[]`；仅对聚类明确指向的目标规则做只读条款与体积预算核对（**AGY 规则 `24 KB` / Codex `AGENTS.md` `32 KiB` / `CLAUDE.md` `200` 行**），输出《规则进化决策包》后**永久硬暂停**。
- **结案**：用户在技能外改完规则后回到本技能，经 `close --input -` 传入 `decision`（`adopted`｜`rejected`｜`deferred`）、`title`、`card_ids`、`target_rules`、`summary`、`diff_or_note`、`verification`、`revisit_trigger`；先过硬脱敏，再按 `decision_key` 幂等写入或复用 `03-规则演进记录/RE-*`，并对 `adopted`/`rejected` 以非覆盖 `renameSync` 将卡片从 `01/` 移至 `02/`（`deferred` 原地保留，自动补完历史中断移卡，全程绝不 `rm`）。
