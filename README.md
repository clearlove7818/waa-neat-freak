# waa-neat-freak
<!-- doc-vibe-map
角色与主权：树干；本文唯一维护全局基线与当前状态、仓库目录布局、双引擎契约边界与维护红线；上游同步与受控升级规则归属分枝 UPGRADE.md，历史演进与上游映射归属演进台账 UPSTREAM-BASELINE.md，第三方署名与许可原文归属 THIRD_PARTY_NOTICES.md。
结构与冷热：双区止步线；上半区为面向产品与项目负责人的全景产品视图，下半区为研发与跨会话 AI 查阅的机器契约、唯一基线槽 #baseline 与关联模块导航（演进记录独立归入演进台账）。
维护自检：写前重读磁盘最新稿；上半区零代码字面量、路径、配置键、提交号、版本号与跳转链；改标题直刷同树链接、全树仅 #baseline 留 <a id>；外链沉底、零私有路径、纯结果自包含且现役红线零静默丢失。
-->

让活文档常保准确，让规则经验可复盘而不越界。本技能提供正交双引擎治理能力，帮助团队在日常开发收尾与存量冷审计时同步长期母本、安全核销交接待办，并在显式授权下积累规则改进素材，全程守住「绝不修改用户自定义规则」硬边界。

## 双核心能力与手动触发边界

全部能力受手动三锁保护，仅在负责人显式唤起或当次消息亲口点名时运行，日志、草稿或文档中偶然提及绝不误触。

| 能力模块 | 启动方式 | 解决什么问题 | 核心红线 |
| --- | --- | --- | --- |
| 活文档整理与体检 | 手动显式唤起；支持零参数自动感知现场并先亮三行摘要 | 兼顾任务收尾更新与存量冷审计，替换过时描述、拦截硬错、敏感泄露与隐蔽删失，待长期母本承接通过后再核销交接待办 | 受保护规则与凭据零读零写；整理不等于授权删文件；获批删除只进废纸篓 |
| 规则素材库与复盘 | 仅在用户勾选、显式直录或点名复盘时运行 | 将跨会话反复踩坑的规则摩擦脱敏入库，按三级毕业分流给出取舍建议，并按需只读核查目标规则体积、失效路径与共存分歧 | 复盘输出决策包后永久暂停；任何口令下绝不代改用户规则，外部改完后再回库归档 |
| 上游标杆只读评估 | 用户显式点名上游更新或评估外部标杆时进入 | 只读对照上游变更与历史重看表，剥离包装后按四问标尺给出四段式取舍决策包 | 评估阶段零写盘、完全绕过规则素材库，等待负责人拍板后再按授权范围实施 |

## 低心智负担的日常体验与防误伤保障

不读源码的负责人无需拼装复杂参数或核对长串摘要，直接按日常直白中文即可掌控整理边界。

- **零参数自动感知与简洁决策卡**：直接唤起本技能时，系统先只读检查未完任务锁、变更现场、交接待办与冗余副本，先给三行直白摘要再自动分流至续跑锁单、收尾整理或存量冷审计；涉及多篇改动时自动生成不含校验摘要的简洁决策卡，每条至多五行，用直白中文即可批准或跳过。
- **编辑心智、反静默丢失与真实核验**：长期文档只承接现行唯一真相，优先替换旧段而非末尾堆砌流水账；写后门禁自动拦截未经声明的硬字面量流失，并提示缺少绝对日期的模糊时间表述、疑似未脱敏敏感字面量以及与真实代码脱节的过期命令和参数。
- **四端独立运行与按需零侵入**：支持主流四款编程客户端独立安装，零外部强依赖；不强制建立本地规则素材库，也绝不静默建库或篡改个人配置，未建库时自动输出脱敏草稿并保证活文档主线照常完成。

---
> 以下为研发、运维与跨会话 AI 查阅的技术契约与维护红线；产品阅读可到此结束。

<a id="baseline"></a>
## 全局基线与当前状态

本节为全树唯一全局基线槽，分枝与演进台账仅引用 `#baseline`，不复写全局基线表。

