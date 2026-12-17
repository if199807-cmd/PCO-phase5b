# 统计规则落地

对照 `docs/report-upgrade/phase0/11-statistics-confirmation.md`。

| 规则 | 状态 | 实现 |
| --- | --- | --- |
| 10+18+25=53，修订后只计当前版本 | 老板已确认 | 只加 `inspections` 当前行 |
| 多设备按虫种相加，不用平均 | 老板已确认 | `totals` |
| 盗食按 facilityId 去重 | 老板已确认 | `bait.stolenCount` |
| 盗食率 = 发生盗食 ÷ 有效判断点位 | 建议口径 | `bait.rate`，`ruleStatus.formula=suggested` |
| 当月最高盗食档 | 建议口径 | 大量 > 少量 > 无；无法判断不是无盗食 |
| 分母 SB+SL+SC，不含鼠饵站 | 老板已确认 | 视窗捕鼠器计入捕鼠器 |
| 阳性点位捕获率 | 建议口径 | `rodent.recommendedRate` |
| 捕鼠夹 | 数据缺口 | 不进分母，`snapTrapCaptured` 单独列出 |
| 正式月报只含已完工工单 | 老板已确认 | `scope=formal` |
| 跨月 observedOn / completedOn | 尚需确认 | 返回三个月份，不隐藏差异 |
| 飞虫合计 | 推导实现 | 灭蝇灯类字段相加，不含「其他」；「蝇」单独 |
| 百分比环比基期为 0 | 推导实现 | 相对变化显示不适用，不产生 Infinity |
| 历史分母 | 推导实现 | 用统计期内工单任务快照，停用设施的历史记录仍在 |

分防线使用巡查 `context`。同一设施跨防线时，接口写明分组点位不可直接相加，捕获记录只计一次。
