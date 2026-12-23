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

- 已完成 **M1**：开发环境、Monorepo 骨架、Shadow DOM 内容脚本框架、Popup / Options / 内置 PDF.js 阅读页与仓库级 `.agents/environment.json`。
- 已完成 **M2**：
  - 将精选 AI 术语库模块化扩充至 **362 条**（`packages/core/src/glossary/data/*.json`）：LLM / Transformer **78**、**视觉推理模型 75**、深度学习底座 **68**、视觉与经典 ML **51**、多模态与生成 **45**、强化学习与决策 **45**；难度分布为入门 **157** / 进阶 **148** / 前沿 **57**。
  - 将 `TermMatcher` 升级为 **Aho-Corasick** 单趟自动机，先执行全局最长词组消歧再做 `firstOccurrenceOnly` 过滤（彻底修复复合词二现泄漏子词问题），补充连字符↔空格与 Unicode 破折号归一化、安全复数匹配、短缩写大小写保护及 `detectAiPageDensity` 页面密度检测。
- 已完成 **M3**：
  - **真流式 LLM 体验（SSE）**：`OpenAICompatibleProvider` 支持流式翻译、流式上下文精讲与流式新词解释，内置 `extractPartialJsonStringField` 增量解码、45s 超时与断连自动中止（MV3 `runtime.connect` 端口），并提供分类中文错误提示与「前往设置 / 重试」按钮。
  - **增量 DOM 与防打扰交互**：抽离 `PageAnnotator`（持久 `seenTermIds`、防抖 `MutationObserver`、严格跳过 LaTeX/MathJax/KaTeX/SVG/代码块）；新增非白名单高密度 AI 页面提示条 `SitePromptToast`、跨标签页 `storage.onChanged` 即时生效、`Alt`+悬停任意词/术语、卡片「固定」与「← 返回」跳转历史、`ResizeObserver` 智能防遮挡翻转定位。
- 已完成 **M4（MVP 收官）**：
  - 抽取共享交互浮层 [`ReadingOverlay`](apps/extension/components/ReadingOverlay.tsx)，统一驱动网页 Content Script 与内置 PDF.js 阅读页。
  - **PDF.js 文本层跨 Span 术语高亮**：新增 `pdfTextAnnotator.ts` 拼接跨行/连字符断词并回映射到 `<mark class="tsl-in-ai-pdf-term">`（规避 PDF.js v6 `.textLayer :is(span, br)` 绝对定位冲突），支持连字符划词清洗、缩放/页码跳转/键盘翻页、**「本页术语」** 侧栏抽屉与跨片段联动悬停高亮。
  - 新增桌面端复用架构纯度测试（`architecturePurity.test.ts`），验证 `@tsl-in-ai/core` 零 DOM/浏览器依赖、`@tsl-in-ai/ui` 零扩展 API 依赖。
- 不配置 API Key 时，内置离线词库可直接悬停查询；在选项页配置 DeepSeek / 通义千问 / 智谱 / Gemini / OpenAI / Ollama 等 OpenAI 兼容接口后，即可启用未收录新词解释与术语校准划句精译。

## 桌面端复用说明（Tauri / Electron）

- **`@tsl-in-ai/core`**：纯 TypeScript 引擎（词库、Aho-Corasick 匹配器、`detectAiPageDensity`、`OpenAICompatibleProvider` 流式接口、`StorageAdapter` 抽象），零 DOM / WXT / React 依赖，可直接在桌面端主进程或渲染进程导入。
- **`@tsl-in-ai/ui`**：纯 React + Tailwind 卡片/浮窗组件，零 `wxt` / `chrome` 依赖，只需提供一份桌面端 `StorageAdapter`（如本地 JSON / SQLite）和 IPC 调用壳子即可复用到桌面端或独立论文阅读器。