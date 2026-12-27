---
name: product-table
description: 在本机按指定行列筛选产品、校验分级方案并导出产品表或对比表。
---

# 智能选表中心

1. 先读项目 AGENTS.md 与 workflows/product-table/workflow.yaml。只打开用户指定的表格。默认只看表头和行数，核对工作表、表头行、型号、单位及重复列。不要根据文件名猜测产品参数。
2. 用户未指定路径时可以预览。导出必须经 core/config.mjs 的 requireOutputRoot 读取本机默认目录或用户指定的本次目录。禁止将原表覆盖。方案只保存在本机 data/table-schemas/。
3. 优先用本地按列分级。在工作台逐列核对公开权限。向外部 AI 提供样本或调用文字模型前必须明确授权并限制发送范围。敏感列只供内部使用。不要依据分类标签编造或修改原始单元格。按客户清单勾选时，只追加唯一匹配的行，重复型号与未匹配项交由用户核对。使用「核对已选」检查未分类项和筛选隐藏的行列。每一列的公开授权独立确认。
4. 使用 MCP 时先调用 workbench_table_inspect，保留 sourceHash、工作表和表头设置。仅在明确授权时提供 sampleColumns。调用 workbench_table_apply_schema 预览行编号，必要时按 offset 分页。确认后用 workbench_table_export 指定原摘要、rowIds、columns 和目标目录。输入发生变化时重新核对。
5. 命令行入口为 node core/runner.mjs run product-table --file "<用户指定文件>" --group-by "分类,系列" --columns "型号,名称" --out-root "<用户指定目录>"。该命令按选中工作表全部行生成内部用表。按产品逐行勾选请用界面或 MCP。
6. 与用户核对实际成品文件、行列数及警告。可用 npm.cmd run test:table 检查回归。发布前按项目总纲执行完整验收，禁止将公司表格、私人方案或生成结果放入 Git。
