<div align="center">

<img src="docs/banner.svg" alt="OhMyMarkdown Banner" width="100%" />

<br />

<h3>开源、可一键自托管的在线 Markdown 写作工作室 —— 在浏览器里同时拥有 Typora 级实时预览、纯正 Emacs 快捷键、Markdown 实时转 PPT 演示、每用户独立 Git 版本库与标准 AI MCP 服务。</h3>

<p>
  <a href="README.md"><strong>English</strong></a> ·
  <strong>简体中文</strong>
</p>

<p>
  <a href="https://md.sd-machine.online"><strong>在线体验</strong></a> ·
  <a href="#60-秒快速部署"><strong>快速开始</strong></a> ·
  <a href="#接入-ai-agentmcp-协议"><strong>接入 AI (MCP)</strong></a> ·
  <a href="#系统架构"><strong>系统架构</strong></a> ·
  <a href="CONTRIBUTING.md"><strong>参与贡献</strong></a> ·
  <a href="https://github.com/desonglll/ohmymarkdown/issues"><strong>提交反馈</strong></a>
</p>

<p>
  <a href="https://github.com/desonglll/ohmymarkdown/stargazers"><img src="https://img.shields.io/github/stars/desonglll/ohmymarkdown?style=flat-square&logo=github&color=e11d48" alt="GitHub Stars" /></a>
  <a href="https://github.com/desonglll/ohmymarkdown/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/desonglll/ohmymarkdown/ci.yml?branch=main&style=flat-square&label=CI" alt="CI Status" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/React-19-61dafb?style=flat-square&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/Vite-8-646cff?style=flat-square&logo=vite&logoColor=white" alt="Vite 8" />
  <img src="https://img.shields.io/badge/Bun-1.3-f9f1e1?style=flat-square&logo=bun&logoColor=black" alt="Bun 1.3" />
  <img src="https://img.shields.io/badge/CodeMirror-6-d30707?style=flat-square" alt="CodeMirror 6" />
  <img src="https://img.shields.io/badge/MCP-Streamable%20HTTP%20%2B%20OAuth%202.1-10b981?style=flat-square" alt="MCP Ready" />
  <img src="https://img.shields.io/badge/Tests-170%2B%20passing-22c55e?style=flat-square" alt="170+ Tests Passing" />
</p>

</div>

---

## 为什么做 OhMyMarkdown？

大多数 Web Markdown 编辑器总让人被迫妥协：要么左右分栏割裂感太强，要么采用封闭块格式无法导出纯净 `.md`，要么缺乏专业键盘流体验，要么没有离线同步与 AI/Git 能力。

**OhMyMarkdown** 基于 **React 19 + Vite 8 + CodeMirror 6 + Bun 1.3** 从零打磨：所有文档始终保持 100% 标准可移植 Markdown，同时在桌面浏览器与手机端提供桌面级写作、演讲、版本管理与 AI 协作体验。

| 核心能力 | OhMyMarkdown | Typora | Notion | Obsidian |
| :--- | :---: | :---: | :---: | :---: |
| **Web 与 100% 手机端触摸支持** | 支持（PWA + 离线可用） | 仅桌面端 | 支持 | 需装 App |
| **Typora 式行内实时预览（无需左右分栏）** | 支持 | 支持 | 块编辑器 | 支持 |
| **完整 Emacs 快捷键 + Kill Ring + `M-x`** | 原生内置 | 不支持 | 不支持 | 需插件 |
| **左侧写字右侧实时 PPT 预览 & 导出 `.pptx`** | 原生内置 | 不支持 | 不支持 | 需插件 |
| **标准 MCP 服务（OAuth 2.1 + PKCE + Bearer）** | 原生内置 | 不支持 | 独立服务 | 需插件 |
| **每用户独立 Git 仓库 + 三方合并 + OSS 持久化** | 原生内置 | 不支持 | 闭源云端 | 付费 / 插件 |
| **100% MIT 开源 & 一条命令 Docker 自托管** | 支持（MIT） | 付费闭源 | 闭源 | 闭源 |

---

## 核心特性

### 1. Typora 级实时预览与现代编辑体验
- **零抖动行内渲染**：支持 CommonMark + GFM 表格（可视化增删行列与对齐）、任务列表、GitHub Callouts、脚注、`[TOC]`、`==高亮==`、`<u>下划线</u>`、`~下标~`、`^上标^`、`<kbd>`、KaTeX 数学公式与 Mermaid v11 图表。
- **四阶段中英混合智能分词**：结合 Unicode UAX #24 文字系统切分、原生 ICU `Intl.Segmenter`、Viterbi 最大概率 DAG 动态规划词典与 Bouma (2009) NPMI + 信息熵文档级无监督新词发现，双击选词与 `Option/Ctrl + 方向键` 精准切分中英混排（如 `使用React19开发大模型`）。
- **飞书/Notion 级选区浮窗与右键批注**：选中文本自动弹出弹簧动画浮窗（高亮 / 批注 / 「我不懂的东西」 / `H1~H3` / 列表 / `B·I·U·S·Code·Link`）；批注直接悬浮在正文右侧留白，「我不懂的东西」集中展示在目录旁支持一键跳转与搜索学习。
- **VSCode 级多级嵌套文件树**：基于 `@headless-tree/react` 构建，支持无限级子文件夹、批量多选拖拽与删除、`F2` 行内重命名与标题/YAML Frontmatter 双向同步。
- **图片/文件拖拽前端压缩直传 OSS**：图片自动在浏览器压缩至 `<= 200 KB`，通过临时预签名 URL 直传独立媒体桶，浏览零后端流量转发。

