# 审阅提案单、只读引擎门禁与诊断码全表

本文件定义使命 A 的审阅路由、可批注 `.md` 提案骨架、`scripts/doc-tool.mjs` 命令契约与全部 25 项诊断码。

## 一、三步无重叠审阅路由

1. **显式覆盖优先**：遵从用户当次明示方式（纯对话只读审计 / 强制先出 `.md` 提案 / 显式直改——直改仍强制执行写前与写后 `verify`、保护边界及先母本后 Handoff 落盘序）。
2. **默认出 `.md` 提案单**：命中任一即生成唯一编号提案（如放在 `.scratch/P-<project>-<YYYYMMDD>-<shortid>.md`，不覆写旧提案且不污染扫描）：拟改 `≥ 3` 篇、实质改动 `> 5` 处、预览 `> 60` 行、涉及删文件/冗余副本/归档移动/角色调整，或存在事实冲突/`UNKNOWN_CONTRACT_ROLE`。
3. **精简对话确认**：其余小体量低歧义改动在对话列出待改摘要、目标与依据快照，确认后以 `verify --expect ... --evidence ...` 执行同等门禁。

## 二、可批注 `.md` 提案单标准骨架（匹配 `doc-tool.mjs verify --proposal`）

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

> 字段字面值约定：`Handoff 快照` 无活交接时写 `无`；`时效属性` 仅取 `现状核实`（默认）或 `固定历史快照`（仅用户显式声明，不因现行漂移误拦）；`关键依据` 支持 `<path>@<sha12>`、`git:<repo>@<sha>` 或 `口述依据`；任何非空 `> 批注：` 均触发 Fail-Closed 跳过待处理。

## 三、`scripts/doc-tool.mjs` 命令、保护边界与停损门禁

```bash
node scripts/doc-tool.mjs inventory [targetDir] [--scope <rel>] [--archive-dir <dir>] [--code-repo <dir>] [--max-display <n>] [--max-scan <n>] [--json]
node scripts/doc-tool.mjs check [targetDir] [--scope <rel>] [--archive-dir <dir>] [--code-repo <dir>] [--retired <t1,t2>] [--max-scan <n>] [--json]
node scripts/doc-tool.mjs snapshot <file...> [--json]
node scripts/doc-tool.mjs verify [targetDir] [--proposal <file>] [--expect <spec>...] [--evidence <spec>...] [--after] [--scope <rel>] [--code-repo <dir>] [--archive-dir <dir>] [--retired <t1,t2>] [--json]
```

- **写前 / 写后 `verify`**：写前（无 `--after`）对每条 `[Ck]` 判定 5 条件 Fail-Closed 闸门（拒绝原因 `UNCHECKED`、`SECTION2_UNCHECKED`、`SECTION2_MISSING`、`SECTION2_TARGET_MISMATCH`、`MISSING_TARGET_SNAPSHOT`、`MISSING_EVIDENCE_SNAPSHOT`、`HAS_ANNOTATION`、`PROTECTED_TARGET`、`TARGET_DRIFTED`、`EVIDENCE_DRIFTED`），输出 `executable_items`、`skipped_items` 与 `eligible_handoff_todos`（须该待办关联条目 100% 通过且 Handoff 快照未漂移）。写后（`--after`）联动 `check`（若 `check` 触发截断返回 `partial_pass`，`verify --after` 同步返回 `partial_pass` 与退出码 `2`）、校对 `--expect`（支持 `<path>@<sha12|ABSENT>`、`<path>@<pre>-><post>` 与可选 `:pre_lines:pre_bytes`；多目标漏写报 `PARTIAL_TARGET_UNWRITTEN`）与现行依据、计算 `deltas`（`delta_lines` / `delta_bytes`），并输出三张互不撒谎独立视图：
  - `view1_items`（按 `[Ck]` 三态互斥：已落盘通过 / 落盘或写后异常 / 未写入跳过）；
  - `view2_files`（按唯一路径 2×2 四态，严守单文件实证归因——他篇漂移绝不外溢误贴到未漂移且自身依据与 `check` 完好的本篇）；
  - `view3_handoff_todos`（按关联待办三态互斥：已安全核销或新增 / 未改写且原状未变 / 已改写但承接或依据失效并附原待办全文）。
- **4 态 `verdict` 与退出码**：`full_pass`（`0`，全量覆盖且零错零阻断）；`partial_pass`（`2`，已扫部分无阻断但触发 `--max-scan` 上限或无 Node 降级 `manual_partial`，**禁宣全树通过**）；`blocked`（`1`，存在阻断告警）；`failed`（`1`，存在硬错）；CLI 语法错返回 `64`。
- **受保护规则与凭据零读边界（词法路径 + `realpathSync` 双检，打开前即拒读）**：
  - 9 类项目规则：文件 `AGENTS.md`、`AGENTS.override.md`、`CLAUDE.md`、`CLAUDE.local.md`、`GEMINI.md`、`.cursorrules`、`copilot-instructions.md`（大小写不敏感），及目录 `.agents/`、`.agent/`、`.claude/`、`.codex/`、`.gemini/`、`.opencode/`、`.cursor/`、`.windsurf/`、`.github/instructions/`。
  - 四端全局规则根：`~/.claude`（含 `$CLAUDE_CONFIG_DIR`）、`~/.codex`（含 `$CODEX_HOME`）、`~/.gemini`、`~/.config/opencode`（含 `$XDG_CONFIG_HOME/opencode`）。
  - 凭据与密钥文件（0 字节读取，`snapshot` 返回 `protected_rule_refused: true`）：`.env` 与 `.env.*`（豁免 `.env.example` / `.env.sample` / `.env.template`）、`opencode.json` / `opencode.jsonc`、`.npmrc`、`.pypirc`、`credentials.json`、`secrets.json` / `secrets.yaml` / `secrets.yml`、`*.pem` / `*.key` / `*.p12` / `*.pfx` 及 `id_rsa*` / `id_ed25519*` / `id_ecdsa*` / `id_dsa*`。
