# 数据库和部署兼容

没有重建 SQLite，没有删除历史数据，没有修改永久二维码令牌。专业报告和邮件记录都写在原有 `entities` 表。PDF 写在原有 `files` 表和 `data/files` 目录。

升级仍使用现有 `app`、`data`、`backups`、`logs` 目录。本阶段没有覆盖正式服务器数据库。

Windows 验收机可以找到 `C:\Windows\Fonts\simhei.ttf`。Linux 或宝塔部署必须另行提供中文字体路径 `SIMAX_PDF_FONT`。这次没有做 Linux 部署，不能写成已经通过。

邮件未配置或处于 disabled 时，施工、巡查和归档仍可进行。报告归档不依赖邮件成功。

正式上线前仍要做阶段5保留的备份、恢复、手机扫码、真实邮箱、Linux 部署和原有数据兼容检查。

## 正式部署增量文件

相对阶段3.5运行包，阶段4需要替换或新增：

- `shared/mail-service.mjs`
- `shared/monitoring-stats.mjs`
- `shared/backend.mjs`
- `shared/account-permissions.mjs`
- `shared/service-report.mjs`
- `shared/pdf-report.mjs`
- `h5/PCO专业服务报告.html`
- `h5/PCO报告智能模块.html`
- `h5/PCO邮件发送记录.html`
- `h5/js/mail-dialog.js`
- `h5/js/shared-inspection.js`
- `h5/assets/xico-print-logo.png`（运行包里原本已有，PDF 会读取它）

不替换 `data` 目录，不上传 `node_modules`，不覆盖 `simax.sqlite`。Linux 需要额外准备中文字体，不把 Windows 的 simhei.ttf 打进运行包。
