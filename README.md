# 产品营销工作台

把一份产品资料排成客户彩页和电商详情页。在 Windows 本机上传图片和 Excel / CSV 表格，编辑文案、切换模板并检查素材，再导出完整长图和分段图。

**[下载 Windows 版 v2.3.0](https://github.com/Ych279/product-marketing-workbench/releases/download/v2.3.0/product-marketing-workbench-2.3.0-windows.zip)** · [旧版如何更新](#已下载的工作台如何更新) · [更新说明](CHANGELOG.md) · [示例资料](products/studio-demo) · [Apache-2.0](LICENSE)

<p align="center">
  <img src="products/studio-demo/images/pair.svg" width="630" alt="DEMO-001 桌面音箱示例，琥珀色与石墨灰搭配的原创矢量示意图">
  <br><sub>DEMO-001 是无实际品牌的虚构排版示例。工作台使用 HTML 和 CSS 排版文字、标注与表格。</sub>
</p>

## 第一次使用

1. 安装 [Node.js](https://nodejs.org/) 22 或更高版本，确认本机有 Chrome 或 Edge。
2. 将 ZIP **完整解压到可写目录**，双击 `工作台.bat`。首次启动会联网安装锁定版本的依赖，随后自动打开浏览器。无需下载额外浏览器或填写 API Key。
3. 默认打开 `studio-demo`。点选四张模板缩略图比较效果，用「适宽」查看整幅画布。点「仅跑质检」检查示例，无需选择输出目录。
4. 点击顶部「选择输出目录」保存本机默认位置，或在导出参数底部临时选择一次。确认顶部显示的路径，点击生成按钮。
5. 在「导出」中检查成品。关闭启动窗口或按 `Ctrl+C` 可停止服务。

工作台只监听 `127.0.0.1`。每台电脑各自下载或克隆，单独选择资料和输出目录。GitHub 用于分发代码，产品资料和导出历史不会通过仓库自动同步。

## 已下载的工作台如何更新

**v2.1 / v2.2 ZIP 用户只需手动升级一次。** 无需安装 Git，也无需搬移产品资料。

1. 保存修改，关闭工作台启动窗口、其他工作台实例和 MCP 进程。
2. 下载上方 Windows 版 ZIP，完整解压到一个**单独的新文件夹**。不要直接覆盖原目录，也不要用 GitHub 的 Source code 压缩包。
3. 双击新文件夹里的 `升级旧版.bat`，在弹窗中选中**原来存放 `工作台.bat` 的文件夹**。程序会校验新包、备份将被替换的文件，并在原目录安装。依赖齐全且版本相同时无需再次下载。
4. 看到升级成功后，从**原目录**双击 `工作台.bat`。左侧应显示 `v2.3.0 · ZIP`，原有桌面快捷方式仍指向这里。

**v2.3 及以后 ZIP 版**启动时在后台向 GitHub 查询最新正式版，无需账号。发现新版后，先保存修改并关闭其他工作台和 MCP 进程，再点左侧「更新到 v…」并确认。安装时保留当前启动窗口，完成后关闭并重新打开 `工作台.bat`。也可关闭工作台后双击 `一键更新工作台.bat`。

检查更新只请求公开发布信息，不发送产品资料、配置和密钥。断网仍可使用已安装好依赖的工作台。若想跳过启动检查，可运行 `node core/studio/server.mjs --open --no-update-check`，以后手动点「检查更新」。

### 资料保护与恢复

- 在线安装会核对官方 Windows 包的大小、GitHub 提供的 SHA-256 和包内文件清单。旧版升级入口只读取新包清单内的发布文件。
- 个人产品、图片、导出目录、`workbench.config.json`、自建模板以及改过的模板、注册表、工作流配置和行业规则留在原处。未修改的内置演示会随版本更新。直接修改过的程序代码会被替换，开发者请先另存改动。
- ZIP 更新把受影响的原文件存到原目录的 `.workbench-updates/<升级记录>/backup/`。安装或自检报错时自动回滚。这个备份只保存需要替换的文件，请另行备份个人资料。
- 遇到断电、强制关闭或回滚未完成，请先确认所有工作台及更新进程都已退出，保留整个原目录副本。查看最新记录中的 `changes.json`，按 `replaced` 从 `backup/` 恢复同名文件，核对并移走 `added` 中的新文件。如有旧依赖备份，恢复 `backup/node_modules/`。确认恢复一致后再移走 `.workbench-updates/updating.lock` 并重新启动。有 `installed` 标记表示自检已通过。

**Git 克隆版**保留 Git 更新方式。先保存并提交或暂存本地更改（`git stash`），关掉工作台。v2.1 / v2.2 首次升级请在项目目录运行 `git pull --ff-only` 后双击 `工作台.bat`。以后可用 `一键更新工作台.bat` 快进更新、同步依赖并自检。Git 版由 Git 管理版本和恢复，界面不会用 ZIP 覆盖仓库。

## 选择工作流

| 工作流 | 适用场景 | 四套内置模板 |
| --- | --- | --- |
| 详情彩页 | 发给客户、制作资料页 | 黑金全屏、商务清单、紧凑卡片、复古画报 |
| 电商详情页 | 按平台准备上架素材 | 黑金旗舰、快节奏转化、浅色简洁、暖色故事 |

两条工作流共用同一份产品资料。仅电商详情页提供平台预设，手选模板后会切换到模板自己的默认参数。

| 电商预设 | 逻辑宽度 | 默认成品宽度 | 分段图 |
| --- | ---: | ---: | --- |
| 淘宝 / 天猫 `taobao-mobile` | 750 px | 1500 px | JPG |
| 抖音 `douyin-fast` | 750 px | 1500 px | JPG |
| 京东移动 `jd-mobile` | 750 px | 1500 px | JPG |
| 京东 PC `jd-pc-png` | 990 px | 1980 px | PNG |

默认按 2 倍像素渲染。分段时优先沿模块、卡片或表格行切分，实际高度可能与目标不同。上架前请对照目标平台的尺寸、格式和文件大小要求。

## 换成自己的产品

在界面点「新建型号」，或在项目根目录运行 `node scripts/new-sku.mjs MY-MODEL --template catalog-clean`。内置模板只会初始化型号和空白首屏，品牌可留空。也可点击「外部目录」直接选择已有 `spec.yaml` 的资料夹。

想在网页内完成操作，可从 **「素材与文案」 → 「新建我的产品目录」** 开始。公开示例 `studio-demo` 只读。

1. **上传产品图**。可多选 JPG、PNG、WebP 等图片，单个文件不超过 10 MB。设定主图后，将需要对比的图片文件名填入表格的「产品图」列。
2. **上传并绑定表格**。支持 Excel（`.xlsx`、`.xlsm`）和 UTF-8 CSV，单个文件不超过 10 MB。选择工作表，核对图片匹配结果，点击「设为图文对比表」或「设为完整规格表」。同一工作簿可以分别绑定两张工作表。表头放在首个非空行。解析器读取单元格保存的值，不运行宏或重新计算公式。嵌入工作表的图片请另行上传。
3. **填写文案并保存**。可修改品牌、型号、标题、卖点徽章、注意事项与包装清单。保存后预览会刷新。高级模式支持直接编辑完整的 `spec.yaml`。同名素材需确认后才能覆盖。

网页导出前会检查部分演示标记、空白首屏和未保存的修改。从旧版升级时，已有产品资料不会自动改写。请核对所有图片和表格，尤其是曾复制过演示资料的型号。

### 手动整理产品目录

| 文件 | 编辑内容 |
| --- | --- |
| [spec.yaml](products/studio-demo/spec.yaml) | 型号、标题、文案、图片文件名、页面模块与顺序（表格可用 `file:` 或 `csv:`，多 Sheet 可设 `sheet:` 或 `表.xlsx#工作表名`） |
| [images/](products/studio-demo/images) | 放入有权使用的产品图片，保留真实外观和接口 |
| `tables/*.xlsx` 或 [tables/series-models.csv](products/studio-demo/tables/series-models.csv) | 每行对应一个型号，`产品图` 列填写图片文件名 |
| `tables/*.xlsx` 或 [tables/specs.csv](products/studio-demo/tables/specs.csv) | 依次填写 `分组`、`参数项`、`参数值` |

CSV 需保存为 UTF-8，含英文逗号的字段请加双引号；YAML 中含 `#` 的文件名请加引号。修改后刷新预览。

质检会提示缺图、敏感用词、输出功率缺少负载阻抗或 RMS / 峰值标注等问题。它无法判断图片与实物是否一致，也无法核验参数真实性。请以产品说明书、铭牌和实测资料为准，逐项复核提醒。

## 导出与版本

- `full/` 存放完整长图，`slices/` 存放分段图。选择双格式时，完整图包含 PNG 和 JPG，分段图为 JPG。
- `preview.html` 引用本地素材，移动资料后可能失效。向客户交付时可直接发送图片。
- `qa-report.md` 记录质检结果和每张图片的尺寸。重复导出会新建带 `-2`、`-3` 等后缀的目录，保留先前版本。
- 「导出」按工作流展示本次启动期间的记录，服务最多保留最近 30 次。重启后仍可从磁盘打开已保存的文件。

## 命令行

使用 Git 的用户可以在 PowerShell 中运行以下命令。

```powershell
git clone https://github.com/Ych279/product-marketing-workbench.git
cd product-marketing-workbench
npm.cmd ci --ignore-scripts --no-audit --no-fund
node core/studio/server.mjs --open
```

在项目根目录运行 `npm.cmd run verify` 可连续执行自检和回归测试。以下命令也可单独执行。

```powershell
node core/doctor.mjs
node scripts/test-workflow.mjs
node scripts/qa-check.mjs studio-demo
node core/registry.mjs templates pdp-generator
node core/registry.mjs templates ecommerce-detail
```

下面的命令会先询问本次输出位置，无需保存默认路径。

```powershell
$dest = Read-Host '请输入本次输出目录的完整路径'
if ($dest.Trim()) {
  node core/runner.mjs run pdp-generator --sku studio-demo --template catalog-clean --out-root "$dest"
  node core/runner.mjs run ecommerce-detail --sku studio-demo --preset jd-pc-png --out-root "$dest"
}
```

如果没有指定 `--out-root`，出图命令会查找本机保存的输出目录。两者均为空时退出码为 `2`。找不到浏览器时可将环境变量 `BROWSER_PATH` 指向本机 Chrome 或 Edge 可执行文件。

## 自定义与数据边界

- 在「工作流与模板编辑」中复制模板，再修改 `template.yaml` 和 `override.css`。工作流步骤及输出命名见 [彩页配置](workflows/pdp-generator/workflow.yaml) 和 [电商配置](workflows/ecommerce-detail/workflow.yaml)，质检词库见 [行业规则](packs/audio-hifi/rules.yaml)。
- 「MCP 与 AI 接入」提供本机 stdio 配置和 7 个工具。使用可信客户端，并核对客户端的数据传输设置。普通出图无需调用模型。可选的 OpenAI 兼容和 Gemini 配置保存在本机明文 `workbench.config.json`。
- `.gitignore` 默认排除本机配置、密钥文件、私有产品、知识库和导出目录。仅 [studio-demo](products/studio-demo) 的六个指定文件可作为公开产品示例。提交前运行 `node core/doctor.mjs`，并人工检查 `git diff --cached`。请勿分享含私密路径或密钥的配置、日志和截图。
- 需要协助整理资料时，可阅读 [提示词示例](CHAT_AI_PROMPT.md) 和 [项目技能](skills/audio-detail-page/SKILL.md)。向外部服务发送资料前请确认授权并脱敏。

每日多平台发文和多模态知识库目前只有规划入口与配置文件。当前版本可运行的工作流为详情彩页和电商详情页。

## 许可

本项目使用 [Apache License 2.0](LICENSE)。
