# 感知路由、冻结机锁、门禁契约与 30 项诊断码全表

本文件定义使命 A 的 `sense` 自动感知、审阅与审批路由、`freeze` 机锁与无哈希决策卡、兼容 `.md` 提案骨架、`scripts/doc-tool.mjs` 命令契约与全部 30 项诊断码。

## 一、零参数自动感知（`sense`）与审阅审批路由

1. **Step 0 · 现场自动感知（`sense`）**：用户零参数调用 `/waa-neat-freak`（或未指明模式）时，运行 `node scripts/doc-tool.mjs sense [targetDir] [--code-repo <dir>] [--json]`。引擎 100% 只读扫描 `.scratch/*.lock.json`、`.scratch/P-*.md`、Git 变更、活 Handoff 与 `stale_copy_candidates`，返回 `recommended_mode`（`resume_lock` | `post_task_distill` | `cold_audit`）、`in_flight_locks`、`in_flight_proposals` 与 3 行直白中文 `summary_lines`。先向用户展示 3 行摘要再推进。
2. **首选通道 · 机锁 + 无哈希决策卡（`freeze` → 对话审批 → `verify --lock`）**：
   - 运行 `node scripts/doc-tool.mjs freeze [targetDir] --plan <jsonFile|-> [--out <lockPath>] [--code-repo <dir>] [--dry-run] [--json]`，引擎自动完成受保护路径零读拒访、拒绝符号链接 `.scratch` 逃逸、采集目标 `pre_sha`/`pre_lines`/`pre_bytes`/`pre_literals`、解析依据（含 `git:<repo>@HEAD`）与可选 `handoff` 快照，以 `exclusive` 原子方式写入 `<targetDir>/.scratch/P-<project>-<YYYYMMDD>-<6hex>.lock.json`（`--out` 仅允许落在安全 `<targetDir>/.scratch/` 或安全非受保护 `/tmp`；`--dry-run` 零写盘）。
   - **`--plan` 严格 JSON 输入 Schema**：顶层仅允许可选 `project`（非空字符串）、可选 `handoff`（非空字符串或 `{ path }`）与必填非空 `items[]`；每条 item 仅允许可选 `id`（默认按序 `C1`…）、可选 `title`（或兼容别名 `summary`）、可选 `temporality`（默认 `现状核实`）、必填非空 `targets[]`、必填非空 `evidences[]`、可选 `handoff_todos[]` 与可选 `approved_removals[]`。凡出现未知键、非法标量/嵌套元素类型、缺失/空/非数组 `evidences`，或任一 `targets[]`/`handoff` 逃逸出 `targetDir`，`freeze` 一律以结构化 JSON 错误 `INVALID_PLAN`（退出码 `1`）拒收（示例见下方 JSON）。
   - **机锁本地完整性校验与 `verify` 核验**：`.lock.json` 为每份目标快照及 `handoff_snapshot` 写入 `snapshot_seal`、为每条 item 写入 `item_seal`、并在顶层写入集合 `lock_seal`（本地无密钥 SHA-256 完整性校验，用于拦截手工误改、字段缺失与结构损坏，非外部密钥签名）；锁单遭误改或损坏时，`verify --lock` 返回结构化 JSON 错误 `INPUT_INVALID`（退出码 `1`）；写后 `verify --after` 兼容单 SHA（`<path>@<post>`）与双 SHA（`<path>@<pre>-><post>`）两种 `--expect` 规格，并在提供显式 `pre->post` 时强制核对 `pre_sha` 一致性，同时自动解析 `handoff.md` 的 `delta_lines`/`delta_bytes`。
   - 同时输出 `decision_card_markdown`：**每条 `<= 5` 行直白中文、零哈希噪声**（仅呈变更结论、目标文档、依据摘要与关联待办）。用户直接在对话批复（如「全部批准」「跳过 C2」「仅批 C1,C3」），调用 `verify --lock <file> [--approve <C1,C2>] [--skip <C3>]` 执行同等 5 条件 Fail-Closed 门禁。