- **发布基线与当前状态**：当前版本为 **`v5.1.0`（截至 `2026-12-26`，托管于公开仓库 [clearlove7818/waa-neat-freak][repo]，承接标签基线 `v5.0.1` `main@050345d` / `PR #2`）**，全仓收敛为 **15 文件零外部依赖双深模块架构**（内部底座 `scripts/lib/core-guard.mjs` 与 `scripts/lib/role-classifier.mjs`，双引擎共用唯一安全守卫 `isCredentialFilePath`、统一敏感行扫描与脱敏原语 `scanSensitiveLineRules`、文件锁、原子写、严格 CLI 解析与 3 层角色分类器）。
- **运行时与四端零强依赖**：宿主仅需 **Node.js >= 18**（零第三方 npm 包）；无 Node 时诚实降级为手工抽检（`manual_partial`）。独立运行于 Claude Code、OpenAI Codex、OpenCode 与 Antigravity CLI，未挂载 `doc-vibe-map`、`waa-relax-go` 或 `tech-doc-style-chinese` 时以内置兜底红线自足并静默跳过未装技能。
- **手动三锁（`MANUAL-ONLY`）**：`SKILL.md` 声明 `disable-model-invocation: true` 与 `MANUAL-ONLY.` 前缀，`agents/openai.yaml` 声明 `allow_implicit_invocation: false` 与 54 字符 `short_description`（符合 25–64 字符规格）。
- **已验范围与未验边界**：
  - **已验目标**：
    - **`v5.1.0` 当版实测（截至 `2026-12-26`）**：全量隔离自动化回归测试 `node --test tests/neat-freak.test.mjs` 实跑 `23/23` 全通（覆盖 204+ `v3.0.0` 分类语料、30 项诊断码运行时触发［新增 `SENSITIVE_LITERAL_LEAK` 活文档敏感字面量防泄提示，含 YAML frontmatter、正文与围栏代码块］、统一 `isCredentialFilePath` 与 `scanSensitiveLineRules` 底座原语、扩展零读规则墙［`AGENTS.local.md`、`.windsurfrules`、`.qoder/`–`.codebuddy/`、`secrets.*` 与受保护 `.bak`/`.orig` 备份去后缀统一拦截］、`*.md(x).(bak|orig)` 冗余副本检测、非受保护断链 `.md` 软链 `UNREADABLE_FILE` 暴露、测试夹具与同级构建清单门控 `vendor/`/`target/` 剪枝、`--audit-rules` 覆盖 `<project>/.claude/CLAUDE.md` 与 `.mdc` / 软链元数据 / `coexistence_warnings` 共存提示、真实 v3 素材库兼容、`T20` 8 进程并发写库压测与 `v5.0.1` 对抗加固回归），`node scripts/doc-tool.mjs check .` 返回 `full_pass`（`0` 错误、`0` 警告、`map_tree`），以及独立 `/tmp` 隔离对抗评审。
    - **沿用 `v5.0.1` 基线实测（`2026-12-24`）**：Antigravity CLI（`agy`）端安装态四工友全链路实跑与对抗证伪验收（手动三锁零常驻开销、12 进程并发压测、死 PID 锁恢复、APFS 大小写与软链防线全通）。
  - **未验边界（截至 `2026-12-26`）**：① `v5.1.0` 合入后的 Antigravity CLI（`agy`）端安装态冒烟核验（当前沿用 `v5.0.1` 基线实跑证据），以及 Claude Code、OpenAI Codex、OpenCode 三端真机 UI 发现与手动锁实测矩阵待安装后核验；② 原生 Windows NTFS 跨平台实跑待补验（`v5.1.0` 已在 macOS 隔离沙箱完成全部 `23/23` 回归与 `T20` 8 进程并发压测）。

## 仓库 15 文件结构与四端入口

### 15 文件净仓清单

```text
waa-neat-freak/
├── SKILL.md                           # 手动三锁总控入口（v5.1.0，<= 60 行）
├── README.md                          # 本仓 doc-vibe-map 树干（全局基线 #baseline 与契约总览）
├── LICENSE                            # 本仓 MIT 许可
├── THIRD_PARTY_NOTICES.md             # 上游 khazix-skills 署名与 MIT 许可原文
├── UPGRADE.md                         # 本仓 doc-vibe-map 分枝（上游同步与受控升级协议）
├── UPSTREAM-BASELINE.md               # 本仓 doc-vibe-map 演进台账（上游索引、映射、重看表与倒序演进）
├── agents/
│   └── openai.yaml                    # Codex 手动触发锁元数据
├── scripts/
│   ├── doc-tool.mjs                   # 活文档与门禁引擎（sense / inventory / check / snapshot / freeze / verify）
│   ├── vault-tool.mjs                 # 规则素材库引擎（template / init / capture / status / close）
│   └── lib/
│       ├── core-guard.mjs             # 共享底层守卫（路径/软链防护、脱敏、文件锁、原子写、只读 Git、严格 CLI）
│       └── role-classifier.mjs        # 共享 3 层 Fail-Closed 角色分类器（兼容 v3 全部用例与显式 role: 键）
├── references/
│   ├── distillation-guide.md          # 编辑心智、证据阶梯、反静默丢失、5/5 筛选与 doc-vibe-map 落点
│   ├── proposal-and-gate.md           # sense/freeze 机锁、兼容提案单、verify 门禁与 30 项诊断码全表
│   └── rule-evolution.md              # 6 维诊断尺、三级毕业分流、只读 --audit-rules 与 vault-tool.mjs 契约
└── tests/
    └── neat-freak.test.mjs            # 双引擎与底座模块自动化回归测试套件
```

