# AGENTS.md — 个人产品营销与多模态知识库工作台｜AI 协同开发与交接总纲

本文件面向所有在本工作区接手开发、升级或执行日常任务的 AI Agent / Harness（包括 **腾讯 WorkBuddy**、**DeepSeek + Agent Harness**、**Antigravity**、**Claude Code**、**Cursor**、**Cline**、**OpenClaw** 等）。

> **接手必读原则**：请严格区分下文中 **「✅ 当前已实现」** 与 **「🚧 规划待开发」** 两部分；严禁凭空假设规划中的模块已实现，动手前先核对实际文件系统。

---

## v2.7.0 常用工作与资料保护

- Studio 快速查找位于 `core/studio/public/quick-find.js`。批量出图使用 `batch.js` 和 `core/studio/review.mjs`，复用原出图工作流，按素材、规则和渲染参数复核，禁止将演示内容作为正式批次导出。
- 选表使用清单查找与隐藏行列复核。知识库允许多条已采信公开参数一起带入试写。发布中心本机草稿与审核队列分离，按默认输出目录、知识库和平台隔离，禁止随草稿保存投稿确认。
- `npm.cmd run verify` 已含 `scripts/test-workspace.mjs` 和选表浏览器回归。要额外实跑批量出图，使用 `node scripts/test-workspace.mjs --out-root "<指定验收目录>"`。只用虚构测试资料。

## 一、项目定位与演进目标

本项目是一个面向 **Windows 本地使用、支持跨电脑自选路径部署、通过 GitHub 分发** 的「个人产品营销与多模态知识库工作台」，采用**声明式可修改工作流架构（`workflows/*/workflow.yaml` + `packs/*/rules.yaml`）**：

1. **统一工作台框架与可修改工作流底座（✅ 已落地并验证）**：
   * **未选择输出路径则不工作**：不硬编码任何磁盘路径；每台电脑通过 工作台目录选择器或 Windows 原生文件夹选择弹窗（`core/select-folder.mjs` / `工作台.bat`）或 `--out-root "<目录>"` 自选输出路径，本机配置写入被 `.gitignore` 屏蔽的 `workbench.config.json`。
   * **工作流支持自由修改**：步骤开关/顺序、多平台预设、输出子目录命名格式、行业敏感词库、以及详情彩页版式模板全部外置在 YAML/CSS 中，无需改动核心执行代码即可自定义。
2. **产品详情彩页工作流 `pdp-generator`（✅ 已完整落地，面向客户发图与资料彩页）**：
   * 去除电商平台预设干扰，内置 **4 套彩页版式模板**（`hifi-flagship` / `catalog-clean` / `compact-cards` / `retro-acoustic`）+ **3 套配色主题**；
   * 支持产品图片 + 带对应产品图的 **Excel (`.xlsx` / `.xlsm`) / CSV / YAML** 表格 + 文字说明（含 Web UI 内直接上传素材与可视化表单编辑）→ 自动质检 → 导出 `2x` 超清 PNG/JPG 完整长图与分段图。
3. **电商详情页工作流 `ecommerce-detail`（✅ 已完整落地，面向淘宝/天猫/京东/抖音上架）**：
   * 独立可编辑 `workflows/ecommerce-detail/workflow.yaml`，内置 **4 组电商平台预设**（淘宝移动 / 抖音快节奏 / 京东移动 / 京东 PC 990 PNG）与 **4 套独立电商高转化模板**（`ecom-flagship` / `ecom-conversion` / `ecom-clean-light` / `ecom-warm-story`），支持广告法合规体检与 DOM 边界防截断切片。
4. **创作与发布中心 `daily-content`（✅ v2.6.0）**
   * 知识库引文或自主写稿 → 小红书、搜狐号或知乎定稿 → 规则检查和人工复核 → 本机队列。标题、正文、附文和封面排版文字中的限制词与别名合计最多两次。排期到点只提醒。
   * 支持三个平台的网页辅助发布和知乎已授权账号的逐篇纯文字投稿。真实投稿必须单篇预览和二次确认。禁止代用户确认、提取 Cookie 或在结果不明时重投。测试使用模拟接口。回归运行 `npm.cmd run test:daily`。
5. **个人知识库 `kb-manager`（✅ v2.4.0）**：
   * 独立的 Studio 页面支持按用途先规划分类、预览调整、确认入库、检索原文、按引文试写和保存本地稿件。文字规划和视觉识别需逐次启用。也可手动复制提示词并校验网页 AI 返回的方案。
   * 新资料默认内部可见，试写只使用勾选的可公开引文。文章的限制词和别名合计最多两次。自动审稿仅提供辅助检查，禁止编造实测经历。可由用户将引文和草稿带入发布中心。
   * 本地 AI 整理中心支持多目录增量扫描、产品档案、跨资料参数汇总、冲突核对和本库纠错记忆。调用 AI 辅助提取复用文字模型并须单次授权。确认事实与公开授权独立，禁止自动采纳冲突项。
