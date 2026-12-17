# 现有系统专项源码审计

审计范围是当前工作区源码。本阶段没有改业务功能。下面的表、接口和字段都来自现有实现。

## 1. 数据库

实际库文件由 `shared/database-provider.mjs` 建在数据目录的 `simax.sqlite`。核心表：

| 表 | 主键 | 用途 |
| --- | --- | --- |
| `entities` | `tenant, kind, id` | 客户、合同、工单、图纸、设施、施工归档、报告等 JSON 实体 |
| `tasks` | `tenant, workorder, facility` | 某工单应检设施，`snapshot` 是初始化时的设施 JSON |
| `inspections` | `tenant, workorder, facility` | 该工单该设施的当前巡查 JSON，`version` 为当前版本 |
| `revisions` | `tenant, kind, object, version` | 被替换前的旧 JSON |
| `files` | `id` | 照片、PDF。`round4-schema.mjs` 增加了 `binding` |
| `requests` | `tenant, actor, key` | 幂等 |
| `drawing_deletions` | `tenant, drawing` | 已删除图纸，禁止原 ID 再发布 |

没有独立的防线表、虫种表、问题表或监测事实表。

## 2. 上一轮整改的真实状态

| 项 | 结论 | 源码 | 能否复用 |
| --- | --- | --- | --- |
| 勘察现场签字 | 已完成。改进页两个签名板，不签字也能保存 | `h5/PCO勘察风控.html`，`h5/js/signature-pad.js` | 直接复用 |
| 签名进共享记录 | 已完成。PNG 走 `/api/files`，勘察 JSON 存 `signatures[{role,name,at,fileId}]`，文件绑定客户 | `h5/js/shared-record-adapter.js`，`shared/backend.mjs` 勘察写入 | 直接复用 |
| PDF 带签名 | 代码已把确认后的签名画进 `buildReportHTML`。无头浏览器没有完成 PDF 下载，纸面效果仍待人工看一次 | `h5/PCO勘察风控.html` 的 `surveySignHtml` | 复用，不重做 |
| 分类用药 | 已完成。十条药品有 `calcModel`。稀释型不预填倍数。台账认 `useQty` | `h5/js/dosage-models.js`，`h5/PCO现场施工服务工作单.html`，`shared/finance.mjs` | 直接复用 |
| 更换诱饵 20 g | 已完成。合同只有一种鼠饵时自动选中，默认 20 g，可改。产品写入 `materialProducts.bait` | `h5/js/shared-inspection.js`，`h5/js/inspection-dictionary.js`，`shared/backend.mjs` 的 `writeInspection` | 直接复用 |
| 待巡检红色、已完成排后 | 已完成。只看当前工单有没有 `task.result` | `h5/js/shared-inspection.js` 的 `sortTasks` 调用，`h5/stage5.css` | 直接复用 |
| 公网 IP 二维码 | 已完成。公网 IP 只能出测试标签，正式标签要域名。本轮不改 | `shared/label-origin.mjs`，`h5/js/facility-labels.js`，`h5/js/label-management.js`，`h5/PCO二维码标签管理.html` | 只做回归 |

没有发现需要把上一轮推倒重做的问题。无头 PDF 下载未完成，记为待人工验收，不阻断阶段 1。

## 3. 设施实体

图纸发布在 `shared/drawing-lifecycle.mjs` 的 `publish`。每个点位写成 `entities.kind='facilities'`。

实际写入的字段：

- `id`：已有设施沿用原 ID；新建为 `hash(图纸ID + 点位ID)`
- `customerId`、`drawingId`、`pointId`
- `code`、`name`（名称目前抄编号）
- `type`、`area`、`areaType`、`site`、`building`、`floor`
- `status`：`active`、`inactive`、`retired`
- `qrToken`：创建时生成，更新时强制保留旧值（`shared/backend.mjs` 设施分支）
- `retiredByDrawing`：因图纸删除或点位移除而停用时写入
- `updatedAt`、`entities.version`

没有这些字段：防线、独立创建时间、平面坐标、厂区/建筑/楼层的外键。坐标留在 `drawings.document.points`。`site`、`building`、`floor`、`area` 是字符串，不是主数据 ID。

`areaType` 只在施工页被翻译成生产区、辅助区、外围（`PCO现场施工服务工作单.html` 的 `sharedDeviceZone`）。这不是老板定义的三道防线，不能拿来代替防线。

## 4. 巡查

字典在 `h5/js/inspection-dictionary.js`。

| 设施类型匹配 | 监测字段 | 耗材 |
| --- | --- | --- |
| 鼠饵站、饵站、诱饵站、SE | 盗食情况：无盗食、少量盗食、大量盗食、无法判断 | 鼠饵，克 |
| 粘鼠、捕鼠、鼠笼、鼠夹、SB、SL、SJ、SC | 老鼠（整数） | 粘鼠板，张 |
| 灭蝇灯、吸蚊灯、电击灯、MY、XW、DJ | 苍蝇、蚊子、绿化飞虫、仓储害虫、卫生性飞虫、其他 | 粘纸、灯管 |
| 粘蟑、蟑螂、ZJ | 蟑螂 | 粘蟑纸 |
| 捕蝇、BY | 蝇 | 粘蝇条 |
| 监测、信息素、PJ、FJ | 数量 | 无 |

虫种里没有单独的果蝇、蛾蠓。现有「其他」「仓储害虫」「卫生性飞虫」不能拆开。

保存接口：`PUT /api/workorders/{工单ID}/inspections/{设施ID}`。当前行只有一条。修改时旧 JSON 进 `revisions`，幂等键相同则不新增。同一设施换工单是另一条主键。

`GET /api/facilities/{id}/history` 能按设施查出各工单的当前巡查，并校验工单客户与设施客户一致。返回体没有带回当时的区域和防线。

## 5. 现有服务报告

页面是 `h5/PCO报告智能模块.html`。云上共享模式调用 `GET /api/report-services`，数据来自已归档 `service-record` 里的设备抄本，不是直接汇总 `inspections` 当前行。

已有能力：按客户、一份合同、月/季/年汇总捕获数，简单同比环比句子，PDF 预览和 `reports` 实体归档。

当前缺口：

- 不能按单个设施出历史曲线，也不能多设施对比或按虫种分别汇总。
- `byZone[区域]=1`，区域统计是「出现过」，不是捕获总数。
- 盗食只要文字里不含「无」就计 1。`无法判断` 含「无」，会被当成无盗食。少量和大量没有分开。
- 老鼠、苍蝇、蚊子的数量加进同一个「捕获总数」。
- 药品合计仍走旧的面积配比，不是施工单已确认的 `useQty`。
- 无共享后端时仍读 `localStorage` 的 `pco_service_order_v1`。云上走共享接口，但两套来源不能再混加。

## 6. 问题记录的现状

现场施工有「待改善项目」，字段是 `loc、prob、fix、adv、resp`，存在该张施工单的 `details.issues`。完工后不会自动带到下一张工单。

勘察有往期整改 `followups`，状态是闭环、部分改善、未改善、恶化。它挂在勘察记录上，报告页读取的字段名和实际保存的 `title、req、status` 不一致，闭环数字不可靠。

这两处都不是独立问题主记录。阶段 3 新建问题模块，不把它们伪装成已经闭环。
