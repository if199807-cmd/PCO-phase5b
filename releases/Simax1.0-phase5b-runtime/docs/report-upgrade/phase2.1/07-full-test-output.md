# 完整自动化测试原始输出

命令：

```
node --test --test-timeout=120000 shared/test/*.test.mjs
```

原始输出文件：`docs/report-upgrade/phase2.1/evidence/node-test-output.txt`。

结果摘要：

```
tests 40
pass 40
fail 0
```

原有 39 项业务测试全部保留。新增 1 项为阶段2.1 的 T01 至 T09。阶段1 备份测试在修改数据库前等待备份结束。阶段1B 测试在写入样例前自行创建 `round7-phase1b-final/samples` 和 `round7-phase1b-final/test-reports`。
