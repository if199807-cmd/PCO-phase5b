# 报告接口和权限

专业报告沿用现有 `report` 模块，不新增一套可分配模块。

- `GET /api/service-reports`：查看权限，按已授权客户过滤。
- `POST /api/service-reports/preview`：按期间重新计算，不落库。
- `POST /api/service-reports`：保存草稿，需要创建、编辑或提交权限，并带幂等键。
- `POST /api/service-reports/:id/refresh`：重算并保留人工说明。
- `POST /api/service-reports/:id/archive`：提交权限。必须带版本、幂等键，以及 `acknowledge-suggested` 或 `omit-pending`。
- `POST /api/service-reports/:id/revise`：从正式报告生成新草稿。

查看报告同时受客户授权限制。没有该客户权限时返回 403。

发送正式报告同时需要邮件提交权限、报告查看权限和该客户授权。草稿不能发送。邮件接口不能代替报告权限。修改客户档案邮箱还需要客户编辑权限和客户版本号。

`POST /api/mail-admin` 只有管理员可以调用，用于查看模式和做连接测试。它不返回 SMTP 密码。