### 四端手动显式调用入口

- **Claude Code / OpenCode / Antigravity CLI**：`/waa-neat-freak`（支持零参数自动感知）或 `/waa-neat-freak <任务说明>`。
- **OpenAI Codex**：`$waa-neat-freak`（支持零参数自动感知）或 `$waa-neat-freak <任务说明>`。

```text
# 1. 零参数自动感知（先看 3 行摘要，再自动分流续跑/收尾/冷审计）
/waa-neat-freak

# 2. 使命 A：指定目录收尾蒸馏或存量冷审计
/waa-neat-freak 目标目录：<文档目录>；以 <代码仓路径> 为基线同步活文档并核销 handoff 中的 <任务X>

# 3. 使命 A：按机锁决策卡或旧式 .md 提案单执行落盘
使用 /waa-neat-freak 按决策卡全部批准落盘（或跳过 C2）：<锁单或提案路径>

# 4. 使命 B：显式复盘规则素材库（支持只读体检目标规则，永久不改规则）
/waa-neat-freak 复盘规则素材

# 5. 升级路由：一句话上游同步评估（只读出决策包，0 写盘）
/waa-neat-freak neat-freak 有更新，waa-neat-freak 需要做适配更新
```

## 双引擎 CLI 契约与维护红线

### 引擎命令总览（严格 CLI 解析，非法参数统一退出码 `64`）

```bash
# 运行完整自动化回归测试
node --test tests/neat-freak.test.mjs

# 版本查询
node scripts/doc-tool.mjs --version
node scripts/vault-tool.mjs --version

# 活文档引擎（感知 / 盘点 / 30 码体检 / 快照 / 冻结机锁与无哈希决策卡 / 写前与写后门禁）
node scripts/doc-tool.mjs sense [targetDir] [--code-repo <dir>] [--json]
node scripts/doc-tool.mjs inventory [targetDir] [--scope <rel>] [--archive-dir <dir>] [--code-repo <dir>] [--max-display <n>] [--max-scan <n>] [--json]
node scripts/doc-tool.mjs check [targetDir] [--scope <rel>] [--archive-dir <dir>] [--code-repo <dir>] [--retired <t1,t2>] [--max-scan <n>] [--json]
node scripts/doc-tool.mjs snapshot <file...> [--json]
node scripts/doc-tool.mjs freeze [targetDir] --plan <jsonFile|-> [--out <lockPath>] [--code-repo <dir>] [--dry-run] [--json]
node scripts/doc-tool.mjs verify [targetDir] [--lock <file>] [--approve <C1,C2>] [--skip <C3>] [--proposal <file>] [--expect <spec>...] [--evidence <spec>...] [--after] [--scope <rel>] [--code-repo <dir>] [--archive-dir <dir>] [--retired <t1,t2>] [--max-scan <n>] [--json]

# 规则素材库引擎（模板 / 建库绑定 / 幂等存卡 / 三级分流与只读规则体检 / 原子结案）
node scripts/vault-tool.mjs template <card|evolution> [--json]
node scripts/vault-tool.mjs init <vaultDir> [--bind] [--force-bind] [--json]
node scripts/vault-tool.mjs capture --input <jsonFile|-> [--vault <dir>] [--dry-run] [--json]
node scripts/vault-tool.mjs status [--vault <dir>] [--include-card] [--audit-rules] [--rule-file <path>...] [--rule-root <dir>] [--json]
node scripts/vault-tool.mjs close --input <jsonFile|-> [--vault <dir>] [--dry-run] [--json]
```

### 跨会话接手与防退化红线