6. **智能选表中心 `product-table`（✅ v2.5.0）**
   * 支持多文件与多工作表、粘贴表格、已采信公开知识库参数、六级分组、产品与字段勾选、对比、Excel / CSV / PDF / PNG 导出。AI 只提供建议，敏感列禁止公开，外发需逐列确认。
   * 分级规则和历史在本机 `data/`。默认模板偏好和输出根目录保存在本机配置。升级后须从原安装目录重启，保留自建模板和业务文件。选表回归运行 `npm.cmd run test:table`。

---

## 二、已拍板的硬性架构约束（所有后续 AI 必须遵守）

### 1. 路径安全与「未选择路径则不工作」铁律
* **严禁写死个人盘符或绝对路径**；本仓库跨电脑使用且计划开源。
* **硬红线**：运行任何有文件产出的工作流前，必须校验是否已选定输出根目录（`--out-root` 或 `workbench.config.json -> paths.outputRoot`）；**未选择路径时必须直接阻止运行（Exit Code 2）并引导用户选择目录**，禁止静默落盘到未知位置。

### 2. 运行环境与命令规范（Windows 优先）
* **目标操作系统**：Windows（当前电脑与另一台部署电脑均为 **Windows**）。
* **Shell 约束**：PowerShell 经常禁用 `npm.ps1`，命令行优先直接执行 `node ...`；确需调用 `npm` 时一律使用 `npm.cmd`。
* **零重型浏览器下载**：无头截图复用系统自带的 **Google Chrome** 或 **Microsoft Edge**（`core/browser.mjs`，支持 `BROWSER_PATH` 覆盖）。
* **零外部数据库依赖**：知识库索引采用 Node.js 22.13+ 内置的单文件 **SQLite（FTS5）**，位于 `paths.kbDir/index/workbench.db`，禁止引入 Docker / Postgres / Elasticsearch / Milvus。

### 3. 仅使用项目级 Skill（严禁污染全局目录）
* 所有工作流技能统一放置在当前工作区 `skills/<skill-name>/SKILL.md`。
* **硬红线**：**禁止**将技能安装或软链到用户全局目录（如 `%USERPROFILE%\.agents\skills`、`.workbuddy\skills`、`.claude\skills`、`.codex\skills`）。

### 4. 开源与私密数据物理隔离（GitHub 安全红线）
* `.gitignore` 已硬屏蔽 `workbench.config.json`、`.env`、`data/`、`inbox/`、`kb/`、`drafts/`、`workspace-out/`、`*.db`、`published-log.csv` 及 `products/*/output*/`。仅允许提交 `products/studio-demo/` 中白名单内的原创示例文件。
* **禁止提交到 Git 的内容**：任何真实客户资料、私密 PDF/原图、API Key、本机 `workbench.config.json`。推送前必跑 `node core/doctor.mjs`。

### 5. AI 模型统一接入规范（双协议适配器）
凡需要调用外部大模型的模块，必须通过 `workbench.config.json -> ai` 支持两类协议，严禁硬编码厂商或密钥：
1. **OpenAI 兼容接口（`openai-compatible`）**：自由接入 **豆包视觉 / DeepSeek / 通义千问 VL / 任意 OpenAI 兼容网关**；
2. **Gemini 原生接口（`gemini`）**：原生支持 Gemini 多模态（PDF/图片理解与文本生成）。

### 6. 硬件与电商内容保真红线
* **严禁让生图模型画中文卖点字或参数表**：所有文字、表格、接口编号标注、卡片图与规格参数均由 HTML/CSS + Chrome `2x` 渲染输出。
* **严禁编造参数与接口**：功率（`W`）必标负载阻抗（`4Ω` / `8Ω`）并区分 RMS 与峰值；广告法违禁词规则维护在 `packs/audio-hifi/rules.yaml`。

---

## 三、✅ 当前已实现的代码地图与运行命令

