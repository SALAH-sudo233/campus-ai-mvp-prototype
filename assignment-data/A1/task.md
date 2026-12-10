# 学生作业：销售数据分析

工作区 `input/sales.csv` 是某校园商店 9 月的销售记录，列固定为 `date,category,qty,amount`，每行一笔；`qty` 为件数，`amount` 为该笔金额（元）。

请完成以下工作：

1. 读取 `input/sales.csv`，按 `category` 汇总总销量（`qty` 之和）和总金额（`amount` 之和）。
2. 找出总金额最高的 category。
3. 把结果写入当前目录的 `summary.json`，至少包含：
   - `categories`：每个 category 的总销量与总金额；
   - `top_category`：总金额最高的 category；
   - `total_amount`：所有记录金额之和。
4. 写一份 `report.md`，用一小段中文结论说明各分类表现，并明确写出总金额最高的 category。结论至少 20 个字符，需自行撰写，不能只复制 JSON。

金额可以保留两位小数。不需要图表。
