# 离线草稿及历史日期测试报告

## 空值 T06

`captureValue` 固定结果：

- 已检查且苍蝇为 0：值为 0，`hasData` 为 true。
- 没有巡查记录：值为 null。
- 已检查但没有苍蝇字段：值为 null。
- 字段为 null：值为 null，`hasData` 为 false。
- 字段为空字符串：值为 null。
- 字段为负数：值为 null，不计入有效统计。
- 新增状态只有 null：不作为有效监测。

## 隔日提交 T07

保存实际巡查日期 2026-11-30，同时提交一个属于 2026-12-01 的时刻。服务保留 `observedOn=2026-11-30`，不保存这个不符的 `observedAt`。11 月统计为 4 只苍蝇，12 月为 null。

页面草稿在巡查日期不是当天时不写入具体时刻。恢复草稿时继续使用草稿中的日期，不用恢复当天覆盖。已保存记录要改日期，必须使用“更正巡查日期”并填写原因。

浏览器路径不再写死为某一台 Windows Chrome。验收脚本优先使用 `SIMAX_CHROME` 或 `PLAYWRIGHT_CHROMIUM_EXECUTABLE`，否则尝试本机 Chrome 通道，再退回 Playwright 自带浏览器。