- **严禁触碰受保护规则链与凭据**：双引擎共用 `scripts/lib/core-guard.mjs` 词法 + 深解析（64 跳）双重校验与统一 `isCredentialFilePath` 凭据守卫；使命 A 与存卡模式对 9 类项目规则路径与定制配置（含 `AGENTS.local.md`、`.windsurfrules`、`.qoder/`、`.trae/`、`.iflow/`、`.codebuddy/`、Antigravity `_agents/`/`_agent/`、`hooks.json`/`plugin.json`）、四端全局规则根（含可选 `$GEMINI_CLI_HOME`）与全部凭据文件（含 `mcp_config.json`/`.mcp.json`、`secrets.*` 及 `id_rsa*` / `id_ed25519*` / `id_ecdsa*` / `id_dsa*` 后缀私钥）保持 0 字节零读（同步覆盖 `*.md(x).(bak|orig)` 备份去后缀零读防护与测试夹具 / 同级构建清单门控 `vendor/`/`target/` 剪枝）；仅使命 B 档位 3 显式传入 `--audit-rules` 时只读核查目标 `.md`/`.mdc` 规则文件（含 `<project>/.claude/CLAUDE.md`、软链元数据与 `CLAUDE_AGENTS_UNLINKED_COEXISTENCE` 共存提示），任何模式永久 0 写盘。
- **严格计划校验 + 机锁完整性铅封 + 写后反静默丢失**：`freeze --plan` 严格校验输入 Schema 与嵌套标量类型（未知键、缺/空/非数组 `evidences`、非法标量或 `targets`/`handoff` 逃逸 `targetDir` 报 `INVALID_PLAN`），仅允许写入 `<targetDir>/.scratch/`（或安全非受保护 `/tmp`）并写入 `.lock.json` 目标级 `snapshot_seal`、条目级 `item_seal` 与顶层集合 `lock_seal` 本地防误改完整性校验（锁单被误改或损坏时 `verify --lock` 报 `INPUT_INVALID`）；`verify --after` 兼容单 SHA 与 `pre->post` 两种 `--expect` 规格，并在显式 `pre->post` 时核验 `pre_sha` 一致性，同步校验 `UNAUTHORIZED_TARGET_WRITE`、`CHECK_FAILED` 与 `UNDECLARED_LITERAL_LOSS`，自动解析 `handoff.md` 的 `delta_lines`/`delta_bytes`。
- **v3 兼容与零回退基线**：保留 `classifyHeader` 导出、v3 全部 194 项分类用例、v3 `.md` 提案头/分节解析以及 v3 规则素材库只读兼容（`followup_archived`、`项目归属更正`、`本技能自身` 映射与 64-hex 前缀匹配）。
- **安装态自检边界**：在源码仓运行 `node scripts/doc-tool.mjs check .` 应返回 `full_pass`（退出码 `0`）；若本技能已安装至 `~/.gemini/config/skills/` 等受保护全局规则根下，`check .` 会按预期返回 `PROTECTED_RULE_TARGET`（退出码 `1`），应改跑 `node --test tests/neat-freak.test.mjs` 走隔离临时副本自检。

## 关联模块

以下同树文档与参考规范按单点主权分工维护，查阅上游参考仓请见文末外链：

| 文档 | 角色 | 唯一维护范围 |
| --- | --- | --- |
| [上游同步与受控升级协议](UPGRADE.md) | `doc-vibe-map` 分枝 | 五条不变量、四问价值标尺与六阶段只读上游同步协议 |
| [上游依赖基线与演进台账](UPSTREAM-BASELINE.md) | `doc-vibe-map` 演进台账 | 上游索引、已吸收精华与 v5.1 映射、重看表与倒序演进记录 |
| [技能总控入口](SKILL.md) | 手动三锁总控 | 零参数 `sense` 路由、使命 A/B 执行序与按需参考索引 |
| [活文档编辑蒸馏指南](references/distillation-guide.md) | 使命 A 语义参考 | 编辑心智、证据阶梯、反静默丢失、5/5 筛选与 `doc-vibe-map` 落点 |
| [机锁提案与 30 码门禁表](references/proposal-and-gate.md) | 使命 A 机械参考 | `sense`/`freeze`/`verify` 契约、双载体路由与 30 项诊断码全表 |
| [规则进化与素材库契约](references/rule-evolution.md) | 使命 B 契约参考 | 6 维诊断尺、三级毕业分流、只读 `--audit-rules` 与 `vault-tool.mjs` 契约 |
| [第三方声明与上游许可](THIRD_PARTY_NOTICES.md) | 上游归属声明 | `KKKKhazix/khazix-skills`（[khazix-skills][khazix-skills]）署名、架构说明与 MIT 原文 |
| [本仓 MIT 许可](LICENSE) | 许可协议 | 本仓库 MIT License 完整授权原文 |

[repo]: https://github.com/clearlove7818/waa-neat-freak
[khazix-skills]: https://github.com/KKKKhazix/khazix-skills
