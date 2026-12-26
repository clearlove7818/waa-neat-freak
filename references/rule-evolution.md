# 规则进化素材库、6 维诊断尺与 `vault-tool.mjs` 协议

使命 B 全部存储、脱敏、并发锁、幂等、三级毕业分流、只读规则体检与原子结案均由唯一零依赖脚本 `scripts/vault-tool.mjs`（依托共享底座 `scripts/lib/core-guard.mjs`）确定性执行。本技能在任何模式下均**永久零修改**用户自定义规则链。

## 一、规则好坏 6 维诊断尺与三级毕业分流

提炼或评审规则素材卡时，先按以下 6 维定位真问题（另保留 `有效正向经验` 记录可复用好做法），**治则严格遵守「删冗余与合并 > 改窄旧句 > 降维转脚本/测试 > 新增条款」**：

| 维度（对应 `category` 枚举） | 典型症状 | 优先解法 |
| --- | --- | --- |
| `死引用` | 规则指向已删文件、退役脚本、失效路径或旧命令 | 直接删改死引用（多机同步规则中的跨机路径须先核实，勿仅凭单机缺失贸然建议删除） |
| `规则冲突` | 同层或跨层规则彼此打架，模型陷入随机遵从 | 明确单源裁决并删重 |
| `缺乏可执行标准` | 充斥「优雅、全面、高质量」等不可证伪空话 | 改写为可判过线的触发与验收条件，否则删除 |
| `多处重复` | 同一约束抄在多份规则或技能内导致漂移 | 收敛回唯一权威信源，其余只留单句外指 |
| `历史淹没过长` | 旧补丁堆积挤占上下文预算，稀释核心红线 | 压缩合并过时补丁，守住宿主预算上限 |
| `复发需转脚本或测试` | 同一机械失误靠文字提醒仍反复发生 | 降维转为确定性校验脚本或自动化回归测试 |

**三级毕业分流（`status --json` 自动输出 `triage_summary`）**：
- `script_or_test_candidates`：`category === "复发需转脚本或测试"` 的待聚合根事件——优先降维沉淀为校验脚本或单测，不直接堆长文字规则；
- `cross_project_promotions`：未落入第 1 档，且满足 `distinct_known_projects >= 2`、或 `category` 为 `死引用` / `规则冲突` 的根事件——进入《规则进化决策包》主推修订；
- `single_project_deferrals`：其余单项目零星待聚合根事件——默认暂缓观察，防止规则膨胀。

## 二、四档权限矩阵

| 档位与触发场景 | 业务文档 | 自定义规则链（项目 + 四端全局） | 规则素材库（`vault-tool.mjs`） |
| --- | --- | --- | --- |
| **档位 1 · 仅整理/更新文档** | 按使命 A 执行 | **零读零写** | **零调用**（连指针文件也不读） |
| **档位 2 · 勾选 `[Rk]` 或显式直录** | 同档位 1（素材库异常绝不阻断文档主干） | **零读零写** | 运行 `vault-tool.mjs capture`（硬脱敏、文件锁幂等、坏卡容错与未绑定降级） |
| **档位 3 · 显式触发「复盘规则素材」** | 零修改 | 默认 0 读；仅显式传入 `status --audit-rules` 时**只读核对目标规则体积、死路径与共存分歧**，**永久零写** | 运行 `vault-tool.mjs status [--include-card] [--audit-rules ...]`，输出《规则进化决策包》后**永久硬暂停** |
| **档位 4 · 技能外改规则后回库结案** | 本技能外执行 | 由用户亲自或在技能外另起授权任务修改 | 回到本技能运行 `vault-tool.mjs close [--dry-run]` 预检并原子写 `RE-*`、移卡 |

## 三、`scripts/vault-tool.mjs` 命令与确定性契约

指针默认位于 `~/.config/waa-neat-freak/rule_vault_root`（可通过 `WAA_NEAT_FREAK_CONFIG_DIR` 覆盖配置目录，或以 `--vault <dir>` 仅覆盖当次调用而不改指针）。脚本经 `assertSafeVaultLayout`（词法 + 64 跳深解析 + 子目录/指针软链禁令）拒绝任何落入 `.git`、受保护规则目录或符号链接子目录的库路径与指针路径。所有 CLI 语法错误（未知子命令、未知 `--flag`、参数吞并、缺值）统一返回退出码 **`64`**，`-v`/`--version` 输出 `5.1.0` 并返回 `0`。

