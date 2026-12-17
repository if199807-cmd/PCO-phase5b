# 数据链分析

## 1. 从图纸到设施

`PUT /api/drawings/{id}/publish`（`shared/drawing-lifecycle.mjs`）把点位写成设施。

- 点位 ID 不变则设施 ID 不变，`qrToken` 不变。
- 编号、类型、区域、厂区、建筑、楼层变化时更新设施，并把上一版写入 `revisions`，kind 为 `facility`。
- 从图纸拿掉、且已经有巡查、修订或其他引用的设施，改为 `status=retired`，保留 ID 和 Token。
- 没有任何引用的设施会从 `entities` 物理删除。

应检任务在 `POST /api/workorders/{id}/tasks/initialize` 时，把当时的设施 JSON 抄进 `tasks.snapshot`。之后没有更新这条 snapshot 的语句。所以一张工单里的设施属性停在初始化那一刻。下一张工单会抄当时的新属性。

## 2. 从扫码到巡查

手机或电脑打开 `h5/PCO共享巡查.html`。扫码走 `GET /api/qr/{qrToken}`，必须登录，并校验设施属于当前客户、当前工单应检清单。

正式保存写入 `inspections`。失败时进浏览器 IndexedDB `simax-shared-outbox`，成功前页面仍显示待巡检。草稿也在这个库，不进入统计。

巡查 JSON 现有内容：状态、监测 `counts`、动作、耗材、`materialProducts`、照片 ID、巡查人、`updatedAt`、版本。没有客户 ID 和合同 ID，这两项通过工单关联。没有把当时的区域、防线抄进巡查 JSON。

## 3. 从巡查到施工单

`PCO现场施工服务工作单.html` 读取该工单任务，把 `counts`、耗材和产品抄到设备行的 `sharedMaterials`、`sharedMaterialProducts`。归档时 `shared/backend.mjs` 要求施工快照和当前巡查版本、状态、数量、鼠饵产品一致，否则 409。

因此已归档施工单是巡查的一份抄本，不是第二套独立监测事实。统计如果既加施工抄本又加巡查当前行，会重复。

施工草稿在 `entities.kind='service-draft'`。未归档草稿不能当正式监测。

## 4. 从施工归档到现有报告

`GET /api/report-services?customer=&from=&to=&contract=` 只返回工单状态为完成、且存在 `service-record` 的设备抄本。`PCO报告智能模块.html` 的 `aggregate` 对这些抄本求和。

正式报告再存为 `entities.kind='reports'`，并绑定 PDF。更新时旧报告进 `revisions`。来源必须带施工记录 ID 和版本（`assertReportSources`）。

这条链能追溯到施工归档和工单，不能按设施画出跨工单曲线，也不能按保存当时的防线切片。

## 5. 删除图纸时历史还在不在

`GET /api/drawings/{id}/deletion-impact` 先算影响。`DELETE /api/drawings/{id}` 只允许管理员。

- 有巡查版本、已完工工单、修订、其他实体引用或旧施工编号匹配时，图纸改为 `archived`，设施改为 `retired`。巡查行不删。
- 完全没有这些痕迹时，设施和图纸实体删除。这种设施本来就没有巡查。
- 未巡查且工单未完工的应检任务会被移出。已有巡查的任务行保留，因此 `tasks.snapshot` 还在。

历史服务报告查停用设施：设施行还在，只是 `retired`。现有报告接口没有按设施停用状态过滤掉历史抄本。

## 6. 属性变更会不会改写历史

11 月工单的 `tasks.snapshot` 仍是 11 月初始化时的区域和编号。12 月改设施后再初始化的新工单用新属性。

缺口是：巡查 JSON 自己没抄这些属性。如果以后用「当前设施表」回看 11 月巡查，区域和防线会变成 12 月的值。阶段 1 要在每次成功保存巡查时写入当时快照，旧记录不回填、不改写。

## 7. 哪一份数据可以当统计来源

| 位置 | 能否当正式统计 |
| --- | --- |
| `inspections` 当前行 | 可以。一工单一设施一行，修改覆盖并留下修订 |
| `revisions` 里的旧巡查 | 不可以加入求和 |
| `tasks.snapshot` | 用来读该工单当时的设施属性，不提供捕获数 |
| 已归档 `service-record.details.devices` | 是抄本。只能和巡查对账，不能再加一遍 |
| `service-draft`、IndexedDB、localStorage | 不可以 |
| 已归档 PDF | 只作交付件，不从 PDF 回算 |

客户隔离：`requireRow` 和 `allowed` 要求管理员或 `users.customers` 包含该客户。设施历史、报告来源都走这道检查。
