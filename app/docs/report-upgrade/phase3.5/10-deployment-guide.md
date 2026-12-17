# 部署说明

未配置邮件时，按原有方式启动即可。`SIMAX_MAIL_MODE` 缺省为 `disabled`，不加载 Nodemailer，也不影响客户、合同、施工和巡查。

## Windows

1. 解压正式运行包。
2. 复制 `env.example` 为服务器自己的环境配置，填写数据目录和管理员账号。邮件保持 `disabled`。
3. 使用现有 `start-shared-windows.bat` 或 `node start.mjs`。
4. 只有要启用 smtp 时，才在运行包目录执行：

```text
npm install --omit=dev
```

这会按 `package-lock.json` 安装 `nodemailer@6.10.1`。不要把授权码写进包内文件。

## Linux 和宝塔

本开发环境是 Windows，没有在 Linux 或宝塔上实际部署。下面的命令可以复现，不能写成已经通过 Linux 部署。

```text
unzip Simax1.0-phase3.5-runtime.zip -d /www/wwwroot/simax
cd /www/wwwroot/simax
export SIMAX_DATA_DIR=/www/wwwroot/simax-data
export SIMAX_MAIL_MODE=disabled
node start.mjs
```

启用企业邮箱时再执行 `npm install --omit=dev`，并在宝塔的 Node 项目环境变量中设置 SMTP 项。进程用户需要能读数据目录和 `files` 附件目录。不要关闭 TLS 校验。

## 云服务器增量文件

不要替换 `simax.sqlite`，不要覆盖已有附件。邮件未配置时可以先更新下列文件：

- `shared/backend.mjs`
- `shared/account-permissions.mjs`
- `shared/issue-ledger.mjs`
- `shared/issue-store.mjs`
- `shared/mail-service.mjs`
- `h5/js/module-catalog.js`
- `h5/js/issue-reminder.js`
- `h5/js/mail-dialog.js`
- `h5/PCO问题整改管理.html`
- `h5/PCO现场施工服务工作单.html`
- `h5/PCO客户信息.html`
- `h5/PCO公司营运管理.html`
- `h5/PCO邮件发送记录.html`
- `env.example`
- `package.json`
- `package-lock.json`

`start.mjs` 本阶段没有修改。smtp 尚未联调，云上应保持邮件停用，直到授权码和测试收件人由人工配置。
