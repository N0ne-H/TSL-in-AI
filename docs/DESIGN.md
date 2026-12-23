# TSL-in-AI 设计文档（MVP）

> 面向 AI 初学者的英文文献伴读工具：将“传统机翻查词”升级为零打断的 **AI 术语/理论微卡片**，并辅以**懂 AI 术语的划句精译**。

## 1. 产品定位与演进路线

- **核心痛点**：阅读 AI 英文论文与技术博客时，传统查词/机翻只给字面翻译，初学者难以理解领域语义（如 *logit*、*residual connection*、*ablation study*、*Visual CoT*）；切换到大模型对话框提问又严重打断阅读心流。
- **产品形态**：
  - **MVP**：**Chrome / Edge（MV3）浏览器扩展**。
  - **长期演进**：核心引擎（`packages/core`）与卡片组件（`packages/ui`）与浏览器 API 完全解耦，未来可直接复用到独立桌面软件（如 Tauri / Electron）。

## 2. 核心交互体验

### 2.1 智能站点激活
- **默认自动启用**：内置常见 AI/科研站点白名单（如 `arxiv.org`、`ar5iv.labs.arxiv.org`、`huggingface.co`、`openreview.net`、`aclanthology.org`、`paperswithcode.com`、`github.com`、`pytorch.org`、`openai.com`、`anthropic.com`、`deepmind.google`、`distill.pub`、`lilianweng.github.io`、`jalammar.github.io` 等）。
- **普通网页默认静默**：避免日常词（如 *attention*、*mask*、*weight*、*head*、*temperature*）干扰新闻或购物网站；若检测到高密度 AI 术语再轻量提示，用户也可随时通过 Popup 一键切换当前站点开关/加入白名单。

### 2.2 高亮降噪与术语匹配
- 仅对**未掌握**的词库术语添加**极淡虚线下划线**。
- **单页同词首次出现高亮**（默认开启，可在设置中关闭），防止满屏下划线干扰阅读。
- 匹配策略：
  - **最长词组优先**（例如优先匹配 `Grouped-Query Attention` 而非其中的 `Attention`）。
  - **全词边界校验**（避免 `GAN` 误命中 `began`，`RL` 误命中 `world`）。
  - **短缩写区分大小写**（如 `SoM`、`RAG`、`PPO`、`ViT`、`GRPO`、`LoRA`、`MDP`、`RL`）。

### 2.3 悬停卡片与划选操作条
- **悬停触发**：鼠标停在带下划线术语上约 `180ms` 后弹出渐进式术语卡片，移入卡片保持不关闭；支持 `Alt` + 悬停任意词作为补充入口。
- **划选触发**：鼠标划选任意词组或句段后，在选区旁弹出轻量双按钮操作条：**「解释概念」** / **「AI 精译」**。点击后才执行请求，做到零误判、零多余 API Token 消耗。

### 2.4 渐进式双层术语卡片
- **默认紧凑层**：
  - 标准中文规范名 + 英文原词/缩写别名
  - 领域标签与难度标签（`入门` / `进阶` / `前沿`）
  - 一句话白话直觉
  - 在 AI 中的作用
  - 1 个直观生活类比
  - 右上角**「已掌握」**按钮（点击后永久取消该词高亮）
- **点击「展开深入」**：
  - 严谨学术定义
  - 核心机制 / 公式直觉
  - 可点击跳转的前置概念与关联术语
  - **「结合当前句问 AI」**（调用 LLM 做上下文精讲）

### 2.5 术语校准划句翻译
- 翻译前自动提取句中命中的 AI 术语，注入 Prompt 约束专业译法（保留业界常用缩写如 `KV Cache`、`LoRA`、`GRPO` 并附中文注释）。
- 译文下方展示**关联术语胶囊**，悬停或点击即可联动查看对应术语卡片。

### 2.6 内置 PDF.js 阅读页
- **入口策略（手动为主 + 可选自动接管）**：
  - 遇到浏览器原生 PDF 页面时，点击插件图标即可一键在内置 PDF.js 阅读页中打开。
  - 打开内置阅读页后支持**拖入本地 `.pdf` 文件**、或输入 **arXiv 链接 / 论文 ID**（如 `2305.13245`）。
  - 设置页提供「自动接管 `arxiv.org/pdf/*`」开关（默认**关闭**）。

## 3. 知识引擎与数据存储

