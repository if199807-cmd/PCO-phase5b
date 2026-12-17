# 邮件接口、权限和附件校验

模块键是 `mail`。员工默认模块不包含它。施工查看权限和问题整改权限都不能发送邮件。管理员沿用现有账号体系授权 `view` 和 `submit`。员工不能改 SMTP 凭证，状态接口也不返回凭证。

## 接口

| 方法 | 路径 | 权限 |
| --- | --- | --- |
| GET | `/api/mail-status` | 管理员，或具备邮件查看 |
| GET | `/api/mail-preview?workorderId=&version=` | 邮件查看，并且能访问该客户 |
| POST | `/api/mail-dispatches` | 邮件提交 |
| GET | `/api/mail-dispatches` | 邮件查看，只返回授权客户 |
| GET | `/api/mail-dispatches/:id` | 邮件查看，并校验客户 |
| POST | `/api/mail-dispatches/:id/retry` | 邮件提交。仅明确失败 |
| POST | `/api/mail-dispatches/:id/resend` | 邮件提交。必须 `confirmResend:true` |
| POST | `/api/mail-dispatches/:id/verify` | 邮件提交。只登记未知结果的核实说明 |

通用实体接口不能写入 `mail-dispatches`。发送必须走上述状态机。

## 发送请求

必须 `confirm:true`，并带 8 到 100 位的幂等键。服务端根据工单和版本解析客户、合同、施工记录、PDF、摘要和文件字节。请求里的文件路径、远程地址和文件内容会被忽略。

同一幂等键如果收件人、主题、正文或附件版本不同，返回 409，不会再发一次。

## 限制

- 收件人加抄送最多 10 个。
- 附件不超过 8 MB。
- 同一用户每小时最多新建 30 封发送任务。
- 修改本次收件人不会改客户档案，除非请求明确 `saveToCustomer:true`。

## 客户隔离

员工只能发送自己被授权客户的正式 PDF。用其他客户的工单编号调用发送接口会在读取工单时被拒绝。未授权的发送记录也不能通过编号读出。