```bash
node scripts/vault-tool.mjs --version
node scripts/vault-tool.mjs template <card|evolution> [--json]
node scripts/vault-tool.mjs init <vaultDir> [--bind] [--force-bind] [--json]
node scripts/vault-tool.mjs capture --input <jsonFile|-> [--vault <dir>] [--dry-run] [--json]
node scripts/vault-tool.mjs status [--vault <dir>] [--include-card] [--audit-rules] [--rule-file <path>...] [--rule-root <dir>] [--json]
node scripts/vault-tool.mjs close --input <jsonFile|-> [--vault <dir>] [--dry-run] [--json]
```

### 1. 建库与模板（`template` / `init`）
- `template card` 与 `template evolution` 输出唯一内置规范模板（`格式: "规则素材卡/1"` 与 `格式: "规则演进/1"`，支持 `--json`）。
- `init <vaultDir> [--bind]` 在 `.vault.lock` 文件锁保护下以 create-only 原子方式创建 `01-待聚合素材/`、`02-已吸收归档/`、`03-规则演进记录/`、`模板/` 与说明文档（绝不覆写既有文件，拒绝符号链接目录/指针）。`--bind` 仅在指针未绑定或指向同一真实路径时原子写入；指向别处或指针畸形时返回 `pointer_conflict`（退出码 `1`，须显式 `--force-bind` 才覆写）。

### 2. 存卡（`capture`）
- **必填 JSON 字段**：`idempotency_key`、`title`、`target_layer`（`doc-vibe-map`｜`项目规则`｜`四端全局规则`｜`跨技能协同`｜`waa-neat-freak`，输入自动兼容 v3 别名 `本技能自身` 并归一为 `waa-neat-freak`）、`category`（6 维诊断尺或 `有效正向经验`）、`project`（项目 slug 或 `未知`）、`trigger_fact`、`rule_gap`、`minimal_draft`、`falsifiable_case`、`scope_and_unknowns`；可选 `related_root`（默认 `无`）、`source_ref`（默认 `manual`）、`record_date`（经真实 UTC 日历校验，拒绝 `2026-02-30` 等非法日期）。缺字段或枚举非法报 `SCHEMA_INVALID`（退出码 `1`）。
- **硬脱敏闸门（`REDACTION_VIOLATION`）**：扫描全部字符串字段；命中以下 5 类即拒绝写盘（退出码 `1`，仅报字段与规则名，不回显原密文）：
  1. 本机绝对家目录路径（macOS 含数据卷前缀、Linux、WSL 及 Windows 正反斜杠用户目录绝对路径，须改写为 `~/` 或相对路径）；
  2. 密钥 token（OpenAI/Anthropic/Stripe `sk-*`/`rk_*`、GitHub `gh*`/`github_pat_*`、GitLab `glpat-*`、Slack `xox*-*`、AWS `AKIA*`/`ASIA*`、Google `AIza*`、JWT `eyJ*.*.*`）；
  3. `Bearer` 认证头与内嵌凭据 URI（如 `postgres://user:pass...`）；
  4. 私钥块（`-----BEGIN ... PRIVATE KEY-----`）；
  5. 凭据赋值（`.env` 风格 `*_API_KEY`/`*_SECRET`/`*_TOKEN`/`*_PASSWORD` 及 camelCase / 连字符 / 缩写形式，如 `apiKey`、`adminPass`、`DB_PASS`、`api-key`）。
- **并发锁、确定性幂等与坏卡容错**：落盘过程受 `.vault.lock` 文件锁与 `fsync` 独占原子写保护；v5.0 `content_hash` 纳入规范化 `project`（`sha256:<24hex>`），同时兼容匹配既有 v3/v4 卡的 9 元组哈希及 v3 64-hex `fact_hash`/`content_hash` 前缀：
  - 同 `idempotency_key` + 同 `project` + 同内容指纹 → `exact_retry`（`0`）；同键异容或异 `project` → `key_conflict`（`1`）；异键同 `fact_hash` 且 `related_root == "无"` → `duplicate_fact_candidate`（`2`）；其余原子写 `.tmp-R-*`、回读校验头与双哈希后非覆盖更名入 `01-待聚合素材/`（`persisted`，`0`）。
  - 既有坏卡、重复 `card_id` 或非法 `target_layer`（含 `toString`/`__proto__` 原型链防崩溃）记入 `malformed_cards[]` 警告，**绝不锁库阻断**正常存卡；若 `02-已吸收归档/` 存在但遇 `EACCES` 不可读，则安全降级为 `draft_not_persisted`（`reason: "archived_dir_unreadable"`），绝不绕过跨目录查重。
- **未绑定透明降级**：指针 `unbound` / `invalid` / 不可写或 `--dry-run` 时返回 `status: "draft_not_persisted"` 与 `状态: "暂未入库"` 的脱敏草稿及 `init --bind` 指引，绝不静默切库或阻断使命 A。

