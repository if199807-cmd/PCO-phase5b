# 完整自动化测试原始输出

原始输出文件：`evidence/node-test-output.txt`。

执行命令：

```
node --test --test-timeout=120000 shared/test/*.test.mjs
```

本机 Node v26.13.1。这不是阶段 4 人工审核使用的 Node v22.16.0。

结果摘要：

```
tests 46
pass 46
fail 0
duration_ms 8438.5939
```

46 项里包含原有测试，以及阶段 4.1 新增的两项（业务报告、字体格式拒绝）。原有断言没有为了通过而删除。输出里名称含 “phase 5: finance materials” 的是更早的财务资料测试，不是本阶段新开的阶段 5。
