# 阶段4.1 实际修改文件

## 业务代码

- `shared/service-report.mjs`：原客户权限、禁止转移客户、禁止覆盖正式稿、幂等摘要、版本链、快照指纹、omit-pending、内部候选。
- `shared/report-charts.mjs`：新增。统一图表模型、三道防线、飞虫同比、区域虫种、单设备、问题图和客观说明。
- `shared/pdf-report.mjs`：多序列图表、单点、饼图、柱线组合、页码、章节穿插、TTF 自检、空白指令页不入册。
- `shared/mail-service.mjs`：内部候选不可当正式报告发送；附件绑定业务版本和 PDF 摘要；测试传输器优先，避免无谓初始化 Nodemailer。
- `shared/account-permissions.mjs`：查看、创建、编辑、归档、修订分开。
- `shared/backend.mjs`：报告列表可按系列筛选；增加字体自检接口。
- `h5/PCO专业服务报告.html`：客户切换、筛选、章节、分栏说明、完整预览、版本和口径展示。不再发送 `acknowledge-suggested`。

## 测试与样例

- `shared/test/phase41-reports.test.mjs`：新增。原 `shared/test/phase4-reports.test.mjs` 的断言没有删除。
- `scripts/phase41-accept.mjs`：样例数据和截图。
- `scripts/pack-phase41.mjs`：阶段 4.1 源码包和运行包。
- `docs/report-upgrade/phase4.1/`：本目录说明、样例 PDF 和截图。

没有修改 `package.json` 依赖。没有新增数据库表。施工单、合同和平面图 PDF 仍走原来的页面渲染。
