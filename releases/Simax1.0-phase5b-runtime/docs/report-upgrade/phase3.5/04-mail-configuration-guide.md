# 企业邮箱配置

真实 SMTP 账号和授权码尚未提供。本阶段用 mock 完成开发和验收。下面只说明配置方式，不包含真实凭证。真实客户邮件发送待人工联调，当前没有发送成功的真实客户邮件。

## 环境变量

写在服务器进程环境中，不写进前端、数据库、Git 或报告。`env.example` 只有占位。

| 变量 | 说明 |
| --- | --- |
| SIMAX_MAIL_MODE | `disabled`、`mock` 或 `smtp`。默认 `disabled`。 |
| SIMAX_SMTP_HOST | SMTP 主机。 |
| SIMAX_SMTP_PORT | 465 或 587。端口 25 视为未配置。 |
| SIMAX_SMTP_SECURE | `1` 表示 465 隐式 TLS。`0` 表示 587 STARTTLS。 |
| SIMAX_SMTP_USER | 登录账号，建议 `sxico@xicopco.cn`。 |
| SIMAX_SMTP_PASSWORD | 授权码。只由服务端读取。 |
| SIMAX_MAIL_FROM | 默认 `sxico@xicopco.cn`。 |
| SIMAX_MAIL_FROM_NAME | 默认 `希科智控`。 |
| SIMAX_MAIL_TEST_RECIPIENT | 若填写，smtp 模式的全部收件人和抄送都会改投到这个测试地址。 |

TLS 证书校验保持开启，不能通过关闭校验来绕过连接错误。

## 管理员能看到的状态

`GET /api/mail-status` 返回模式、是否启用、是否已配置、发件地址、是否设置了测试收件人，以及“是否已配置密码”。不返回密码、授权码和 SMTP 主机中的秘密。

## 启用前检查

1. 先保持 `disabled`，确认原有业务可用。
2. 用 `mock` 对测试工单走一遍确认窗口和发送记录。
3. 拿到企业邮箱授权码后，在服务器环境设置 `smtp`，并用 `SIMAX_MAIL_TEST_RECIPIENT` 先发给内部测试邮箱。
4. 确认主题、附件版本和收件人后，再去掉测试收件人，由员工在页面上逐封确认发送。

不要在未确认的情况下自动发送或定时群发。