### 3.1 L1 离线精选词库（零配置毫秒直出）
- 目标规模：**300–500 个**高频 AI 术语与经典理论，按 **`beginner`（入门）/ `intermediate`（进阶）/ `frontier`（前沿）** 三档分级。
- **不填 API Key 时**，内置词库依然 100% 离线可用。
- **首批 6 大覆盖领域**：
  1. `dl-foundations`（深度学习与论文通用底座）：如 Backpropagation、Embedding、Ablation Study、Gradient Descent、LayerNorm 等。
  2. `llm-transformer`（大语言模型与 Transformer 生态）：如 Self-Attention、Multi-Head Attention、Grouped-Query Attention、KV Cache、LoRA、RLHF、GRPO、RAG、MoE 等。
  3. `visual-reasoning`（**视觉推理模型**）：如 Visual Chain-of-Thought (`Visual CoT`)、Thinking with Images、Set-of-Mark (`SoM`)、Dynamic Resolution (`AnyRes`)、Visual Grounding、Multimodal Chain-of-Thought (`Multimodal CoT`)、Spatial Reasoning、Vision Token Compression、Q-Former、R1-V / Visual RL 等。
  4. `multimodal-gen`（多模态与生成模型）：如 Diffusion Model、CLIP、VAE、VLM、Flow Matching 等。
  5. `rl-decision`（强化学习与决策理论）：如 PPO、MDP、Reward Shaping、Policy Gradient 等。
  6. `cv-classic-ml`（计算机视觉与经典机器学习）：如 Vision Transformer (`ViT`)、CNN、ResNet、Overfitting、Bias-Variance Tradeoff 等。

### 3.2 L2 BYOK 大模型引擎
- 抽离纯 TS 的 `LLMProvider` 接口，MVP 提供 `OpenAICompatibleProvider` 直连实现：
  - 内置预设：DeepSeek、通义千问（Qwen）、智谱（Zhipu）、Gemini、OpenAI、本地 Ollama、以及自定义兼容端点。
  - LLM 解释出的新词自动静默缓存进本地 `cachedTerms`。
  - 接口设计预留未来无缝接入自建后端代理的能力。

### 3.3 极简本地存储
- `masteredTermIds`：已掌握术语 ID 列表。
- `cachedTerms`：AI 解释后静默缓存的新词。
- `settings`：LLM 配置、高亮开关、白名单/黑名单、PDF 接管开关等。
- 设置页提供一键重置（「重置已掌握词与缓存」）；MVP 暂不做账号、云同步和复杂生词本。

## 4. Monorepo 工程结构

```text
TSL-in-AI/
├── docs/
│   └── DESIGN.md                  # 本设计文档
├── packages/
│   ├── core/                      # @tsl-in-ai/core：纯 TS 核心引擎（零 DOM/浏览器依赖）
│   └── ui/                        # @tsl-in-ai/ui：可复用 React + Tailwind 卡片与浮窗组件
└── apps/
    └── extension/                 # @tsl-in-ai/extension：WXT + Chrome/Edge MV3 扩展
        └── entrypoints/
            ├── background.ts      # 消息路由、LLM 请求、新词缓存、arXiv PDF 可选接管
            ├── content/           # Shadow DOM 隔离的网页术语高亮与浮窗交互
            ├── popup/             # 站点开关与 PDF 阅读页入口
            ├── options/           # BYOK 预设、偏好设置与一键重置
            └── viewer/            # 内置 PDF.js 阅读页（arXiv / URL / 本地拖入）
```

## 5. 里程碑规划

- **M1（已完成）**：开发环境与 Monorepo 工程骨架（含种子术语、匹配器与 Prompt 单测、可构建加载的 MV3 扩展与 PDF.js 阅读页壳子）。
- **M2（已完成）**：扩充精选 AI 词库至 **362 条**（按 6 领域拆分：LLM / Transformer 78、**视觉推理模型 75**、深度学习底座 68、视觉与经典 ML 51、多模态与生成 45、强化学习与决策 45；入门 157 / 进阶 148 / 前沿 57），并将匹配器升级为 Aho-Corasick 自动机 + 全局最长匹配消歧 + 变体/复数/密度检测。
- **M3（已完成）**：实现 SSE 真流式 LLM 与断连取消端口、非白名单高密度 AI 页提示（`SitePromptToast`）、防抖 `MutationObserver` 增量标注（跳过 LaTeX/MathJax/KaTeX）、`Alt`+悬停、卡片「固定」/「← 返回」、即时术语胶囊以及 `ResizeObserver` 防遮挡翻转定位。
- **M4（当前已完成 · MVP 收官）**：抽取共享 `ReadingOverlay`，在内置 PDF.js 阅读页接入文本层跨 span/连字符术语下划线高亮（`<mark>` 方案）、划句精译、缩放与页码跳转、本页术语侧栏，并通过 `architecturePurity.test.ts` 验证 `@tsl-in-ai/core` / `@tsl-in-ai/ui` 桌面端可复用边界。
