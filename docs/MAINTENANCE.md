# 运行与维护说明

这份文档面向站点维护者。访客展示内容请看项目根目录的 `README.md`。

## 本地运行

需要 Node.js 18 或更高版本，不需要安装第三方依赖。

```bash
npm start
```

打开：

- 作品集主页：`http://127.0.0.1:4176`
- 本地作品管理：`http://127.0.0.1:4176/studio.html`

默认只监听本机 `127.0.0.1`。按 `Ctrl + C` 会停止服务。

## 支持的文件

| 格式 | 站内预览 | 源文件 |
| --- | --- | --- |
| `.docx` | 显示上传的封面或导出预览图 | 下载 Word 原稿 |
| `.pdf` | 在作品详情弹窗中直接嵌入阅读 | 下载 PDF |
| `.psd` | 显示上传的导出图或封面图 | 下载 PSD 工程文件 |
| `.indd` | 显示上传的导出图或封面图 | 下载 INDD 工程文件 |
| `.png` / `.jpg` / `.jpeg` | 直接作为封面与图片预览 | 下载原图 |
| `.mp4` / `.mov` / `.webm` / `.m4v` | 在作品详情中直接播放，封面图可作为视频封面 | 下载视频源文件 |

浏览器不能原样渲染 PSD、INDD 与 DOCX，因此采用“导出图用于预览、原文件用于下载”的方式。PDF 和图片会直接站内展示。

## 使用本地作品管理

1. 运行 `npm start`。
2. 打开 `http://127.0.0.1:4176/studio.html`。
3. 选择源文件并填写作品信息。
4. PSD、INDD、DOCX 可以额外上传导出图或 PDF 预览。
5. 点击“保存并发布作品”。

“站点资料”中可以修改站点名称、署名、简介、关于我、联系邮箱与“网页首图封面”。网页首图会保存为 `site.heroWorkId`，新增作品和调整顺序不会替换已选封面；删除首图作品时会回退到另一件带封面的作品。

删除作品时，已上传文件会移入 `data/uploads/_archive/`，方便之后恢复。

## 项目结构

```text
tianyaqi.github.io/
├── index.html              # 作品集主页
├── studio.html             # 本地作品管理页
├── styles.css              # 主页样式
├── studio.css              # 管理页样式
├── app.js                  # 筛选、搜索与作品预览
├── studio.js               # 上传与资料管理
├── server.js               # 本地 Node 服务
├── start.js                # npm start 入口
├── assets/
│   ├── covers/             # 示例作品封面
│   └── readme/             # README 横幅与配色卡
├── data/
│   ├── works.json          # 作品与站点资料
│   └── uploads/            # 本地管理页上传的文件
└── docs/
    └── MAINTENANCE.md      # 本说明
```

## 环境变量

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `PORT` | `4176` | 服务端口 |
| `HOST` | `127.0.0.1` | 监听地址 |
| `PORTFOLIO_STORAGE_DIR` | `./data` | 单独指定数据与上传文件目录 |
| `PORTFOLIO_ADMIN_TOKEN` | 空 | 设置管理口令，保护上传、删除和资料修改 |
| `PORTFOLIO_MAX_UPLOAD_MB` | `200` | 单文件大小上限 |

启用管理口令示例：

```bash
HOST=0.0.0.0 PORT=4176 PORTFOLIO_ADMIN_TOKEN='请替换为随机口令' npm start
```

## GitHub Pages 部署

GitHub Pages 只托管静态文件，不运行 `server.js`。主页会读取静态的 `data/works.json`，管理页则会进入只读模式。

当前仓库的默认公开地址为：

```text
https://tianyaqi-doedi.github.io/TianYaqi-Doedi/
```

如果以后把仓库改名为 `tianyaqi-doedi.github.io`，地址会变为：

```text
https://tianyaqi-doedi.github.io/
```

### 为什么本地管理上传的作品不能直接用于 GitHub Pages

本地管理页将上传文件记录为 `/uploads/...`，该路径由 `server.js` 提供。GitHub Pages 不运行 `server.js`，因此发布真实作品时需要使用相对路径。

推荐做法：

1. 将封面图、预览图和源文件放入 `assets/works/`。
2. 在 `data/works.json` 中写入相对地址。
3. 将 `demo` 设为 `false`。

示例：

```json
{
  "title": "作品名称",
  "format": "pdf",
  "cover": "assets/works/cover.jpg",
  "previewUrl": "assets/works/preview.pdf",
  "sourceUrl": "assets/works/source.pdf",
  "demo": false
}
```

不要使用 `assets/works/...` 开头的绝对路径，例如 `/assets/works/...`，否则部署到项目子目录时可能找不到文件。

### 超过 100 MiB 的源文件

GitHub 会拒绝普通 Git 仓库中超过 100 MiB 的单个文件，因此大型 PSD、视频等源文件应上传到本仓库的 **Releases**，再把附件的公开下载地址写入作品数据：

```json
{
  "sourceUrl": "https://github.com/TianYaqi-Doedi/TianYaqi-Doedi/releases/download/标签/文件名.psd",
  "filename": "中文文件名.psd"
}
```

网页会直接使用该 `https://` 地址作为源文件下载链接；封面图和预览图仍应压缩后放入 `assets/works/`，这样不会把数百 MB 的工程文件带入 Git 历史或 Pages 部署产物。

## 更新与发布

修改内容后：

```bash
git add .
git commit -m "更新作品集内容"
git push
```

当前仓库使用 `.github/workflows/pages.yml` 在推送到 `main` 后自动部署 GitHub Pages。工作流会复制页面代码、`assets/` 与 `data/works.json`，因此发布作品时要确保封面、预览和可公开下载的小文件都位于 `assets/` 中。

## 公开发布前检查

- 在管理页把署名从“你的名字”改为真实署名。
- 把 `hello@example.com` 改为真实联系邮箱或删除占位联系链接。
- 删除或替换带有“示例作品”标记的演示内容。
- 不要提交私密手稿、未公开项目、口令或任何敏感文件。
- 公开仓库中的 `data/` 和 `assets/` 文件都可以被访客访问和下载。