```json
{
  "project": "demo",
  "handoff": "docs/handoff.md",
  "items": [
    {
      "id": "C1",
      "title": "同步 2026-12-24 现行接口结论",
      "temporality": "现状核实",
      "targets": ["README.md"],
      "evidences": ["git:code-repo@HEAD", "src/api.mjs"],
      "handoff_todos": ["同步接口文档"],
      "approved_removals": ["--legacy-flag"]
    }
  ]
}
```
3. **兼容通道 · 可批注 `.md` 提案单（`--proposal`）与小体量对话确认**：
   - 保留完整可批注 `.md` 提案通道（适用用户显式要求文件批注、或续跑既有 `.scratch/P-*.md` / v3 遗留提案）。`parseProposal` 自动剥离 BOM，兼容 v4 简洁骨架及 v3 带括号字段名（如 `Handoff 快照（\`handoff_snapshot\`）`、`拟写目标（\`target_snapshots\`）`、`关键依据（\`evidence_snapshots\`）`）与第 2 节 `### 1. \`<path>\`` 标题格式。
   - 显式直改仍强制执行写前与写后 `verify`、受保护隔离墙、先母本后 Handoff 落盘序与两击停损。

## 二、兼容可批注 `.md` 提案单标准骨架（匹配 `doc-tool.mjs verify --proposal`）

```markdown
# 活文档对齐提案（P-<project>-<YYYYMMDD>-<shortid>）
> **Handoff 快照**：`<path>@<sha12>`

## 一、拟落盘结论与依据
- [x] **[C1]** <精炼现行结论，含绝对日期>
  - 时效属性：现状核实
  - 拟写目标：`<path>@<sha12|ABSENT>`
  - 关键依据：`<path>@<sha12>`
  - 关联 Handoff 待办：<原待办摘要或 无>
  > 批注：

## 二、目标文档改动清单
- [x] `<path>`：<改动摘要> (来自 [C1])
  > 批注：

## 三、已过滤的过程噪音（仅留痕，不落盘）
- <按 5 拒收过滤的草稿或过程日志摘要>

## 四、争议项、存量瘦身与冗余副本清理（默认不执行）
- [ ] **[D1]** <争议说明，或已核实零独有事实、拟用 trash 移除的冗余副本>

## 五、规则进化建议候选（默认不入库）
- [ ] **[R1]** <跨会话规则摩擦摘要与建议落层>

> 批注完成后手动恢复：Claude Code / OpenCode / Antigravity 用 `使用 /waa-neat-freak 按批注后的提案执行落盘：<提案文件路径>`；Codex 用 `使用 $waa-neat-freak 按批注后的提案执行落盘：<提案文件路径>`。
```

> 字段字面值约定：`Handoff 快照` 无活交接时写 `无`；`时效属性` 仅取 `现状核实`（默认）或 `固定历史快照`（仅用户显式声明）；`关键依据` 支持 `<path>@<sha12>`、`git:<repo>@<sha>` 或 `口述依据`；任何非空 `> 批注：` 均触发 Fail-Closed 跳过待处理。SHA 规格须为 `ABSENT` 或 `7–64` 位十六进制（空 SHA 或不足 7 位报 `INVALID_SPEC`，退出码 `1`）。

## 三、`scripts/doc-tool.mjs` 命令、裁决与保护边界

```bash
node scripts/doc-tool.mjs --version
node scripts/doc-tool.mjs sense [targetDir] [--code-repo <dir>] [--json]
node scripts/doc-tool.mjs inventory [targetDir] [--scope <rel>] [--archive-dir <dir>] [--code-repo <dir>] [--max-display <n>] [--max-scan <n>] [--json]
node scripts/doc-tool.mjs check [targetDir] [--scope <rel>] [--archive-dir <dir>] [--code-repo <dir>] [--retired <t1,t2>] [--max-scan <n>] [--json]
node scripts/doc-tool.mjs snapshot <file...> [--json]
node scripts/doc-tool.mjs freeze [targetDir] --plan <jsonFile|-> [--out <lockPath>] [--code-repo <dir>] [--dry-run] [--json]
node scripts/doc-tool.mjs verify [targetDir] [--lock <file>] [--approve <C1,C2>] [--skip <C3>] [--proposal <file>] [--expect <spec>...] [--evidence <spec>...] [--after] [--scope <rel>] [--code-repo <dir>] [--archive-dir <dir>] [--retired <t1,t2>] [--max-scan <n>] [--json]
```

