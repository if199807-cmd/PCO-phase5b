# 阶段4变更文件

## 服务端

- `shared/mail-service.mjs`：按传输器返回的已接收和拒绝地址记账；重算 PDF 字节摘要；客户档案改邮箱需要编辑权限和版本；记录运行模式；未知结果不自动重试；发送历史分页，并可按请求标识找回。
- `shared/monitoring-stats.mjs`：总体与防线使用同一跨月候选口径；补覆盖范围、虫种映射；去年同期窗口不再被本年查询日期截断。
- `shared/service-report.mjs`：月报、季报、年报和自定义报告的计算、草稿、刷新、归档与新版本。
- `shared/pdf-report.mjs`：矢量 PDF、中文子集、Logo 和折线。
- `shared/backend.mjs`：报告接口、管理员邮箱检查、邮件预览的报告编号。
- `shared/account-permissions.mjs`：`service-reports` 使用现有报告权限，`mail-admin` 仅管理员。

## 页面

- `h5/PCO专业服务报告.html`：四步报告页面。
- `h5/PCO报告智能模块.html`：增加进入专业报告的链接。
- `h5/js/mail-dialog.js`：同一次确认持有稳定幂等键；模拟失败按真实状态显示。
- `h5/PCO邮件发送记录.html`：重试和再次发送使用同一次操作的幂等键，并显示运行模式和测试重定向。
- `h5/js/shared-inspection.js`：恢复草稿时保留可靠的巡查时间。

## 测试与打包

- `shared/test/phase4-reports.test.mjs`
- `scripts/phase4-accept.mjs`
- `scripts/pack-phase4.mjs`
