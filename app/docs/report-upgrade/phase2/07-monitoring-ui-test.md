# 监测页面测试 T11

脚本：`node scripts/phase2-accept.mjs`

临时服务写入真实巡查后打开 `PCO虫害监测分析.html`。概览数字与 `GET /api/monitoring-stats` 的飞虫合计一致。单设备曲线、多设备、鼠类、防线、飞虫柱图和明细表都来自同一次接口。

明细含工单号、设施编号、设施 ID、版本、历史防线、区域和数量。MY-A 的 10、18、25 可以在表中核对。

截图与响应样例在 `docs/report-upgrade/phase2/evidence/`。

页面未使用写死的演示曲线。