- **写前 / 写后 `verify` 门禁**：
  - 写前（无 `--after`）支持 `--lock`（配合 `--approve`/`--skip`）或 `--proposal` 或直接 `--expect`/`--evidence`，对每条 `[Ck]` 判定 5 条件 Fail-Closed 闸门（拒绝原因 `UNCHECKED`、`SECTION2_UNCHECKED`、`SECTION2_MISSING`、`SECTION2_TARGET_MISMATCH`、`MISSING_TARGET_SNAPSHOT`、`MISSING_EVIDENCE_SNAPSHOT`、`HAS_ANNOTATION`、`PROTECTED_TARGET`、`TARGET_DRIFTED`、`EVIDENCE_DRIFTED`），输出 `executable_items`、`skipped_items` 与 `eligible_handoff_todos`。
  - 写后（`--after`）联动 `check`（含 `--scope`、`--max-scan`、`--retired`），校对 `--expect`（支持 `<path>@<sha12|ABSENT>`、`<path>@<pre>-><post>` 与可选 `:pre_lines:pre_bytes`；多目标漏写报 `PARTIAL_TARGET_UNWRITTEN`）并强制执行四项硬护栏：
    1. **`UNAUTHORIZED_TARGET_WRITE`**：拒绝不属于任何可执行 `[Ck]` 或合法 `handoffSnapshot` 的越权 `--expect` 目标（退出码 `1`）；
    2. **`UNDECLARED_LITERAL_LOSS`**：当 `--lock` 含 `pre_literals` 时，比对写入前后活跃区反引号硬字面量（命令、仓内路径、`--flag`、`UPPER_SNAKE` 键），凡未列于 `--retired` 或条目 `approved_removals` 却静默消失者立即失败，并在文件桶输出 `undeclared_literal_losses`；
    3. **`CHECK_FAILED` 逐文件与全局归因及 `handoff` 闭环校验**：将单文件与树级（`file: "."`）`check.errors`（含 `UNKNOWN_CONTRACT_ROLE`）归因至受影响文件桶（`check_ok: false`、`check_errors`）与 `view1_items`（`CHECK_FAILED`），只要全局存在任意 `check` 阻断（含跨文件断锚）即强制阻断 `view3_handoff_todos`；同步严校 `handoffSnapshot`（受保护报 `PROTECTED_TARGET`、未传 `--expect` 却漂移报 `HANDOFF_DRIFTED`、0 条可核销待办却改写报 `UNAUTHORIZED_HANDOFF_WRITE`）；
    4. **跳过项隔离**：全部未写跳过条目（含因 `TARGET_DRIFTED` 写前跳过）的目标归 `role: "untouched_skipped"`，外部既有漂移绝不连坐污染独立已批准项。
  - 输出 `deltas`（`delta_lines` / `delta_bytes`）及三张互不撒谎独立视图：`view1_items`（`verified` / `failed` / `skipped`）、`view2_files`（单文件实证归因，含 `role`/`write_ok`/`evidence_valid`/`check_ok`/`undeclared_literal_losses`）、`view3_handoff_todos`（仅在关联条目全过且 `check` 无阻断且 Handoff 有效时才准报 `closed` / `ready_to_close`，否则 `blocked`）。
- **裁决 `verdict` 与退出码（`check` 四态 vs `verify` 三态）**：
  - **`check` 4 态**：`full_pass`（`0`，全量覆盖且零错零阻断）；`partial_pass`（`2`，已扫范围零错零阻断但覆盖不完整——触发 `--max-scan` 上限、`--scope <rel>` 子集扫描［自动向祖先探针树干防误报 `MISSING_TRUNK`］、`unreadable_dirs` 或无 Node 降级 `manual_partial`，**禁宣全树通过**）；`blocked`（`1`，存在 5 类阻断告警）；`failed`（`1`，存在 15 类硬错）。
  - **`verify` 3 态**：`passed`（`0`，写前门禁或写后全量验证通过）；`partial_pass`（`2`，`--after` 核心门禁通过但联动 `check` 返回 `partial_pass`）；`failed`（`1`，门禁失败、硬错、漂移、越权写或反丢校验失败）。
  - **严格 CLI 解析**：`doc-tool.mjs` 与 `vault-tool.mjs` 共用 `parseStrictCli`，`-h`/`--help` 与 `-v`/`--version` 返回 `0`，未知子命令、未知参数、参数吞并或非法整数统一返回 **`64`**。
