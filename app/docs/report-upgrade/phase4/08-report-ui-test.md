# 报告页面测试

页面是 `h5/PCO专业服务报告.html`，从原服务报告页进入。四个区域分别是基本设置、图表、人工分析和归档。颜色沿用现有深蓝和青绿色，没有改动全站布局。

浏览器验收使用独立数据目录和 Playwright 驱动的本机 Chrome，视口 1440×1100，端口 31967。脚本是 `scripts/phase4-accept.mjs`。登录走工作台的共享账号表单。页面计算预览后，三道防线、区域、单设备和问题图都来自当次接口返回的快照。

已保存的截图：

- `evidence/report-settings.png`
- `evidence/defense-yoy.png`
- `evidence/area-species.png`
- `evidence/device-curve.png`
- `evidence/multi-device.png`
- `evidence/issue-chart.png`
- `evidence/analysis-edit.png`
- `evidence/report-preview.png`
- `evidence/report-archive.png`
- `evidence/mail-confirm.png`
- `evidence/mail-history.png`

草稿保存后，归档按钮可用。正式归档后可以打开发送窗口。窗口显示客户、报告编号、期间、附件名称、大小和版本。确认后的模拟发送出现在邮件历史，状态是「模拟发送完成」。

这次没有用真实手机操作。手机扫码和窄屏巡查仍待人工验收。
