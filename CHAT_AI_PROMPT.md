# 豆包 / DeepSeek 网页版专用提示词模板（零代码配合本地一键出图）

如果您平时习惯在 **豆包（网页版/App/电脑端）** 或 **DeepSeek（网页版/App）** 里整理产品资料和生图，请直接复制下方对应模板发送给它们。

发送前请确认资料可以提供给外部服务，移除客户信息和未获授权的内容。将整理好的文件保存到 `products/<您的型号>/` 目录，双击 **`工作台.bat`**，先预览和质检，再选择输出目录生成图片。

---

## 模板一：把杂乱参数资料 → 直接转为 `spec.yaml` + 表格 `CSV`

> **适用工具**：DeepSeek（强烈推荐）、豆包、Kimi 等任意聊天 AI
> **使用方式**：把下方代码块整段复制发给 AI，并在最底部的【我的产品资料】处贴上您的参数文档、聊天记录和图片文件名。

```markdown
你是一位资深音响功放电商策划师与数据工程师。请根据我提供的产品原始资料和已有图片文件名，严格按照以下格式输出可直接运行的详情彩页配置文件。

【严格规则】
1. 只能使用我提供的真实图片文件名，绝对不要自己编造图片文件名。
2. 功率数据必须注明阻抗（如 4Ω / 8Ω）并区分 RMS 额定功率与峰值功率；严禁出现广告法极限词（最、第一、顶级、国家级、绝对、零失真、碾压、完爆）。
3. CSV 表格里凡是包含英文逗号 `,` 的单元格，必须用英文双引号 `""` 括起来。
4. 详情彩页保留真实技术参数、测量条件和安全接线提醒。原始资料如有适用场景、表底附注和页脚声明，分别写入 spec_sheet 的 usage、footnote 和 meta 的 footer，缺失就留空。由工作台勾选决定是否显示，勿重复写进图片、首屏或其他模块。
5. 只输出下面 3 个代码块，不要在代码块内部添加多余解释：
   - 文件 1：`tables/series-models.csv`（列头固定：`产品图,型号,标签,额定功率,输入接口,核心特性,说明,高亮`，其中 `高亮` 只能填 `是` 或 `否`）
   - 文件 2：`tables/specs.csv`（列头固定：`分组,参数项,参数值`）
   - 文件 3：`spec.yaml`（严格按下方字段结构生成）

【`spec.yaml` 必须遵守的结构】
theme: dark-gold   # 可选：dark-gold（黑金发烧风）| studio-silver（钛灰浅色风）| warm-tube（暖胡桃木复古胆机风）
meta:
  brand: "品牌名"
  model: "型号"
  title: "页面标题"
sections:
  - id: hero
    type: hero
    tag: "产品定位角标"
    model: "品牌 + 型号"
    title: "两行以内主标题\n可用\n换行"
    description: "一句话核心卖点简介（45字以内）"
    image: "首屏主图文件名.jpg"
    image_fit: cover
    badges:
      - { value: "参数值1", label: "指标说明1" }
      - { value: "参数值2", label: "指标说明2" }
      - { value: "参数值3", label: "指标说明3" }
      - { value: "参数值4", label: "指标说明4" }
  - id: highlights
    type: highlights
    eyebrow: "CORE HIGHLIGHTS"
    title: "核心卖点大标题"
    subtitle: "副标题说明"
    items:
      - { kicker: "英文小标", metric: "核心数字", title: "卖点标题", description: "卖点解释" }
      - { kicker: "英文小标", metric: "核心数字", title: "卖点标题", description: "卖点解释" }
      - { kicker: "英文小标", title: "通栏图文卡片标题", description: "卖点解释", image: "产品图文件名.jpg", wide: true }
  - id: series-compare
    type: image_table
    mode: rows   # rows=横向对比表格，cards-table=左大图+右参数说明卡
    eyebrow: "SERIES COMPARISON"
    title: "同系列产品型号与参数对照表"
    subtitle: "副标题说明"
    csv: tables/series-models.csv
    product_col_label: "机型图示与型号"
    image_col: 产品图
    name_col: 型号
    badge_col: 标签
    highlight_col: 高亮
    note_col: 说明
    image_fit: cover
    show_row_notes: true
    columns: [额定功率, 输入接口, 核心特性]
  - id: rear-io
    type: io_diagram
    eyebrow: "REAR PANEL"
    title: "背面接口与接线说明"
    subtitle: "副标题"
    image: "背面图文件名.jpg"
    ports:
      - { num: 1, x: 20, y: 36, name: "接口名称", direction: "输入", description: "接线说明" }
    note: "安全接线提醒"
  - id: full-specs
    type: spec_sheet
    eyebrow: "SPECIFICATIONS"
    title: "完整技术规格参数表"
    subtitle: "副标题"
    csv: tables/specs.csv
  - id: notes-box
    type: notes_and_box
    eyebrow: "IN THE BOX"
    title: "装箱清单与使用提醒"
    packing_list:
      - { name: "主机", qty: "× 1 台" }
    notice_title: "接线与使用注意事项"
    notices:
      - "注意事项1"
    services:
      - { title: "质保承诺", sub: "补充说明" }

---
【我的产品资料】
1. 品牌与主推型号：（在这里填写）
2. 已有图片文件名列表（已放进 images/ 文件夹）：
   - 例如：front.jpg（正面主图）
   - 例如：rear.jpg（背面接口图）
   - 例如：model-b.jpg（同系列另一款图）
3. 风格偏好：深空黑金 / 浅色钛灰 / 复古暖胆
4. 原始参数文档 / 卖点资料：
（直接把 Word/Excel/聊天记录粘贴在这里）
```