### 2. 纯正 Emacs 快捷键 + 全平台适配
- 内置完整 Kill Ring（`C-k` / `C-w` / `M-w` / `C-y` / `M-y`）、Mark & Region（`C-Space`）、`C-u` 重复前缀、`C-x` 组合键、增量搜索（`C-s`/`C-r`）、交互式替换（`M-%`）与 `M-x` 命令面板。
- 全面适配 macOS (`⌘`) 与 Windows/Linux (`Ctrl`)，避免浏览器保留快捷键冲突。
- 集成 **Prettier** 一键格式化 + **盘古之白**中英文混排间距，格式化后精准保留光标与滚动视口位置。

### 3. 实时 Markdown 转 PPT 工作室
- **右侧实时 PPT 预览侧栏**：左侧写 Markdown，右侧实时看每页幻灯片排版；支持手动输入 `---` 或点击行间悬浮分页旗标一键插页。
- **全屏演讲模式 + 多格式导出**：支持一键导出原生 **PowerPoint (`.pptx`)**、独立 HTML 幻灯片、PDF、纯净 HTML 与工作区 ZIP。

### 4. 离线优先、每用户独立 Git 历史与云端同步
- **断网照常编辑，联网自动同步**：基于 IndexedDB 本地缓存 + 离线队列 + Git 三方合并，搭配 SSE 多设备实时推送（文档、目录、标签与用户个性化偏好全端同步）。
- **每用户独立 Git 仓库**：支持查看完整提交 Diff、一键恢复任意历史提交，以及导出整个工作区为标准 `.git` 仓库压缩包。
- **企业级安全与整站备份**：多用户 RBAC 权限、定时自动备份至 OSS、SHA-256 校验的整站导出/恢复接口（支持 `replace` / `merge` 模式与内存热重载）。

### 5. 原生 AI MCP 服务
直接将 **Claude Desktop**、**Cursor**、**Windsurf** 或任何 MCP 客户端接入你的个人笔记库：
- 支持标准 Streamable HTTP + **OAuth 2.1 PKCE** 自动发现，以及细粒度权限的 Personal Access Token（`read` / `write` / `export`）。
- 内置 12 个工作区工具（检索、读写、追加、文件夹/标签管理、ZIP 导出）与提示词模板。

---

## 60 秒快速部署

### 方式一：Docker Compose 一键启动（推荐）
一条命令同时拉起前端 SPA 与后端 Bun + Git + MCP 服务，无需手动配 Nginx：

```bash
git clone https://github.com/desonglll/ohmymarkdown.git
cd ohmymarkdown
docker compose up -d
```

浏览器打开 `http://localhost:18100`，**首个注册的账号将自动成为管理员**。数据默认持久化在 Docker Volume（如需阿里云 OSS 云端同步与直传，可参考 `.env.example` 配置环境变量）。

### 方式二：本地开发（Bun >= 1.2）
```bash
git clone https://github.com/desonglll/ohmymarkdown.git
cd ohmymarkdown
bun install

# 终端 1：启动后端 API / Git / SSE / MCP 服务 (:18100)
bun run server/index.ts

# 终端 2：启动前端 Vite 8 开发服务器
bun run dev
```

打开 `http://localhost:5173` 即可使用。

---

## 接入 AI Agent（MCP 协议）

登录后打开 **账号 → API & MCP Tokens** 创建个人访问令牌，然后在 Claude Desktop / Cursor 配置中添加：

```json
{
  "mcpServers": {
    "ohmymarkdown": {
      "url": "https://your-domain.com/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_PERSONAL_ACCESS_TOKEN"
      }
    }
  }
}
```

---

## 系统架构

```mermaid
flowchart LR
  subgraph Client["Web & 移动端 PWA (React 19 · Vite 8 · CodeMirror 6 · Tailwind v4)"]
    UI["Typora 实时预览 + Emacs + 实时 PPT + 批注与不懂清单"]
    IDB["IndexedDB 离线缓存 & 离线队列"]
    UI <--> IDB
  end

  subgraph Server["一体化 Bun 1.3 服务"]
    API["REST API + RBAC 鉴权 + 偏好同步 + SPA 静态托管"]
    SSE["SSE 多端实时同步中心"]
    MCP["标准 MCP 服务 (Streamable HTTP + OAuth 2.1)"]
    WAL["本地 WAL + 每用户独立 Git 仓库"]
    BKP["定时 OSS 备份 & SHA-256 整站导入导出"]
    API --> WAL
    MCP --> WAL
    WAL --> SSE
    BKP --> WAL
  end

  subgraph Cloud["对象存储 (阿里云 OSS / 本地磁盘降级)"]
    OSS1["数据桶 (文档 / 版本 / Git Bundle / 备份 / 偏好)"]
    OSS2["独立媒体桶 (预签名直传 / 前端直读)"]
  end

  Client <-->|"HTTPS REST + SSE"| API
  Client <-->|"前端压缩直传"| OSS2
  AI["Claude / Cursor / AI Agent"] <-->|"MCP + OAuth 2.1 / Bearer"| MCP
  WAL <-->|"Write-Ahead + 失败重试"| OSS1
  BKP <-->|"SHA-256 校验快照"| OSS1
```

---

## 开源协议

基于 [MIT License](LICENSE) 开源。如果这个项目对你有帮助，欢迎点一颗 **Star** 支持！
