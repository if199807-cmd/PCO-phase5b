# PDF 排版测试

PDF 为 A4 竖版。封面使用 `h5/assets/xico-print-logo.png` 的原始像素，按宽度 120 点显示，没有把小图放大成 Logo。中文来自本机黑体子集。Linux 上如果找不到字体，会抛出 `PDF_FONT_MISSING`，需要设置 `SIMAX_PDF_FONT`。这次没有在 Linux 上生成 PDF。

样例文件：

- `samples/月报-2026-11.pdf`
- `samples/季报-2026-Q4.pdf`
- `samples/年报-2026.pdf`
- `samples/多设备报告-2026-11.pdf`

Chrome 打开月报后可见 6 页。第一页有 Logo、客户、期间、报告编号、应检 12、检查记录 12、正式合计 56，以及待确认口径说明。后续页面有折线。季报和年报同样重新计算期间合计，不是把月度百分比相加。多设备报告包含 9 个选中设备，正式合计 54。

渲染截图：

- `evidence/pdf-monthly.png`
- `evidence/pdf-quarterly.png`
- `evidence/pdf-annual.png`
- `evidence/pdf-multi.png`

长句会按约 500 点宽度换行。页码由 PDF 阅读器显示。图表是路径指令，不是网页截图。
