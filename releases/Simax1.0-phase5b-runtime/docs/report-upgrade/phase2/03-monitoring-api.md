# 监测统计接口

`GET /api/monitoring-stats`

需要服务报告模块查看权限，并且客户 ID 必须在该员工授权范围内。管理员不受客户列表限制。合同、工单、设施若不属于该客户，返回 409，不返回对方数据。

## 参数

`customerId` 必填。可选：`contractIds`、`workorderIds`、`facilityIds`（逗号分隔）、`site`、`building`、`floor`、`area`、`defenseLine`、`facilityType`、`pest`、`from`、`to`、`grain`（day/month/quarter/year）、`mode`、`scope`（internal/formal）、`compare`（mom/yoy）。

日期按 Asia/Shanghai 的 `observedOn`。不用 `updatedAt` 归月。

## 范围

- `internal`：已正式提交的当前巡查，含未完工工单。
- `formal`：工单 `status=done` 的候选数据。跨月时同时返回 `observedMonth`、`serviceMonth`、`completedMonth`、`crossMonth`。跨月归属仍是 `pending`，不是正式客户报告标准。

## 返回

筛选条件、时间范围、有效工单数、应检点位、监测点位、有效记录、覆盖情况、`totals`、`series`、`devices`、`summary`、`bait`、`rodent`、`defense`、`areas`、`records`、`ruleStatus`。

无有效数据的图表值为 `null`。已检查且数量为 0 才是 0。

`records` 带工单、设施 ID、版本、历史防线、历史区域、日期来源和完工状态，供人工核对总数。
