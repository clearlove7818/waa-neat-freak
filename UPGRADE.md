# waa-neat-freak 自升级与外部标杆吸收协议

当本技能需要按新实践升级、吸收外部高价值标杆（使命 B 的 Route B），或宿主 `doc-vibe-map` 规范发生结构性演进时，按本协议执行只读评估与受控升级。日常文档治理从 [SKILL.md](SKILL.md) 进入，不读本文件。读取本文件不授予改文件、联网、委派、安装或远端写入权限。

演进基线、已否决项重看表与架构暗礁见 [演进基线台账](UPSTREAM-BASELINE.md)。

## 一、升级守恒的六条不变量

1. **手动三锁零常驻开销**：保持 `disable-model-invocation: true` + `agents/openai.yaml`（`allow_implicit_invocation: false`、`short_description` 25–64 字符）+ `MANUAL-ONLY.` 前缀。
2. **四档权限与规则链永久零修改墙**：绝不恢复自动扫描或改写 9 项项目规则路径、四端全局规则、`~/.codex/skills/` 与机器生成记忆；使命 A / 存卡模式连跨链规则正文也零读取（仅 `stat` 判存在，含锚点披露 `ANCHOR_UNVERIFIED_PROTECTED_RULE`）。
3. **单一零依赖引擎同核驱动**：保持 Node.js >= 18 零外部依赖的单一脚本 `scripts/doc-tool.mjs`（`inventory` / `check` / `snapshot`），维持 `--archive-dir` 剪枝、`--max-display` 与 `--max-scan`（`max_scan + 1` 探针）解耦、职责优先识别、多单篇与地图树拓扑解耦及 4 态裁决（`full_pass` / `partial_pass` / `blocked` / `failed`）。
4. **双载体同权保鲜与 3A→3D 防丢闭环**：保持 `.md` 提案与对话确认同权执行双向快照与 5 条件 Fail-Closed 闸门、现状核实 vs 固定历史快照区分、3A→3B→3C→3D 四节点保鲜、两层写后隔离、三张互不撒谎独立视图与视图 2 按该文件自身实证归因铁律（零自动全盘回滚、零持续后台监控）。
5. **单一权威素材库与四分支内容校验幂等**：保持 `~/.config/waa-neat-freak/rule_vault_root` 4 分支保护与 `暂未入库` 降级、原子写 4 项回读校验、写前全量检坏件、双指纹四分支幂等、条件只读 `03/` 与 `latest_terminal_re(root)`、永久硬暂停绝不代改规则。
6. **单技能净仓、四端零强依赖与 MIT 合规**：保持单技能独立仓、Claude Code / Codex / OpenCode / Antigravity 四端无强依赖独立运行、`NO_SUBAGENT_USE` 默认单兵（委派单句外指 `waa-agent-delegation`）以及 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 完整署名。

## 二、四问价值标尺（同样适用于 Route B 外部标杆评估）

| 步序 | 核心判问 | 过线标准 |
|---|---|---|
| **Q1 真问题** | 改动是否解决真实漏改、误改、身份误判、漂移漏检或规则盲区？ | 能给出具体可复现反例或失效路径才继续；无硬证据直接输出 `本轮不改` |
| **Q2 最小载体** | 应落入一句约束、按需参考，还是窄而确定的引擎逻辑？ | 优先级：`删冗余 > 改一句规则 > 按需参考 > 极窄确定性脚本逻辑`（不新增多余脚本） |
| **Q3 不变量校验** | 是否触碰上述六条不变量（尤其规则链零修改、手动三锁、无 Git 兼容与零全盘回滚）？ | 冲突时剥离原理做适配，绝不破坏本仓护栏 |
| **Q4 可证伪验收** | 改动能否通过正负控自动化回归测试与静态一致性校验？ | 引擎改动必先补可失败单测至 `tests/doc-tool.test.mjs`；文档改动必过 `doc-tool.mjs check` 与链接/格式检查 |

## 三、受控升级状态机（S0 → S5）

用户显式发起本技能升级或评估外部标杆时，按六态执行。**`S0` 至 `S3` 严格只读零写盘，`S3` 必须硬暂停等待用户拍板。**

### S0 · 定位参考源与核查现场
确认本地或已获准只读访问的参考源，只读检查本仓 `git status`；缺可读源或需联网核验时先请求单次只读授权，绝不猜测编造。

### S1 · 对照演进基线与重看表
读取 [演进基线台账](UPSTREAM-BASELINE.md)；命中已否决重看表且未触发「唯一重看条件」的旧分歧直接跳过。

### S2 · 全量差异拆解与去重评估
逐项套用**四问价值标尺**，并与本地规则素材库已有集群去重，给出单边裁决：`采纳适配`、`仅取原则落参考` 或 `坚决舍弃`。凡涉及改许可、自动改规则链或新增写盘/删文件脚本者置顶标高危。

### S3 · 提交决策包并硬暂停（0 写盘）
提交变更速览、逐项取舍表、最强反驳点与待拍板清单并暂停；全部无需合入则直接说明 `本轮不改` 结束。

### S4 · 获批后按单源实施
仅改获批范围；若改 `scripts/doc-tool.mjs` 须同步在 `tests/doc-tool.test.mjs` 增补正负控用例；过程草稿绝不写入公开技能仓。

### S5 · 验收与基线收口
依次运行以下命令确认全通，并同步刷新 [UPSTREAM-BASELINE.md](UPSTREAM-BASELINE.md) 演进简账：

```bash
node --test tests/doc-tool.test.mjs
node scripts/doc-tool.mjs check .
```

Git 提交、打标与推送须另行获得用户显式授权。