### 3. 复盘决策包（`status`）、显式只读规则体检（`--audit-rules`）与原子结案（`close`）
- **状态与三级分流（`status`）**：运行 `status --json` 返回各 `target_layer` 的 `root_event_count`、`distinct_known_projects`、`triage_summary`（三级毕业分流）、`interrupted_moves[]`、`malformed_cards[]` 与 `orphan_temps[]`；传入 `--include-card` 时在每条待聚合卡附加 `content_hash`、`fact_hash`、`idempotency_key` 与正文摘要。
- **档位 3 显式只读规则体检（`--audit-rules`）**：默认 `status` **零读取**任何用户规则文件；仅在显式传入 `--audit-rules`（配合可重复 `--rule-file <path>` 或可选 `--rule-root <dir>`）时执行 **100% 只读体检（永久 0 写盘）**：读取前经共享 `isCredentialFilePath` 守卫统一拒绝全部凭据文件（`.env*`/`id_rsa*`/`opencode.json`/`mcp_config.json`/`.mcp.json`/`*.key`/`*.pem`/`credentials.json`/`secrets.*`/`.npmrc`/`.pypirc`），自动发现项目规则（覆盖官方 `<project>/.claude/CLAUDE.md`、`.md` 与 `.mdc` 规则文件如 `.cursor/rules/*.mdc`，以及指向合法 `.md`/`.mdc` 的安全规则软链，非 `.md`/`.mdc` 软链目标记入 `refused_files`），逐份核对宿主预算（**`CLAUDE.md` 族 `200` 行 / `AGENTS.md` 与 `AGENTS.override.md` `32 KiB`（`32768` 字节；该上限作用于从仓根到当前工作目录的合并指令链，单文件审计仅为下界）/ `GEMINI.md` 及其他 `.md`/`.mdc` 规则 `24 KB`（`24576` 字节）**），记录软链元数据（`is_symlink` / 脱敏 `symlink_target`）并以 `stat`-only 检出死路径引用（输出自动将本机家目录脱敏为 `~/`）；同项目内若 `CLAUDE.md` 族与 `AGENTS.md` 并存却未建立软链或相对 `@AGENTS.md` 引入，额外输出 `coexistence_warnings`（`CLAUDE_AGENTS_UNLINKED_COEXISTENCE`），返回 `rule_audit: { audited_files, over_budget_count, dead_path_count, coexistence_warnings, refused_files }`。输出《规则进化决策包》后**永久硬暂停**。
- **预检原子结案（`close`）**：用户在技能外改完规则后回到本技能，经 `close --input - [--dry-run]` 传入 `decision`（`adopted`｜`rejected`｜`followup_archived`｜`deferred`）、`title`、`card_ids`、`target_rules`、`summary`、`diff_or_note`、`verification`、`revisit_trigger`：
  - 支持 `--dry-run` 零写盘全量预检（返回 `status: "dry_run_ready"`，退出码 `0`）；
  - 写前加 `.vault.lock` 锁并执行全量预检：拦截终态倒转（卡片已归档或已绑定不同终态 `RE-*` 时报 `CARD_ALREADY_CLOSED`，退出码 `1`）、拦截无哈希旧 `RE-*` 标题/决定冲突（`DECISION_KEY_CONFLICT`），并在写 `RE-*` 与移任何一张卡**之前**检查全部目录可写性（`VAULT_UNAVAILABLE`）与 `02/` 目标文件名碰撞（`MOVE_CONFLICT`），避免半写脏态；
  - 预检通过后按 `decision_key`（兼容匹配 v3 无日期三段式 `<decision>|<hash>|<ref>` 与带前缀三段式键）幂等写入或复用 `03-规则演进记录/RE-*`，并对 `adopted`/`rejected`/`followup_archived` 以非覆盖 `renameSync` 将卡片从 `01/` 移至 `02/`（`deferred` 原地保留，重跑相同 `close` 载荷可自动补完历史中断移卡，全程绝不 `rm`）。

### 4. `v3.0.0` 历史素材库只读与续用兼容
- 读取阶段自动识别 v3 `followup_archived` 演进记录并纳入 `interrupted_moves` 追踪；
- 读取 v3 `项目归属更正`（含不可变根卡 + 独立更正补充卡的 `"proj-old → proj-new"` 场景）时按根事件有效项目覆盖旧误记项目，避免虚增 `distinct_known_projects` 与错误晋升；
- 读取与 `capture` 自动将 v3 `目标对象: "本技能自身"` 归一至 `waa-neat-freak`；
- 幂等与查重兼容 v3 64-hex `fact_hash`/`content_hash` 前缀及无日期三段式 `decision_key`（`<decision>|<hash>|<ref>`）。
