# Linux 部署要求

本机是 Windows。以下 Linux 项没有实际执行，不能写成已经通过。

运行包解压后，普通文件的记录模式是 `0644`。这个模式已在 Windows 上检查压缩目录，没有在 Linux 上解压试运行。

需要：

- Node.js。本机验证版本是 v26.13.1，没有在 Linux 上复测。
- 在程序目录执行 `npm install --omit=dev`。依赖是 `nodemailer` 和 `playwright-core`。不捆绑浏览器。
- 系统里的 Google Chrome 或 Chromium。找不到时设置 `SIMAX_CHROME`。
- 带 glyf 表的中文 `.ttf`。设置 `SIMAX_PDF_FONT`。`.ttc` 和 `.otf` 不能当默认字体。
- 建议可用内存不少于 2GB。本次没有证明 1GB 云主机足够，也没有升级云主机。

可选环境变量：

- `SIMAX_PDF_TIMEOUT_MS`：单次 PDF 超时，默认 90000 毫秒。超时后会关掉浏览器。
- `SIMAX_MAIL_MODE`：正式发信使用 `smtp`。`mock` 只用于测试，不会发给真实客户。

历史数据库、报告文件和账号不要放进运行包覆盖。升级时只替换程序文件，保留数据目录。
