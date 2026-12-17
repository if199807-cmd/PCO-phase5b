# 页面验收和原有业务回归

浏览器脚本：`scripts/phase35-accept.mjs`。端口 31965，邮件模式 mock。视口截图，不是整页截图。

实际操作：

1. 客户档案打开后，主收件邮箱恢复为保存值。截图 `evidence/customer-email.png`。
2. 在新合同 C02 的工单 WO-C02 上，提醒显示旧合同问题，标题里的 HTML 按文字显示。截图 `evidence/cross-contract-reminder.png`。
3. 点击问题后，复查工单锁定为本次 WO-C02。提交后，首次发现工单仍是 WO-C01，本次复查合同是 C02。截图 `evidence/review-workorder-link.png`。
4. 已完成工单 WO-MAIL 打开发送确认窗口，显示发件人、收件人、抄送、主题、正文、附件和版本。确认后显示模拟发送完成。截图 `evidence/mail-confirm.png`、`evidence/mail-mock-success.png`。
5. 邮件发送记录可以查看失败原因。截图 `evidence/mail-history.png`、`evidence/mail-mock-failure.png`。

脚本结束输出 `phase35 ui ok`。

原有自动化测试全部保留。本机完整结果是 43 项通过、0 项失败，日志在 `evidence/node-test-output.txt`。覆盖客户、合同、勘察、工单、施工、平面图、二维码、巡查、虫害统计、问题整改、财务和备份相关现有用例。本机 Node 是 v26.13.1。没有把这次结果说成另一台机器上的 v22.16.0 复核。

手机实机没有在本阶段操作，页面在手机上的最终观感待人工验收。
