# 阶段2.1 新增统计接口及字段说明

接口仍是 `GET /api/monitoring-stats`。权限、客户隔离和正式/内部范围与阶段2相同。

新增或收紧的查询参数：

- `page`：从 1 开始，默认 1。
- `pageSize`：默认 100，最大 200。
- `from`、`to`：可空；有值时必须是合法的 `YYYY-MM-DD`，且开始不能晚于结束。
- `grain`：只允许 `day`、`month`、`quarter`、`year`。

新增或调整的返回字段：

- `applicableTotal`：适用虫种合计。不含盗食情况、灭蝇灯「其他」和监测「数量」。
- `applicableNote`：上述口径说明。
- `flyLampTotal`：灭蝇灯飞虫合计，不含「其他」。捕蝇笼「蝇」不并入。
- `defenseTrends`：按 `outer`、`passage`、`buffer`、`unset`、`unrecorded` 分组的月度数组。
- `defenseTrendsPreviousYear`：所选区间同比到上一年的同样月度数组。
- 每个月的 `bait`：`assignedCount`、`judgedCount`、`stolenCount`、`fewCount`、`manyCount`、`noneCount`、`unknownOnlyCount`、`uninspectedCount`、`rate`、`rateDisplay`。
- 每个月的 `rodent`：`trapFacilityCount`、`monitoredCount`、`positiveCount`、`actualCount`、`recommendedRate`、`recommendedRateDisplay`、`recommendedRateReason`、`abnormalFacilityIds`。
- `recordsTotal`、`recordsPage`、`recordsPageSize`。`records` 只含当前页。
- `areas[]` 增加 `site`、`building`、`floor`、`label`。同名区域不合并。
- 设备和时间序列增加 `applicableTotal`。
- 鼠类汇总增加 `recommendedRateReason`。无应检捕鼠点位或无有效监测时，`recommendedRate` 为 `null`。

`rate` 和 `recommendedRate` 仍是建议口径。没有有效数据时为 `null`，页面显示“暂无数据”，不显示 0%。
