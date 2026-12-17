# 历史防线、区域、巡查日期及修订保护

自动化：`shared/test/phase1-monitoring.test.mjs`、`shared/test/inspection-context.test.mjs`。

| 场景 | 结果 |
| --- | --- |
| T04 两张工单 | 第一张工单历史防线 outer、苍蝇 30；改成 passage 后第二张工单为 passage、苍蝇 20。当前设施已是第二道，不污染第一张。 |
| T05 修订数量 | 30 改为 25 后，防线仍为第一道，`inspections` 仍一行，`revisions` 保留 30。第二张工单仍为 20。 |
| T06 跨月修订 | `observedOn=2026-11-28` 的记录在后续修改时日期不变，只更新 `updatedAt` 和数量。 |
| T07 离线日期 | 提交体带 `observedOn=2026-11-30`，保存后仍是 11 月 30 日，不是补传日。 |
| T08 旧数据 | 用 SQL 去掉 `context`/`observedOn`/`firstSavedAt` 后，历史接口回退任务快照，防线为「当时未记录」，库中的旧 JSON 没有被回写。 |
| 属性来源 | 新保存为 `inspection-time-facility`。无法按巡查日还原设施版本时，回退任务快照并标记 `mixed` 或 `task-snapshot`，不拿当前防线冒充历史。 |

真实历史接口样例见 `evidence/facility-history.json`。摘录：

- `observedOn`: `2026-11-28`
- `dateSource`: `observedOn`
- `historicalDefenseLine`: `outer`
- `historicalDefenseLineLabel`: `第一道防线（建筑外环境）`
- `counts.苍蝇`: `30`
- `version`: `1`

手机实机扫码查看历史：待人工验收。
