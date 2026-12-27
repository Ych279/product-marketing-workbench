---
name: audio-detail-page
description: 工作台「产品详情彩页生成 (pdp-generator)」项目级 Skill。支持用户自选输出路径（未选路径不运行）、4 套可选可编辑彩页模板与声明式可修改工作流，将产品图片、带对应产品图的 Excel (.xlsx)/CSV/YAML 表格和文字说明转化为 2x 超清 PNG/JPG 长图与电商切片。
---

# 产品详情彩页生成技能（`pdp-generator` · 项目级 Skill）

本技能属于当前工作台，指导 Agent 通过统一工作流执行器 `core/runner.mjs` 运行可修改的详情彩页工作流。

## 核心铁律（严禁违反）

1. **未选择输出路径则不工作**：严禁私自向未指定的路径落盘。运行前先检查 `workbench.config.json -> paths.outputRoot`；若未配置且用户当次未提供路径，**必须先询问用户输出目录**（或提示用户运行 `node core/select-folder.mjs --save-output` / `工作台.bat` 弹窗选择），再通过 `--out-root "<用户指定路径>"` 执行。
2. **先选模板再出图**：本工作流内置 4 套可编辑模板（可通过 `node core/registry.mjs templates pdp-generator` 动态查询最新清单）：
   - `hifi-flagship`：发烧全屏专业版（深空黑金，默认）
   - `catalog-clean`：商务清单彩页版（清爽浅色网格表格强化）
   - `compact-cards`：电商快节奏种草版（大标题 + 2×2 超大卖点卡）
   - `retro-acoustic`：复古声学画报版（暖胡桃木衬线画报）
3. **支持按用户需求修改工作流**：若用户要求调整步骤开关、输出子目录命名格式（`subDirPattern`）、导出预设或违禁词规则，优先编辑 `workflows/pdp-generator/workflow.yaml`、`packs/audio-hifi/rules.yaml` 或对应模板的 `template.yaml` / `override.css`，避免硬改核心引擎代码。
4. **硬件保真与电商合规**：产品图片必须使用真实文件；禁止让生图模型画中文与参数表；功率（`W`）必标阻抗（`Ω`）并区分 RMS 与峰值。
5. **Windows 命令规范**：优先直接执行 `node core/...` / `node scripts/...`，避免 PowerShell 拦截 `npm.ps1`。

---

## 标准执行步骤

### 第 1 步：确认输出目录与所选模板
* 检查环境与当前路径配置：`node core/doctor.mjs`
* 列出最新可选模板：`node core/registry.mjs templates pdp-generator`
* 若尚未配置 `outputRoot` 且用户未指定 `--out-root`，先向用户确认目标输出路径，不要盲目执行。

### 第 2 步：初始化或核对产品资料目录
```powershell
node scripts/new-sku.mjs <SKU> --template <模板ID>
# 或初始化外部产品目录：
node scripts/new-sku.mjs --dir "<外部产品目录>" --template <模板ID>
```
盘点 `images/`（或目录根目录）内全部真实图片文件名；注意 YAML 中若文件名含 `#` 或冒号必须加双引号；CSV 含英文逗号的单元格用双引号包裹。

### 第 3 步：填写 `spec.yaml` 与表格（原生支持 `.xlsx` / `.xlsm` 与 `.csv`）
* `tables/*.xlsx` 或 `tables/series-models.csv`：带对应产品图的表格，保留 `产品图,型号,标签,...,说明,高亮` 列；同一 Excel 多工作表可通过 `sheet: 工作表名` 或 `file: tables/产品总表.xlsx#型号对比` 指定。
* `tables/*.xlsx` 或 `tables/specs.csv` 的完整规格表推荐使用 `分组,参数项,参数值`。`分组`（group）可选。参数项支持「参数名称、参数名、参数、label」，参数值支持「数值、值、value」。每类只能选一个表头。缺列、列名有歧义或没有完整的数据行时先修正原表，禁止猜列。部分数据缺失时请核对质检提示。
* `spec.yaml`：可设置 `template: <模板ID>`、8 种模块（`hero` | `highlights` | `image_table` | `io_diagram` | `acoustic_metrics` | `gallery_story` | `spec_sheet` | `notes_and_box`）；非技术用户也可直接在工作台 UI「素材与文案」标签页上传图片/Excel 并可视化编辑。

### 第 4 步：执行质检与高清出图
```powershell
# 仅跑素材与规则质检（不依赖输出目录）
node scripts/qa-check.mjs <SKU>

# 通过统一工作流引擎按所选模板导出到用户指定输出目录
node core/runner.mjs run pdp-generator --sku <SKU> --template <模板ID> --out-root "<用户选定的输出目录>"
# 若本机已保存 outputRoot，可省略 --out-root：
node core/runner.mjs run pdp-generator --sku <SKU> --template <模板ID>
```

### 第 5 步：验收与交付
1. 检查生成的 `qa-report.md` 确认 0 阻断错误。
2. 抽检导出的 `slices/` 图片确认版式、表格列宽、对比度与切分边界无异常。
3. 向用户返回输出目录中的 `full/`（完整长图）、`slices/`（电商切片）、`preview.html` 与 `qa-report.md`。

## 发布示例

`studio-demo` 是只读示例，使用演示编号和原创矢量示意图。内置模板新建型号时只初始化型号和空白首屏。请在「素材与文案」填写标题，上传自有图片和表格，再绑定数据源。旧版创建的产品请检查是否仍含演示内容。电商平台预设在 `ecommerce-detail` 中使用。
