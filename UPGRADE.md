# waa-neat-freak 上游同步与受控升级协议

当用户说「`neat-freak 有更新，waa-neat-freak 需要做适配更新`」「`上游 neat-freak 有更新`」「`doc-vibe-map 有更新`」或要求评估外部标杆升级本技能时，按本协议执行只读评估与受控升级。日常文档治理从 [SKILL.md](SKILL.md) 进入，不读本文件。读取本文件不授予改文件、联网、委派、安装或远端写入权限。

上游索引、7 项已吸收精华映射与已否决重看表见 [UPSTREAM-BASELINE.md](UPSTREAM-BASELINE.md)；第三方署名与许可原文见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 一、升级守恒的五条不变量

1. **手动三锁零常驻开销**：保持 `disable-model-invocation: true`、`agents/openai.yaml`（`allow_implicit_invocation: false`、`short_description` 25–64 字符）与 `MANUAL-ONLY.` 前缀。
2. **规则链与凭据永久零修改墙**：绝不恢复自动扫描或改写 9 项项目规则路径、四端全局规则、`~/.codex/skills/`、机器记忆与凭据文件；使命 A 与存卡模式跨链零读正文。
3. **正交双引擎零外部依赖**：保持 Node.js >= 18 标准库零依赖的 `scripts/doc-tool.mjs`（严格只读活文档与门禁引擎）与 `scripts/vault-tool.mjs`（确定性规则素材库引擎），不合并越权、不引入第三方 npm 包。
4. **写前门禁与防丢闭环**：保持双载体同权快照、`doc-tool.mjs verify` 写前 5 条件 Fail-Closed、母本落盘过 `check` 再核销 Handoff、`verify --after` 三张独立视图与 `Δ lines` 核验。
5. **四端独立自足与 MIT 合规**：保持 Claude Code / Codex / OpenCode / Antigravity 四端无强依赖独立运行、`NO_SUBAGENT_USE` 默认单兵以及 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 完整署名。

## 二、四问价值标尺（Q1–Q4）

| 步序 | 核心判问 | 过线标准 |
|---|---|---|
| **Q1 剥壳看内核** | 剥离上游提示词包装、依赖与写法后，该项解决的是否为真实高频漏改、误改、漂移或体验短板？ | 能给出具体反例或失效路径才继续；无硬证据直接判定 `本轮不改` |
| **Q2 机械底线入脚本 vs 语义上限入参考** | 该内核属于可机械判定的确定性底线，还是依赖语境的语义判断？ | 确定性底线入 `scripts/doc-tool.mjs` 或 `scripts/vault-tool.mjs`，语义上限入 `references/*.md`；优先级：`删冗余 > 改一句 > 按需参考 > 窄脚本逻辑` |
| **Q3 守恒不变量** | 是否触碰上述五条不变量（尤其规则链零修改、手动三锁、无 Git 兼容与零写盘只读引擎）？ | 冲突时剥离原理做合规适配，绝不破坏本仓护栏 |
| **Q4 可证伪正负控验收** | 能否写出可失败的正负控测试并通过全仓一致性校验？ | 脚本改动必先补单测至 `tests/neat-freak.test.mjs`；文档改动必过 `doc-tool.mjs check .` |

## 三、一句话上游同步状态机（S0 → S5）

**`S0` 至 `S3` 严格只读零写盘，`S3` 必须硬暂停等待用户拍板。整个升级流程完全绕过 `rule_vault_root` 指针与规则素材库，不触碰任何素材库路径。**

### S0 · 自动发现参考源与只读核查
1. 优先只读检查本地 CC-Switch 上游雷达 `~/.cc-switch/skills/neat-freak/`（或用户显式提供的本地路径、diff、`doc-vibe-map` 规范文件）。
2. 当网络可用且已获只读联网许可时，可核查上游 `KKKKhazix/khazix-skills`（`neat-freak/`）最新提交哈希与差异；离线或未获联网授权时，诚实标明「基于本地雷达快照评估（远端提交哈希未在线核验）」，绝不编造提交哈希。
3. 只读检查本仓 `git status`，识别既有未提交改动归属，绝不覆写他人改动。

### S1 · 对照基线与已否决重看表
读取 [UPSTREAM-BASELINE.md](UPSTREAM-BASELINE.md) 的上游依赖索引、7 项已吸收精华映射表与已否决重看表；命中既定否决项且未触发「唯一重看条件」的旧分歧直接沿用裁决跳过，不反复拉锯。

### S2 · 全量差异拆解与四问裁决
枚举基线到目标版本的全部实质变化，逐项过 **Q1–Q4**，标出精华内核、剥离糟粕、目标落点（`SKILL.md` / `references/*.md` / `scripts/doc-tool.mjs` / `scripts/vault-tool.mjs`）及单边推荐：`采纳适配`、`仅取原则落参考` 或 `坚决舍弃`。凡涉及许可变化、自动改规则链或新增写盘删文件行为置顶标高危。

### S3 · 输出四段式决策包并硬暂停（0 写盘）
向用户提交紧凑四段式决策包后**立即硬暂停**：
1. **变更速览**：基线→目标版本/快照来源、实质新增项数、重看表跳过项数、高危或离线核验提醒；
2. **逐项取舍表**：编号、上游变化、精华内核、单边推荐、脚本/参考落点与风险；
3. **最强反驳点**：说明为何上述推荐可能过度改动或过于保守；
4. **待拍板清单**：仅列需用户授权的落盘项或只读联网核验项；若均无需合入，直接说明 `本轮不改` 结束。

### S4 · 获批后按单源实施
仅修改用户明确批准的范围；脚本改动同步在 `tests/neat-freak.test.mjs` 增补正负控用例；日常文档只写现行有效行为，考据与历史留给 [UPSTREAM-BASELINE.md](UPSTREAM-BASELINE.md)。

### S5 · 验收与基线收口
依次运行以下命令确认全通、相对链接零断裂且全仓零本机绝对家目录路径泄露，随后同步更新 [UPSTREAM-BASELINE.md](UPSTREAM-BASELINE.md)（有许可变化时同步更新 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)）：

```bash
node --test tests/neat-freak.test.mjs
node scripts/doc-tool.mjs check .
```

Git 提交、打标与推送须另行获得用户显式授权。
