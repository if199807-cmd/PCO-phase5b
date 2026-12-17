# 问题数据

没有新增 SQL 业务表，没有修改现有主键，没有重建数据库。问题存放在现有 `entities` 中。

## issues

主要字段：`id`、`no`、`customerId`、`contractId`、`workorderId`、`surveyId`、`facilityId`、`facilityCode`、`site`、`building`、`floor`、`area`、`defenseLine`、`category`、`title`、`description`、`risk`、`foundOn`、`foundBy`、`foundByName`、`photoIds`、`party`、`ownerName`、`measure`、`planDate`、`status`、`recurCount`、`lastReviewAt`、`createdAt`、`updatedAt`、`createdBy`、`version`。

编号由服务端按客户已有编号取最大序号加一，格式 `WT-0001`。发现人和创建人取登录会话，不采用前端传入的人员身份。

关联设施时，区域、编号和防线从当时的设施记录复制。之后修改设施编号、区域或防线，不会回写这条问题。

首次照片、发现日期、发现位置、来源工单和来源勘察不能通过普通复查或普通更正覆盖。更正接口只允许改标题、描述和整改建议，并要求更正原因。旧版本写入 `revisions`，类型为 `issue`。

状态使用中文：待整改、整改中、待复查、部分改善、已改善、已复发、已关闭。新建问题固定为待整改。

## issue-reviews

每次整改、复查、复发、未复查和正式关闭各写一条记录。字段包括：`id`、`issueId`、`customerId`、本次 `contractId`、`workorderId`、`surveyId`、`reviewedOn`、`reviewerId`、`reviewerName`、`fromStatus`、`toStatus`、`result`、`note`、`advice`、`photoIds`、`recur`、`createdAt`、`version`。

复查结果：未改善、整改中、部分改善、待复查、已改善、已复发、本次未复查、正式关闭。

## 幂等和兼容

创建使用请求键 `issue:`，复查使用 `issue-review:`。同一操作者、同一键、同一内容返回原结果。内容不同则拒绝。

施工单里的 `details.issues` 和勘察 `followups` 继续保留。新问题可以带 `origin`，但本阶段没有批量把旧记录转成独立问题。

已有复查记录的问题没有提供物理删除接口。停用设施或删除图纸不删除问题行。合同结束也不会自动关闭未整改问题。
