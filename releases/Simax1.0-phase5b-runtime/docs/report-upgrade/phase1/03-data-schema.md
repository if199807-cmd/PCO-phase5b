# 新增 JSON 字段与兼容规则

没有新增 SQL 表或列。主键不变。

## 设施 `entities.kind=facilities`

```json
{
  "defenseLine": "outer"
}
```

取值：`outer` 第一道防线（建筑外环境）；`passage` 第二道（人流物流通道）；`buffer` 第三道（内部缓冲区）；`unset` 未划分。

旧行没有该字段：界面显示未划分，不在启动时写入。

## 巡查 `inspections.data`

```json
{
  "observedOn": "2026-11-28",
  "firstSavedAt": "2026-12-16T05:12:03.000Z",
  "updatedAt": "2026-12-16T06:01:00.000Z",
  "context": {
    "facilityId": "...",
    "customerId": "...",
    "drawingId": "...",
    "pointId": "p1",
    "code": "MY-001",
    "type": "灭蝇灯",
    "site": null,
    "building": null,
    "floor": null,
    "area": "仓储成品",
    "areaType": null,
    "defenseLine": "outer",
    "source": "inspection-time-facility",
    "defenseLineRecorded": true
  }
}
```

`observedOn` 是 `YYYY-MM-DD`，按 Asia/Shanghai 业务日期。`firstSavedAt` / `updatedAt` 仍是 UTC 时间戳。

`context.source`：`inspection-time-facility`、`facility-revision`、`task-snapshot`、`mixed`、`unknown`。

## 工单 `entities.kind=workorders`

首次施工归档（没有旧 `service-record`）时追加，不批量改写历史完工工单：

```json
{
  "status": "done",
  "completedAt": "2026-12-16T05:12:03.000Z",
  "completedOn": "2026-12-16",
  "serviceDate": "2026-12-01"
}
```

`completedOn` 是 Asia/Shanghai 的 YYYY-MM-DD，供正式月报判断「该月已完工」。`serviceDate` 来自施工快照 `details.meta.date`，可空。修订施工记录不覆盖这两项。旧完工工单若缺失，统计回退 `service-record.completedAt` 并标记日期不确定。

## 图纸点位

`document.points[].defenseLine` 与发布清单 `points[].defenseLine` 一致。保存图纸时若点位没有该键，服务端保留设施上的原值。

## 历史接口新增字段（旧字段保留）

`facilityId`、`workorderId`、`customerId`、`contractId`、`observedOn`、`dateSource`、`dateUncertain`、`historicalArea`、`historicalDefenseLine`、`historicalDefenseLineLabel`、`contextSource`。

`dateSource`：`observedOn`、`firstSavedAt`、`workorderDate`、`updatedAt`、`missing`。后三项在无法确认现场日期时出现，`dateUncertain` 为 true。

## 兼容

- 旧设施、旧图纸、旧工单、旧巡查可直接打开。
- 旧巡查没有 `context` 时读 `tasks.snapshot`，防线缺失显示「当时未记录」。
- 重复部署不会改旧行。
- 新程序保存设施时，若请求省略 `defenseLine`，会保留库里已有值。
- 新程序普通修改巡查时保留原 `context` / `observedOn` / `firstSavedAt`。
- 旧程序若重新保存巡查，会按旧逻辑重写 JSON，丢掉上述新字段。因此「只换回旧程序」不是无损回滚，见 `06-database-compatibility.md`。
