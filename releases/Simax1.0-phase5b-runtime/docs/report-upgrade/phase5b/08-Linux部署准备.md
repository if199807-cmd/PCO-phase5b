# Linux 部署准备

这些是部署前要准备的条件。本机是 Windows，下列项目都没有在 Linux 或云服务器上执行，不能写成已经通过。本轮没有登录或修改正式云服务器。

- Node.js：本机验证版本是 v26.13.1。Linux 上需要兼容的当前 Node.js，建议先用与本机相同的大版本试运行。
- 依赖：在程序目录执行 `npm install --omit=dev`。运行依赖是 `nodemailer` 和 `playwright-core`。不把 `node_modules` 打进运行包，也不捆绑浏览器。
- Chrome 或 Chromium：系统安装 Google Chrome 或 Chromium。找不到时设置 `SIMAX_CHROME` 为可执行文件路径。
- 中文 TTF：设置 `SIMAX_PDF_FONT` 指向带 glyf 表的 `.ttf`。`.ttc` 和 `.otf` 不能作为默认字体。
- PDF 资源：单次生成超时默认 90000 毫秒，可用 `SIMAX_PDF_TIMEOUT_MS` 调整。超时后会关闭浏览器。建议可用内存不少于 2GB。没有证明 1GB 足够。
- 宝塔与 PM2：用宝塔安装 Node 后，在站点目录执行 `npm install --omit=dev`，再用 PM2 启动 `start.mjs`。工作目录必须是程序目录。不要用宝塔的静态站点代替 Node 进程。
- 数据目录和附件：`SIMAX_DATA_DIR` 放在程序目录之外，并限制运行用户读写。数据库、附件和备份不要放进运行包覆盖。
- 备份与恢复：升级前先做一次已校验的备份。恢复只对备份副本演练，确认后再切正式目录。
- 更新与回滚：只替换程序文件。保留数据目录和上一版程序包。新版本启动失败时，停掉 PM2 进程，把程序目录换回上一版，再启动。不要在回滚时删除数据目录。

邮件正式发送使用 `SIMAX_MAIL_MODE=smtp`。部署验证前继续使用 mock，不要连接企业邮箱。
