# 阶段3修改文件

新增：

- `shared/issue-ledger.mjs`：状态规则、截止状态回放、改善率组装。
- `shared/issue-store.mjs`：登记、复查、提醒、统计和事务。
- `shared/test/phase3-issues.test.mjs`：T01 至 T15。
- `h5/PCO问题整改管理.html`：总览、列表、详情、复查和统计。
- `h5/js/issue-reminder.js`：施工页提醒。
- `scripts/phase3-accept.mjs`：浏览器验收。浏览器路径读取 `SIMAX_CHROME` 或 `PLAYWRIGHT_CHROMIUM_EXECUTABLE`，否则使用本机 Chrome 通道。
- `scripts/pack-phase3.mjs`：源码包和运行包。
- `docs/report-upgrade/phase3/`：本阶段文档和证据。
- `docs/report-upgrade/phase4/00-prerequisites.md`：阶段4前置清单。

修改：

- `shared/backend.mjs`：问题接口。`issues` 不进入通用实体写入名单。附件读取把问题照片映射到 `issue` 模块。
- `shared/account-permissions.mjs`：问题接口权限。该判断放在通用放行之前。
- `h5/js/module-catalog.js`：可分配模块 `issue`。员工默认模块没有自动加上问题整改。
- `h5/js/shared-inspection.js`：巡查对话框增加设施问题入口，不改扫码和日期提交。
- `h5/PCO现场施工服务工作单.html`：接取工单后打开提醒。
- `h5/PCO勘察风控.html`：保留原追踪清单，并增加独立问题入口。
- `h5/PCO共享巡查.html`：巡查对话框中的登记链接。
- 下列页面只在左侧导航中增加“问题整改管理”：工作台、客户档案、报价测算、技术方案、合同签订、工单计划、虫控设施平面图、服务报告、开票应收、公司营运管理、客户看板、全链路验证报告。

没有修改 `shared/monitoring-stats.mjs` 和 `shared/monitoring-rules.mjs`。统计函数是直接调用，不是复制一套公式。

## 后续云服务器增量更新

本地测试通过并经人工确认后，再替换下列文件。不要替换云服务器上的 `simax.sqlite`，不要删除或覆盖已有附件目录。

需要新增或替换的程序文件：

- `shared/backend.mjs`
- `shared/account-permissions.mjs`
- `shared/issue-ledger.mjs`
- `shared/issue-store.mjs`
- `h5/js/module-catalog.js`
- `h5/js/issue-reminder.js`
- `h5/js/shared-inspection.js`
- `h5/PCO问题整改管理.html`
- `h5/PCO现场施工服务工作单.html`
- `h5/PCO勘察风控.html`
- `h5/PCO共享巡查.html`
- `h5/PCO工作台.html`
- `h5/PCO客户信息.html`
- `h5/PCO现场报价器.html`
- `h5/PCO方案智能模块.html`
- `h5/PCO合同智能模块.html`
- `h5/PCO工单计划.html`
- `h5/PCO虫控设施平面图.html`
- `h5/PCO报告智能模块.html`
- `h5/PCO开票与应收.html`
- `h5/PCO公司营运管理.html`
- `h5/PCO客户看板.html`
- `h5/PCO全链路贯通验证报告.html`

阶段1至阶段4全部完成之前，这仍是阶段3增量清单，不是最终汇总清单。本阶段没有上传云服务器。