---

## 模板二：用豆包生成高端“声学场景/背景氛围图”（不篡改实物）

> **核心原则**：不要让豆包直接画带有中文卖点字的详情页，也不要让它凭空重画你的功放接口；只用它生成**高级声学空间背景图**或**对实拍白底图换高质感背景**。

### A. 仅生成高级听音空间空台面（适合搭配透明抠图 PNG）
```text
请帮我生成一张商业级摄影作品，画面是一个现代极简发烧听音室的深胡桃木音响机柜台面，视角为平视略微俯拍，台面正中央干净空置，专门留出摆放 Hi-Fi 功放的位置。背景是柔和虚化的竖条纹木质声学吸音墙板和一对哑光黑色落地音箱，暖金色侧逆光勾勒质感，中画幅商业棚拍影调，画面干净高级。严格要求：台面中央不要放任何电器，画面中绝对不要出现任何文字、Logo 或水印，画幅 16:9。
```

### B. 上传您的实拍功放图，让豆包仅换高级桌面环境（保真换背景）
```text
请严格保留我上传图片中这台音响功放的完整外观、面板旋钮、接口、比例和机身丝印文字不要做任何改动或变形，仅将背景替换为高级暗调发烧听音室的深色胡桃木桌面，加入自然柔和的暖金色侧轮廓光和底部真实台面接触阴影，商业电商棚拍质感，画面中不要添加任何宣传文字或水印，画幅 4:3。
```

---

## 模板三：把已有中文彩页一键翻译成英文独立站 / 亚马逊版

```markdown
请将下面这份 `spec.yaml` 和 `tables/*.csv` 翻译改写为地道欧美 Hi-Fi 发烧圈风格的英文（保留所有 YAML 键名、图片文件名、数字单位和 `产品图/型号/标签/高亮/说明` 结构不变；表头列名同步翻译为简洁英文并在 `spec.yaml` 的 `columns` 中保持完全一致）：

（粘贴您的中文 spec.yaml 和 CSV）
```

---

## 保存与一键出图（3 步）

1. 在电脑上运行 `node scripts/new-sku.mjs 您的型号名` 新建空白产品目录，保留 `products/studio-demo` 供预览。
2. 把产品图片放进 `images/`，把 AI 生成的 3 段内容分别粘贴覆盖到 `spec.yaml`、`tables/series-models.csv`、`tables/specs.csv`（用记事本保存时编码选 **UTF-8**）。
3. 双击根目录 **`工作台.bat`**，选择型号和模板。核对产品图、功率条件、接口和质检报告后，选择目录并导出。
