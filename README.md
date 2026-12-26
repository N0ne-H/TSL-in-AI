# TSL-in-AI

面向 **AI 初学者与论文阅读者** 的 AI 术语伴读工具，包含 **Chrome / Edge MV3 浏览器扩展** 与 **Windows 桌面版（Tauri v2）**——内置 **1029 条 / 8 大领域** 离线 AI 与论文指标词库，并辅以**术语校准的划句精译**与**框选截图离线 OCR**。

- 产品与架构设计：[docs/DESIGN.md](docs/DESIGN.md)
- 版本进度、决策备忘与待办：[docs/PROGRESS.md](docs/PROGRESS.md)

## 架构概览

```text
TSL-in-AI/
├── docs/DESIGN.md        # 产品与架构设计文档
├── docs/PROGRESS.md      # 长期维护的版本进度、避坑备忘与 Roadmap
├── packages/core/        # @tsl-in-ai/core：纯 TS 1029 词库、Aho-Corasick 匹配器与流式 LLM 适配层
├── packages/ui/          # @tsl-in-ai/ui：可复用 React + Tailwind 术语卡片、划选工具条与译文浮窗
├── apps/extension/       # @tsl-in-ai/extension：WXT + Chrome/Edge MV3 扩展与内置 PDF.js 阅读页
└── apps/desktop/         # @tsl-in-ai/desktop：Tauri v2 + React 19 + Rust Windows 桌面版
```

## 快速开始

环境要求：Node.js `>= 22`、`pnpm`（当前仓库配置 `pnpm@12.21.0`）；桌面端开发/打包还需 Rust 与 Tauri 环境。

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

### 下载安装（GitHub Releases）

前往仓库 [Releases](https://github.com/N0ne-H/TSL-in-AI/releases) 页面下载最新附件：

- **Chrome / Edge 扩展**：下载 `tsl-in-ai-v*-chrome-mv3.zip` 解压到固定目录（内含 `manifest.json`），在 `chrome://extensions/`（或 `edge://extensions/`）开启「开发者模式」→「加载已解压的扩展程序」选中该文件夹。
- **Windows 桌面版**：推荐下载 `tsl-in-ai-desktop-v*-windows-x64-setup.exe` 安装运行（或免安装便携版 `*-portable.exe`）；支持在 Chrome 原生高清 PDF、Adobe、Word、PPT 等任意软件里使用：
  - 选中文本出现浅色 **「Extract」** 浮标，点击查词/翻译；
  - `Alt+Q` 强制划词查词；
  - `Alt+S` 框选截图调用 Windows 自带离线 OCR 识别查词。

### 常用命令

| 命令 | 说明 |
| --- | --- |
| `pnpm dev` | 启动 Chrome 扩展 WXT 开发模式 |
| `pnpm typecheck` | 全仓库 TypeScript 类型检查 |
| `pnpm test` | 运行 Vitest 单元测试 |
| `pnpm build` | 全仓库构建校验（含 MV3 扩展与桌面前端） |
| `pnpm build:ext` | 构建 Chrome/Edge MV3 扩展至 `apps/extension/.output/chrome-mv3` |
| `pnpm zip:ext` | 打包扩展压缩包 |
| `pnpm dev:desktop` | 启动 Windows 桌面版 Tauri 开发模式 |
| `pnpm build:desktop` | 打包 Windows 桌面版（NSIS 安装包与可执行文件） |

## 当前状态与演进记录

- **内置词库**：**1029 条 / 8 大领域**（含论文指标与实验方法领域 `paper-metrics`，138 条词项标注 `↑ 越高越好` / `↓ 越低越好`）。
- **离线即用 + BYOK / Ollama**：内置词库 0 延迟离线查询；桌面版与扩展均默认对接本地 Ollama `qwen2.5:7b`（桌面版自动绕过系统代理并走 `127.0.0.1`），也可在设置页切换 DeepSeek / 通义千问 / 智谱 / Gemini / OpenAI 等兼容接口。
- 完整的 `v0.1.0` → `v0.2.2`（及最新工作区进展）改动记录、产品原则与后续 Roadmap 请见 **[docs/PROGRESS.md](docs/PROGRESS.md)**。

## 复用架构说明

- **`@tsl-in-ai/core`**：纯 TypeScript 引擎（词库、Aho-Corasick 匹配器、`detectAiPageDensity`、`OpenAICompatibleProvider` 流式接口、`StorageAdapter` 抽象），零 DOM / WXT / React / PDF.js 依赖。
- **`@tsl-in-ai/ui`**：纯 React + Tailwind 卡片/浮窗组件，零 `wxt` / `chrome` 依赖，已同时复用于 Chrome 扩展与 `apps/desktop` Windows 桌面版。