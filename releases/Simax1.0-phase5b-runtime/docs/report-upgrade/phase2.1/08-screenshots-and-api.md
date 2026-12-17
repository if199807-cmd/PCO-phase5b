# 实际网页截图及 API 响应示例

证据目录：`docs/report-upgrade/phase2.1/evidence/`。

- `overview.png`：筛选、未勾选即全部设备的说明，以及灭蝇灯飞虫合计。
- `device-total.png`：MY-55 单设备，适用虫种合计 55。
- `compare-page.png`：已选 9 台，本图 1–8，其余 1，汇总为 9。
- `rodent-trends.png`：三道防线的建议盗食率和建议捕获率。
- `detail-page.png`：明细总数 18，当前第 1 页，含日期来源、合同和厂区建筑。
- `monitoring-stats-sample.json`：同一客户 2026-10-01 至 2026-12-31 的接口摘录，含 `defenseTrends`、`recordsTotal` 和建议口径字段。

浏览器脚本：`node scripts/phase21-accept.mjs`。本次结果为 `phase21 ui ok`。

明细追溯 T08：MY-55 在仓储区域的 2026-12 苍蝇序列为 20，明细总数 1，明细中的苍蝇也是 20，日期来源为 `observedOn`，合同 ID 与当前合同一致。

正式候选 T09：未完工工单的 20 只不进入正式范围。完工工单 30 只进入正式范围，内部监测为 50 只。`ruleStatus.crossMonthFormal` 仍为 `pending`。11 月巡查、12 月完工的记录带有 `crossMonth=true`，没有改写成已确认的跨月规则。
