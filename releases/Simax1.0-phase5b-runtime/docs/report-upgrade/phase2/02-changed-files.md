# 阶段2修改文件

## 新增

| 文件 | 作用 |
| --- | --- |
| `shared/monitoring-stats.mjs` | 统计组装、缺失数据、同比环比 |
| `h5/js/monitoring-chart.js` | 本地折线、柱状、饼图 |
| `h5/PCO虫害监测分析.html` | 监测分析页 |
| `shared/test/phase2-monitoring.test.mjs` | T01–T13 |
| `scripts/phase2-accept.mjs` | 浏览器验收与样例响应 |
| `scripts/pack-phase2.mjs` | 开发源码包与运行包 |

## 修改

| 文件 | 影响 |
| --- | --- |
| `shared/backend.mjs` | 统计接口；巡查日期锁定与更正原因 |
| `shared/inspection-context.mjs` | `observedAt` 与同日属性不确定 |
| `shared/monitoring-rules.mjs` | 巡查状态是否计入捕获 |
| `shared/drawing-lifecycle.mjs` | 批量防线返回图纸真实版本 |
| `shared/account-permissions.mjs` | 统计接口使用报告查看权 |
| `h5/PCO虫控设施平面图.html` | 只更新被修改图纸的版本 |
| `h5/PCO共享巡查.html` | 日期更正原因 |
| `h5/js/shared-inspection.js` | 已锁定日期不再无提示提交 |
| `h5/js/module-catalog.js` | 监测分析入口 |
| `h5/PCO报告智能模块.html` | 链到监测分析，算法未改 |

未改二维码生成、数据库表结构、设施 ID。

## 云服务器增量替换（仍建议等阶段4全部完成后再上）

```
shared/inspection-context.mjs
shared/monitoring-rules.mjs
shared/monitoring-stats.mjs
shared/drawing-lifecycle.mjs
shared/backend.mjs
shared/account-permissions.mjs
h5/js/defense-line.js
h5/js/inspection-dictionary.js
h5/js/shared-inspection.js
h5/js/monitoring-chart.js
h5/js/module-catalog.js
h5/PCO虫控设施平面图.html
h5/PCO共享巡查.html
h5/PCO虫害监测分析.html
h5/PCO报告智能模块.html
```

不要覆盖 `simax.sqlite` 和附件目录。测试脚本与 `shared/test` 只留在开发源码包。
