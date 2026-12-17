# 单一权威规则素材库起步包（`rule-vault-template`）

本目录是 `waa-neat-freak` 使命 B（规则进化素材蓄能与复盘）的本地规则素材库起步模板。**请将实际规则素材库建在所有公共业务仓库之外的独立本地目录**，切勿将私有规则素材提交进业务仓库或技能公开仓。

完整协议、四分支幂等裁决与中断恢复规则见 [references/rule-evolution-protocol.md](../../references/rule-evolution-protocol.md)。

## 一、推荐目录约定

```text
<rule_vault_root>/
├── 01-待聚合素材/          # 活跃未结案规则素材卡（R-YYYYMMDD-<shortid>-<topic>.md，原件不可变）
├── 02-已吸收归档/          # 已采纳、正式否决或随案归档的卡片（非覆盖原子移入）
├── 03-规则演进记录/        # 每次复盘与结案审计单（RE-YYYYMMDD-<shortid>.md，原件不可变）
└── 模板/                   # 从本起步包 templates/ 复制的冻结模板
    ├── rule-card-template.md
    └── rule-evolution-template.md
```

## 二、初始化建库与指针配置

选择你偏好的私有本地目录作为 `<你的规则素材库绝对路径>`（例如 `~/Documents/rule-vault`），执行建目录、拷贝冻结模板并写入单行指针：

```bash
# 1. 创建四目录结构
mkdir -p "<你的规则素材库绝对路径>/01-待聚合素材" \
         "<你的规则素材库绝对路径>/02-已吸收归档" \
         "<你的规则素材库绝对路径>/03-规则演进记录" \
         "<你的规则素材库绝对路径>/模板"

# 2. 复制冻结模板
cp assets/rule-vault-template/templates/rule-card-template.md "<你的规则素材库绝对路径>/模板/"
cp assets/rule-vault-template/templates/rule-evolution-template.md "<你的规则素材库绝对路径>/模板/"

# 3. 写入单行指针（仅 1 行绝对路径，末尾无多余空行）
mkdir -p "$HOME/.config/waa-neat-freak"
printf '%s\n' "<你的规则素材库绝对路径>" > "$HOME/.config/waa-neat-freak/rule_vault_root"
```

### 指针 4 分支保护与 `--vault` 覆盖

- **单次临时指定库**：调用使命 B 时可传 `--vault <目录>` 覆盖当次目标库；**不会静默改写** `~/.config/waa-neat-freak/rule_vault_root` 指针。
- **未初始化或异常指针**：指针不存在、为空、多行、指向缺失目录或当前沙箱无权读写时，绝不静默新建隐藏目录；使命 A 活文档更新 100% 正常执行，用户勾选的规则素材透明降级输出为带 `状态：暂未入库` 的完整脱敏草稿（也可显式另存本地备注并在复盘时传 `--include-card <路径>`）。

## 三、冻结模板清单

| 模板文件 | 格式标识 | 关键字段与用途 |
|---|---|---|
| [templates/rule-card-template.md](templates/rule-card-template.md) | `规则素材卡/1` | `提交幂等键`、`完整性指纹`、`现场事实指纹`、`关联原事件编号`、`来源项目标识`、`项目归属更正` + 5 条正文必填项；用于 `01-待聚合素材/R-*.md` |
| [templates/rule-evolution-template.md](templates/rule-evolution-template.md) | `规则演进/1` | `决策幂等键`、`处置结果`、`处置结果代码`、`归结卡片`、`原演进记录`、`前序演进记录`、`完整性指纹` + 重审触发条件等必填节；用于 `03-规则演进记录/RE-*.md` |
