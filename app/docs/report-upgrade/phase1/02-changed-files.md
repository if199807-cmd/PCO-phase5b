# 阶段1实际修改文件

## 新增

| 文件 | 目的 |
| --- | --- |
| `shared/inspection-context.mjs` | 防线常量、上海业务日期、属性快照、历史展示 |
| `shared/monitoring-rules.mjs` | 统计口径纯函数（无 HTTP） |
| `h5/js/defense-line.js` | 平面图和巡查页共用的防线文案 |
| `shared/test/inspection-context.test.mjs` | 快照与日期口径单测 |
| `shared/test/phase1-monitoring.test.mjs` | T01–T13 接口验收 |
| `shared/test/monitoring-rules.test.mjs` | 固定验收 A–E 纯函数 |
| `shared/test/phase1-stats-capability.test.mjs` | 真实工单/巡查支撑 A/B/C/E |
| `scripts/phase1-accept.mjs` | 浏览器截图和历史接口样例 |
| `scripts/pack-phase1.mjs` | 阶段1压缩包 |

## 修改

| 文件 | 影响 |
| --- | --- |
| `shared/drawing-lifecycle.mjs` | 发布时同步/保留防线；批量设置防线 |
| `shared/backend.mjs` | 设施保存保留防线和 Token；巡查写入快照和日期；完善历史接口；工单归档写入 `completedOn` |
| `shared/account-permissions.mjs` | `facility-defense-line` 使用设施编辑/提交权限 |
| `h5/PCO虫控设施平面图.html` | 防线选择、列表、筛选、批量 |
| `h5/PCO共享巡查.html` | 防线筛选、实际巡查日期 |
| `h5/js/shared-inspection.js` | 展示防线、日期、盗食说明，草稿保留日期 |
| `h5/js/inspection-dictionary.js` | 盗食显示文字，枚举值不变 |
| `docs/report-upgrade/phase0/08-implementation-plan.md` | 增加阶段 3.5 邮件计划 |

未修改：二维码、勘察签字、用药、财务、报告智能模块算法。

## 云服务器增量替换（不替换数据库）

```
shared/inspection-context.mjs
shared/monitoring-rules.mjs
shared/drawing-lifecycle.mjs
shared/backend.mjs
shared/account-permissions.mjs
h5/js/defense-line.js
h5/js/inspection-dictionary.js
h5/js/shared-inspection.js
h5/PCO虫控设施平面图.html
h5/PCO共享巡查.html
```

替换程序前先做系统备份。不要覆盖 `simax.sqlite` 和附件目录。