- **两击停损**：Step 3 `check` 报错时至多定向修 2 轮（每轮修前复验目标未外部漂移）；第 2 轮仍不通过即停手，严禁核销 Handoff，如实交付三视图报告。

## 四、25 项诊断码全表（14 Errors + 5 Blocked + 6 Advisory）

| 诊断码 | 级别 | 触发条件与处置 |
|---|---|---|
| `BROKEN_LINK` | Error (`failed`) | 相对链接目标不存在（非受保护规则权限问题）；修正路径或删除死链 |
| `BROKEN_ANCHOR` | Error (`failed`) | 目标 Markdown 内找不到对应 GitHub slug 标题或显式锚点；核对标题并修复 |
| `MISSING_BASELINE` | Error (`failed`) | 地图树树干缺少唯一 `#baseline` 锚点；在树干补齐 |
| `DUPLICATE_BASELINE` | Error (`failed`) | 单文件内出现 `≥ 2` 个 `#baseline`，或树内多处声明基线；合并为唯一锚点 |
| `MISPLACED_BASELINE` | Error (`failed`) | 地图树内非树干角色（分枝/台账）声明了 `#baseline`；移回树干 |
| `MISSING_TRUNK` | Error (`failed`) | 存在分枝或台账但缺少确认的树干；补齐树干契约头 |
| `HANDOFF_FORBIDDEN_BASELINE` | Error (`failed`) | 活 Handoff 文档包含 `#baseline`；移除基线锚点 |
| `PROCESS_ARCHIVE_LINK` | Error (`failed`) | 现役母本链向 `--archive-dir` 归档目录（含编码或 `../` 绕过）；脱壳内化结论并删链 |
| `VIBE_MAP_REVERSE_HANDOFF` | Error (`failed`) | 长期母本反向链向活 Handoff；移除反向链接 |
| `UNREADABLE_FILE` | Error (`failed`) | 活跃文档无法读取；排查权限或编码损坏 |
| `VIBE_MAP_MISSING_STOPLINE` | Error (`failed`) | 带契约头的 `trunk` / `branch` 缺少双区停视线 `---`；在契约头后补齐停视线 |
| `VIBE_MAP_UPPER_LINK` | Error (`failed`) | 带契约头文档的上区出现 Markdown 链接或自动 URL；移至下区或改写为纯文本 |
| `VIBE_MAP_UPPER_TECH_LITERAL` | Error (`failed`) | 带契约头文档的上区出现行内代码、文件路径、PR/SHA、全大写常量或 `--flag`；移至下区 |
| `RETIRED_TERM_RESIDUE` | Error (`failed`) | 非演进台账、非活 Handoff 的非历史章节命中 `--retired` 声明的退役术语；双向清扫替换为新术语 |
| `UNKNOWN_CONTRACT_ROLE` | Blocked (`blocked`) | 契约头否定歧义、多角色冲突或疑似交接文档无法确认身份；人工裁定后再执行 |
| `ENTRY_UNREADABLE` | Blocked (`blocked`) | 入口目录无读权限；检查路径权限 |
| `ENTRY_NOT_DIRECTORY` | Blocked (`blocked`) | 指定目标路径非目录；更正 `targetDir` |
| `INVALID_SCOPE` | Blocked (`blocked`) | `--scope` 越界、不存在或非法；修正相对作用域 |
| `PROTECTED_RULE_TARGET` | Blocked (`blocked`) | 目标路径或作用域直接指向受保护规则/凭据；停止触碰并改回业务文档目录 |
| `ANCHOR_UNVERIFIED_PROTECTED_RULE` | Advisory | 业务文档带 `#anchor` 链向受保护规则（遵循零读正文仅 `stat` 验存在）；知悉留痕 |
| `PROTECTED_RULE_UNSTATTABLE` | Advisory | 受保护规则父目录遇 `EACCES`/`EPERM` 无法 `stat`；不误判死链，如实披露 |
| `LINK_TO_UNCONFIRMED_HANDOFF_CANDIDATE` | Advisory | 链接指向待确认身份的疑似交接文档；确认其角色后复查 |
| `VIBE_MAP_EXTRA_HTML_ANCHOR` | Advisory | 带契约头文档含 `#baseline` 外的多余 HTML 锚点；按需清理 |
| `STANDALONE_BASELINE_IN_TREE` | Advisory | 地图树目录内混入带 `#baseline` 的独立 `单篇`；确认归属边界 |
| `MISSING_REFERENCED_PATH` | Advisory | 下区行内代码引用的相对仓内路径在文档仓与 `--code-repo` 均不存在；核实是否过期 |