```text
product-marketing-workbench/
├── .gitignore                                # 开源防泄密屏蔽规则
├── AGENTS.md                                 # 本文件：项目总纲、约束与交接手册
├── README.md                                 # 用户使用说明
├── CHAT_AI_PROMPT.md                         # 豆包 / DeepSeek 网页版专用提示词模板
├── workbench.config.example.json             # 本机路径与 AI 接口配置模板（开源安全）
├── 工作台.bat                                 # Windows 双击主入口，仅监听本机 127.0.0.1 并自动打开浏览器
├── 工作台-命令行.bat                           # 备选终端交互菜单入口
├── 创建桌面快捷方式.bat                         # 一键在当前 Windows 桌面生成「产品营销工作台」快捷方式
├── 一键更新工作台.bat                           # ZIP 正式包在线升级，Git 克隆版快进更新
├── 升级旧版.bat                               # 从新版 Windows ZIP 中选择旧安装目录，就地升级
├── 生成彩页.bat                               # 详情彩页快捷入口（内部同样遵守未选路径弹窗强校验）
├── package.json                              # js-yaml, playwright-core, pdfjs-dist, @napi-rs/canvas, image-size
├── core/
│   ├── output.mjs                            # 验证子目录并为重复导出分配新版本
│   ├── config.mjs                            # 本机配置读写 + requireOutputRoot 强校验门禁
│   ├── select-folder.mjs                     # Windows 原生 FolderBrowserDialog 弹窗选路径
│   ├── registry.mjs                          # 读取 workflows/registry.json、workflow.yaml 与模板库
│   ├── runner.mjs                            # 统一工作流执行引擎（按 workflow.yaml 步骤顺序与开关运行）
│   ├── browser.mjs                           # 本机 Chrome / Edge 自动探测
│   ├── doctor.mjs                            # 跨电脑环境自检 + 开源防泄密检查
│   ├── release-check.mjs                     # 产品白名单、忽略规则与 Git 索引检查
│   ├── update.mjs                            # ZIP 更新状态和命令行入口，界面点击确认后才下载安装
│   ├── update-{source,archive,package,install}.mjs # GitHub 获取、归档校验、发布清单、备份和回滚
│   ├── interactive.mjs                       # 备选终端交互菜单逻辑
│   ├── mcp/server.mjs                        # 标准 MCP Server（stdio JSON-RPC，10 个工作台工具）
│   ├── ai.mjs                                # 文字和视觉模型双协议适配，限制请求与响应大小
│   └── studio/                               # ✅ 本地可视化 Web 工作台 UI（node:http）
│       ├── kb.mjs                            # 本机知识库 API、30 分钟预览与草稿保存
│       ├── organizer.mjs                     # 本机档案查询、冲突采信、纠错规则和可选文字 AI 建议
│       ├── server.mjs                        # 本地 API 与静态服务（预览/出图/素材上传与编辑/目录浏览器/配置/MCP）
│       └── public/                           # index.html / styles.css / app.js（工作流中心 / 素材与文案 / 知识库 / MCP）
├── workflows/
│   ├── registry.json                         # 已注册工作流总表（可启停/排序/新增）
│   ├── pdp-generator/                        # ✅ 工作流 1：产品详情彩页（客户发图/画册，无电商预设干扰）
│   │   ├── workflow.yaml                     # 可修改步骤开关、输出子目录命名规则
│   │   ├── steps.mjs                         # 原子步骤实现（加载/素材校验/合规体检/渲染/切片/报告）
│   │   ├── renderer.mjs                      # 8 模块渲染引擎（支持模板 override.css + 跨盘符图片路径）
│   │   ├── csv.mjs                           # RFC-4180 CSV 解析器
│   │   ├── xlsx.mjs                          # 零依赖纯 Node Excel (.xlsx / .xlsm) 多工作表解析器
│   │   ├── table-loader.mjs                  # 统一 CSV / Excel 表格加载器（支持 sheet 与 #SheetName）
│   │   ├── power-check.mjs                   # 功率与负载阻抗 / RMS 专项质检
│   │   ├── paths.mjs                         # 外部目录/平铺图/中文与 # 安全编码 + 跨盘符 URL
│   │   └── templates/                        # ★ 4 套可选可编辑详情彩页版式模板
│   ├── ecommerce-detail/                     # ✅ 工作流 2：电商详情页（淘宝/天猫/京东/抖音上架专用）
│   │   ├── workflow.yaml                     # 含 4 组电商平台预设 + 可修改步骤 + 独立输出规则
│   │   ├── steps.mjs                         # 复用共享渲染切片引擎
│   │   └── templates/                        # ★ 4 套电商详情页转化模板 (ecom-flagship 等)
│   ├── product-table/                        # 智能选表，来源核对、分级方案、字段权限与成表
│   ├── daily-content/                       # 三平台稿件、排期、网页辅助与知乎单篇接口
│   │   ├── editorial.mjs / cards.mjs         # 引文、关键词、规则审核与离线封面
│   │   ├── steps.mjs / service.mjs           # CLI 仅本机导出，Studio 逐篇预览与确认
│   │   └── ledger.mjs / zhihu.mjs            # 本机 SQLite 队列、台账、授权接口与回执
│   └── kb-manager/                          # ✅ 本地首版，workflow.yaml 与 steps.mjs 控制扫描、解析、规划和入库
│       ├── extract.mjs                       # 文件解析、页码和表格行定位，可选视觉识别
│       ├── store.mjs                         # 本地 SQLite FTS5、授权、去重与原件核对
│       ├── incremental.mjs                   # 多目录增量队列与本地分批预览
│       ├── product-extract.mjs               # 型号、字段和原文定位，文字 AI 建议需校验
│       ├── product-index.mjs                 # SQLite v2 派生档案、单位比对、纠错重算及采信失效
│       └── assistant.mjs                     # 分类规划、依据资料试写与审核
├── packs/audio-hifi/
│   ├── rules.yaml                            # 可编辑行业规则（广告法敏感词库、阻抗校验、默认页脚）
│   └── themes/                               # base.css + dark-gold / studio-silver / warm-tube
├── skills/
│   ├── daily-content/SKILL.md               # 创作审核、队列操作与授权边界
│   ├── product-table/SKILL.md                # 本机智能选表与 MCP 操作
│   ├── kb-manager/SKILL.md                   # 项目级技能：规划、入库与试写
│   └── audio-detail-page/SKILL.md            # 项目级技能：详情彩页执行协议
├── scripts/                                  # 兼容命令入口（转发至 core/runner.mjs 与 pdp-generator）
│   ├── build.mjs / qa-check.mjs / new-sku.mjs / test-workflow.mjs
└── products/                                 # 示范型号（studio-demo）
```

