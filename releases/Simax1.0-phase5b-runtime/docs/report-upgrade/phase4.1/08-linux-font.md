# Linux 字体及依赖部署测试

## 本机实际执行

见 `evidence/linux-check.txt`。

- Node v26.13.1。
- `wsl -e echo wsl-ok`：没有已安装的 Linux 发行版。
- `docker --version`：没有 Docker。

本轮没有安装发行版，没有改正式云服务器。Linux 上的中文 PDF 没有实际生成。T14 不能记为通过。

## 字体规则

报告 PDF 只接受带 glyf、loca、cmap、hmtx、head 的 TrueType（.ttf）。文件路径存在不等于可用。TTC（文件头 ttcf）和 OTF（文件头 OTTO）会拒绝，错误码 `PDF_FONT_FORMAT` 或 `PDF_FONT_MISSING`，状态 409，不写入正式归档。

自检接口：`GET /api/service-reports/font-check`。

Windows 本机用系统 SimHei.ttf 时，自检格式为 ttf，阶段 4.1 字体测试通过。强制把 `SIMAX_PDF_FONT` 指到一个假的 ttcf 文件时，生成 PDF 抛出 `PDF_FONT_FORMAT`。

## Windows 配置

1. 安装或指定一份可合法部署的中文 TTF，例如 Windows 自带的黑体 `C:\Windows\Fonts\simhei.ttf`。
2. 需要固定字体时设置环境变量 `SIMAX_PDF_FONT` 为该 ttf 的绝对路径。
3. 不要把 .ttc 或 .otf 配成默认字体。
4. 启动后访问字体自检接口，确认 `ok` 为 true 且格式为 ttf。

## Linux 配置（尚未在本机跑通）

1. 安装一份授权允许随服务部署的中文 TTF，例如 Noto Sans SC 的 Regular.ttf。不要使用 Noto 的 OTF，也不要使用文泉驿的 TTC。
2. `export SIMAX_PDF_FONT=/usr/share/fonts/自定义/NotoSansSC-Regular.ttf`
3. 调用字体自检。失败时先换 TTF，再生成报告。
4. 依赖安装：`npm ci`。当前锁定依赖只有 nodemailer。不要把 Playwright 写进生产依赖。
5. 测试注入 SMTP 传输器时，代码先使用注入的传输器，不会先加载 Nodemailer。

阶段 4 人工审核里，全新解压环境先遇到 `PDF_FONT_MISSING`，指定兼容 TTF 之后又因当时代码提前加载 Nodemailer 而走不完邮件测试。字体失败现在会明确报错并回滚；注入传输器不再先加载 Nodemailer。这两处是代码上的修复。审核用的 Node v22.16.0 全新解压目录，本轮没有再跑一遍。
