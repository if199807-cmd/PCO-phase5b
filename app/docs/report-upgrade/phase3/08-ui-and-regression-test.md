# 界面和回归

问题整改页面在现场施工、设施平面图和服务报告之间。页内用总览、全部问题、整改统计分析三个页签，加上状态筛选覆盖待整改及待复查、已改善和复发。详情在同一页打开。

浏览器验收脚本是 `scripts/phase3-accept.mjs`。本次使用本机 Chrome 通道，端口 31964，视口截图，不是整页长图。

证据：

- `evidence/issue-list.png`：列表含编号、标题、客户、日期、风险、责任、状态和复发次数。
- `evidence/issue-detail.png`：首次描述、整改建议和复查表单。
- `evidence/construction-reminder.png`：接取 `WO-P3-2` 后的自动提醒。左侧导航中的“问题整改管理”和“服务报告”都是正常菜单文字。
- `evidence/improvement-rate.png`：2026-12-01 至 2026-12-31，追踪 2、确认改善 1、期末未改善 1、改善率 50%。
- `evidence/mobile-register.png`：390×844 登记表单。
- `evidence/mobile-review.png`：同一视口下的复查表单。
- `evidence/issue-stats-sample.json`：同一次验收的统计响应。

真实手机没有接入本次执行，手机拍照、上传和触控操作待人工验收。桌面和移动视口是在浏览器里完成的。

回归执行命令：

`node --test --test-timeout=120000 shared/test/*.test.mjs`

Node.js v26.13.1，41 项通过，0 项失败。日志是 `evidence/node-test-output.txt`。原有客户、员工权限、勘察、合同工单、平面图、二维码、巡查、监测统计、鼠饵、施工归档、财务和备份相关测试都还在，没有为了通过而删掉断言。

日志里的“备份任务失败”是原有调度测试故意制造的失败记录，对应测试本身通过。