### 常用已验证命令
```powershell
# 0. 各电脑从 GitHub 获取代码后独立启动本机工作台（可用 --port 指定端口）
node core/studio/server.mjs --open

# 1. 弹窗选择并保存本机输出目录（或直接设置）
node core/select-folder.mjs --save-output
node core/select-folder.mjs --set-output "D:\我的产品交付"

# 2. 查看所有可修改工作流 & 详情彩页可选模板
node core/registry.mjs list
node core/registry.mjs templates pdp-generator

# 3. 通过统一工作台引擎运行详情彩页工作流（未选路径时需传 --out-root）
node core/runner.mjs run pdp-generator --sku studio-demo --template catalog-clean --out-root "D:\我的产品交付"
node core/runner.mjs run pdp-generator --sku studio-demo --template compact-cards --out-root "D:\我的产品交付"
node core/runner.mjs run ecommerce-detail --sku studio-demo --preset jd-pc-png --out-root "D:\我的产品交付"
node core/runner.mjs run pdp-generator --dir "D:\外部产品目录" --template retro-acoustic --out-root "D:\我的产品交付"

# 4. 新建产品型号目录（可选初始模板）& 仅跑质检 & 环境自检 & 回归测试
node scripts/new-sku.mjs AMP-K200 --template catalog-clean
node scripts/qa-check.mjs studio-demo
node core/doctor.mjs
node scripts/test-workflow.mjs
npm.cmd run test:kb
npm.cmd run test:daily
```

---

## 四、🚧 后续升级路线图与开发顺序

1. **优先完善 `workflows/kb-manager/`**
   * 跟进实际资料的分类效果、识别质量、引用核对与文风反馈。真实资料、外发模型和对外发布须遵照用户授权范围。
2. **后续方向 `workflows/daily-content/`**
   * 小红书当前支持一张封面，可扩展为多张图文卡片。新增其他平台接口前先核实官方接入条件和用户授权，禁止用账号登录状态推定投稿权限。

---

## 五、AI 接手开发检查清单

1. 动手前先读 `AGENTS.md` 与对应 `skills/<name>/SKILL.md`。
2. 任何写入输出文件的步骤必须调用 `core/config.mjs -> requireOutputRoot()`，不得绕过「未选择路径则不工作」的红线。
3. 新增工作流只需在 `workflows/<id>/` 新增 `workflow.yaml` + `steps.mjs` 并在 `workflows/registry.json` 注册；新增彩页模板只需在 `workflows/pdp-generator/templates/` 新增目录并登记进 `templates/registry.json`。
4. 修改任何代码、模板或样式后，必跑 `node scripts/test-workflow.mjs` 和 `node core/doctor.mjs`，并实跑生成样例图片且人工看图验收。
5. 发布 Windows 版前运行 `npm.cmd run verify`。提交后用 `node scripts/package-release.mjs --out-root "<指定的发布目录>"` 从已审核的 HEAD 打包并验证，保留内置 `.release-files.json`。发布资产名使用 `product-marketing-workbench-版本号-windows.zip`。严禁上传 `.workbench-updates/` 备份。