- **受保护规则与凭据零读边界（词法 + 64 跳 `resolveDeepPath` 双检，打开前即拒读）**：
  - 9 类项目规则与定制配置：文件 `AGENTS.md`、`AGENTS.override.md`、`AGENTS.local.md`、`CLAUDE.md`、`CLAUDE.local.md`、`GEMINI.md`、`.cursorrules`、`.windsurfrules`、`copilot-instructions.md`、`hooks.json`、`plugin.json`（大小写不敏感），及目录 `.agents/`、`.agent/`、`_agents/`、`_agent/`、`.claude/`、`.codex/`、`.gemini/`、`.opencode/`、`.cursor/`、`.windsurf/`、`.qoder/`、`.trae/`、`.iflow/`、`.codebuddy/`、`.github/instructions/`（含 Antigravity 下划线工作区目录；同规则同步覆盖去后缀的受保护 `*.md(x).(bak|orig)` 备份零读防护）。
  - 四端全局规则根：`~/.claude`（含 `$CLAUDE_CONFIG_DIR`）、`~/.codex`（含 `$CODEX_HOME`）、`~/.gemini`（含可选 `$GEMINI_CLI_HOME`）、`~/.config/opencode`（含 `$XDG_CONFIG_HOME/opencode`）；空白环境变量自动忽略、不回退当前目录，POSIX 小写前缀比对免疫 APFS 大小写绕过。
  - 凭据与密钥文件（0 字节读取，`snapshot` 返回 `protected_rule_refused: true`，由统一 `isCredentialFilePath` 守卫）：`.env` 与 `.env.*`（豁免 `.env.example` / `.env.sample` / `.env.template`）、`opencode.json` / `opencode.jsonc`、`mcp_config.json` / `.mcp.json`、`.npmrc`、`.pypirc`、`credentials.json`、`secrets.*`（覆盖 `secrets.json` / `secrets.yaml` / `secrets.yml` / `secrets.toml` / `secrets.env` 等）、`*.pem` / `*.key` / `*.p12` / `*.pfx` 及全部 `id_rsa*` / `id_ed25519*` / `id_ecdsa*` / `id_dsa*`（含 `_prod`/`_work`/`.pub`/`.bak` 等后缀变体）。
- **两击停损**：Step 3 `check` 报错时至多定向修 2 轮（每轮修前复验目标未外部漂移）；第 2 轮仍不通过即停手，严禁核销 Handoff，如实交付三视图报告。
- **反绕过门禁红线**：允许运行项目既有授权的文档或链接检查命令辅助核验，但严禁通过注释报错、调松规则阈值、将真问题塞入历史小节或滥用 `approved_removals` 来规避 `check` 与 `verify` 门禁。

## 四、30 项诊断码全表（15 Errors + 5 Blocked + 10 Advisory）

