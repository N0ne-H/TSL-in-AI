# TSL-in-AI

面向 **AI 初学者** 的英文文献伴读浏览器扩展（Chrome / Edge MV3）——将传统机翻查词升级为零打断的 **AI 术语/理论微卡片**，并辅以**术语校准的划句精译**。

完整产品与架构设计见 [docs/DESIGN.md](docs/DESIGN.md)。

## 架构概览

```text
TSL-in-AI/
├── docs/DESIGN.md        # 产品与架构设计文档
├── packages/core/        # @tsl-in-ai/core：纯 TS 词库、匹配引擎、存储抽象与 BYOK LLM 适配层
├── packages/ui/          # @tsl-in-ai/ui：可复用 React + Tailwind 术语卡片、划选工具条与译文浮窗
└── apps/extension/       # @tsl-in-ai/extension：WXT + Chrome/Edge MV3 扩展与内置 PDF.js 阅读页
```

## 快速开始

环境要求：Node.js `>= 22`、`pnpm`（当前仓库配置 `pnpm@12.21.0`）。

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

### 本地加载扩展

1. 执行 `pnpm build:ext`（开发调试可用 `pnpm dev`）。
2. 打开 Chrome / Edge 浏览器，访问 `chrome://extensions/`（或 `edge://extensions/`）。
3. 开启右上角「开发者模式」，点击「加载已解压的扩展程序」。
4. 选择目录：`apps/extension/.output/chrome-mv3`。

### 常用命令

| 命令 | 说明 |
| --- | --- |
| `pnpm dev` | 启动 WXT 开发模式 |
| `pnpm typecheck` | 全仓库 TypeScript 类型检查 |
| `pnpm test` | 运行 Vitest 单元测试 |
| `pnpm build` | 全仓库构建校验（含 MV3 扩展打包） |
| `pnpm build:ext` | 构建 Chrome/Edge MV3 扩展至 `apps/extension/.output/chrome-mv3` |
| `pnpm zip:ext` | 打包扩展压缩包 |

## 当前状态

- 已完成 **M1**：开发环境、Monorepo 骨架、全 6 领域种子词库（含**视觉推理模型** `visual-reasoning`）、核心匹配器与 Prompt 单测、Shadow DOM 内容脚本框架、Popup / Options / 内置 PDF.js 阅读页。
- 不配置 API Key 时，内置离线词库可直接悬停查询；在选项页配置 DeepSeek / 通义千问 / 智谱 / Gemini / OpenAI / Ollama 等 OpenAI 兼容接口后，即可启用未收录新词解释与术语校准划句精译。