# 阶段2.1 实际修改文件清单

程序文件：

- `shared/monitoring-stats.mjs`
- `shared/monitoring-rules.mjs`
- `shared/backend.mjs`
- `h5/PCO虫害监测分析.html`
- `h5/js/shared-inspection.js`
- `h5/PCO共享巡查.html`

测试和验收脚本：

- `shared/test/phase21-monitoring.test.mjs`（新增）
- `shared/test/phase1-monitoring.test.mjs`（备份改为 await）
- `shared/test/phase1b-final.test.mjs`（执行前创建输出目录）
- `scripts/phase21-accept.mjs`（新增）
- `scripts/phase2-accept.mjs`
- `scripts/phase1-accept.mjs`
- `scripts/pack-phase21.mjs`（新增）

说明和证据：

- `docs/report-upgrade/phase2.1/`

未修改 SQLite 主体结构、二维码生成、邮件发送和正式 PDF 排版。阶段1至阶段4全部完成前，不在这里给出云服务器替换清单。