| 诊断码 | 级别 | 触发条件与处置 |
| --- | --- | --- |
| `BROKEN_LINK` | Error (`failed`) | 相对链接目标不存在（非受保护规则权限问题；支持括号路径与徽章外链解包，忽略 HTML 注释与 GFM 脚注）；修正路径或删除死链 |
| `BROKEN_ANCHOR` | Error (`failed`) | 目标 Markdown 内找不到对应 GitHub slug 标题或显式锚点；核对标题并修复 |
| `MISSING_BASELINE` | Error (`failed`) | 地图树树干缺少唯一 `#baseline` 锚点（HTML 注释内不计）；在树干补齐 |
| `DUPLICATE_BASELINE` | Error (`failed`) | 单文件内出现 `>= 2` 个 `#baseline`，或树内多处声明基线；合并为唯一锚点 |
| `MISPLACED_BASELINE` | Error (`failed`) | 地图树内非树干角色（分枝/台账）声明了 `#baseline`；移回树干 |
| `MISSING_TRUNK` | Error (`failed`) | 存在分枝或台账但缺少确认的树干（`--scope` 子目录自动探测祖先树干避免误报）；补齐树干契约头 |
| `DUPLICATE_TRUNK` | Error (`failed`) | 同一地图树内存在 `>= 2` 份 `trunk` 文档；仅保留唯一树干，其余改回分枝或单篇 |
| `HANDOFF_FORBIDDEN_BASELINE` | Error (`failed`) | 活 Handoff 文档包含 `#baseline`；移除基线锚点 |
| `PROCESS_ARCHIVE_LINK` | Error (`failed`) | 现役母本链向 `--archive-dir` 归档目录（含编码或 `../` 绕过）；脱壳内化结论并删链 |
| `VIBE_MAP_REVERSE_HANDOFF` | Error (`failed`) | 长期母本反向链向活 Handoff；移除反向链接 |
| `UNREADABLE_FILE` | Error (`failed`) | 活跃文档、非受保护链接目标因权限（`EACCES`/`EPERM`）无法读取，或 `targetDir` 内非受保护、非忽略且非归档的断链 `.md` 软链无法解析（`BROKEN_SYMLINK`）；排查权限、编码损坏或修复断链软链 |
| `VIBE_MAP_MISSING_STOPLINE` | Error (`failed`) | 带契约头的 `trunk` / `branch` 缺少双区停视线 `---`；在契约头后补齐停视线 |
| `VIBE_MAP_UPPER_LINK` | Error (`failed`) | 带契约头文档上区（含标题后、契约头前区域）出现 Markdown 链接、已定义引用链接或 `<https://...>` 自动链接；移至下区或改写为纯文本 |
| `VIBE_MAP_UPPER_TECH_LITERAL` | Error (`failed`) | 带契约头文档上区出现行内代码、文件路径、根配置文件、家目录路径、PR/SHA、全大写机器常量或 `--flag`（豁免行内图片、`Next.js`/`Node.js` 等框架名与邮箱域名）；移至下区 |
| `RETIRED_TERM_RESIDUE` | Error (`failed`) | 非演进台账、非活 Handoff 的非历史章节命中 `--retired` 声明的退役术语（纯 ASCII 词按词边界匹配）；双向清扫替换为新术语 |
| `UNKNOWN_CONTRACT_ROLE` | Blocked (`blocked`) | 契约头否定歧义、多角色冲突、未知 `role:` 值或疑似交接文档无法确认身份；人工裁定后再执行 |
| `ENTRY_UNREADABLE` | Blocked (`blocked`) | 入口目录无读权限；检查路径权限 |
| `ENTRY_NOT_DIRECTORY` | Blocked (`blocked`) | 指定目标路径非目录；更正 `targetDir` |
| `INVALID_SCOPE` | Blocked (`blocked`) | `--scope` 越界、不存在或非法；修正相对作用域 |
| `PROTECTED_RULE_TARGET` | Blocked (`blocked`) | 目标路径、`--scope` 或 `--code-repo` 直接指向受保护规则/凭据；停止触碰并改回业务文档目录 |
| `ANCHOR_UNVERIFIED_PROTECTED_RULE` | Advisory | 业务文档带 `#anchor` 链向受保护规则（遵循零读正文仅 `stat` 验存在）；知悉留痕 |
| `PROTECTED_RULE_UNSTATTABLE` | Advisory | 受保护规则父目录遇 `EACCES`/`EPERM` 无法 `stat`；不误判死链，如实披露 |
| `LINK_TO_UNCONFIRMED_HANDOFF_CANDIDATE` | Advisory | 链接指向待确认身份的疑似交接文档；确认其角色后复查 |
| `VIBE_MAP_EXTRA_HTML_ANCHOR` | Advisory | 带契约头文档含 `#baseline` 外的多余 HTML 锚点；按需清理 |
| `STANDALONE_BASELINE_IN_TREE` | Advisory | 地图树目录内混入带 `#baseline` 的独立 `单篇`；确认归属边界 |
| `MISSING_REFERENCED_PATH` | Advisory | 活跃非台账、非历史区行内代码引用的相对仓内路径在文档仓、当前文档目录与 `--code-repo` 均不存在；核实是否过期 |
| `UNDATED_TEMPORAL_ASSERTION` | Advisory | 活跃非历史、非台账、非交接正文（引号与反引号外）出现「目前」「近期」「最近」「刚上线」「刚刚上线」「现阶段」且同段缺少 `YYYY-MM-DD` 或 `YYYY 年 M 月` 绝对日期；补齐绝对日期 |
| `STALE_PACKAGE_SCRIPT` | Advisory | 活跃非历史、非台账区行内代码引用的 `npm run <script>`（无占位符）在仓内 `package.json` 的 `scripts` 中不存在；更新文档或修正脚本名 |
| `STALE_CLI_FLAG` | Advisory | 活跃非历史、非台账区行内代码引用的 `node <relScript> ... --<flag>` 中某参数在目标脚本及其 `./lib/*.mjs` 中均不存在；修正过期参数示例 |
| `SENSITIVE_LITERAL_LEAK` | Advisory | 活跃活文档（含 YAML frontmatter、正文与围栏代码块）中检出疑似未脱敏密文、凭据 URI、私钥头或本机绝对家目录路径（豁免常见文档占位符，告警不回显原密文）；改写为 `~/` 或安全占位符 |
