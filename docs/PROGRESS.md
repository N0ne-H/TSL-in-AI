# TSL-in-AI 项目进度与决策日志

> 本文件用于长期记录项目的版本演进、产品原则、技术避坑备忘与后续待办。
> **维护约定**：后续每次提交功能或修复 PR 及完成 Release 发布后，均同步更新本文件；新对话接手时建议先核对 `git tag` / `gh release list` 再判断是否需要发版。

---

## 1. 当前进度快照

| 模块 | 目录 | 最新已发布 | 当前 `main` 状态 |
| --- | --- | --- | --- |
| Chrome / Edge 浏览器扩展 | `apps/extension/` | `v0.1.8`（含在 `v0.2.4` Release 附件） | 与 `v0.2.4` Release 同步（本次 `v0.2.5` 仅发桌面端，扩展无改动） |
| Windows 桌面版（Tauri v2） | `apps/desktop/` | `v0.2.5` | 待合入 PR（`v0.2.6`：修复私有仓库 404、Windows 系统代理/PAC/SOCKS、错误提示透传与无窗口更新脚本 `timeout` 问题） |
| 内置离线 AI 词库 | `packages/core/` | **1029 条 / 8 大领域** | 含 138 条 `metricDirection` 标注；支持 OCR 混淆纠偏与近似词推荐（只增不删） |
| 共享 UI 组件 | `packages/ui/` | `@tsl-in-ai/ui` | 零扩展 API 依赖；新增 `MathGlyphFlowBackground`，同时服务扩展与桌面端 |

- **当前分支基线**：`fix/desktop-updater-proxy-and-script`（基于 `main` / PR #19）
- **仓库可见性**：已切换为 **Public**（公开仓库），免 Token 直接访问 GitHub Release API 与安装包下载
- **最近已发布 Release**：`v0.2.5`（仅 Windows 桌面端 `setup.exe` / `portable.exe`；Chrome MV3 扩展保持 `v0.1.8`，见 `v0.2.4` Release）
- **待发布版本**：`v0.2.6`（仅 Windows 桌面端，待 PR 合并后发布；旧版 `v0.2.4` / `v0.2.5` 需最后一次手动安装 `v0.2.6`，此后即可软件内自动更新）

---

## 2. 完整版本演进记录

### `v0.2.6`（修复 PR 进行中 · 仅 Windows 桌面端 · 待发布）
- **彻底修复软件内自动检查更新、一键更新与回退链路**：
  - 仓库 `N0ne-H/TSL-in-AI` 改为 **Public**，消除未认证访问 Release API 返回 `HTTP 404` 的根因。
  - `tsl-desktop-core` 新增纯函数 `resolve_windows_proxy_for_url`、`resolve_env_proxy_for_url`、`host_matches_proxy_bypass`、`redact_proxy_url`、`extract_release_tag_from_url` 与 `build_windows_update_script`（及单元测试）；正确把 WinINet `https=host:port` 归一为 `http://` CONNECT 代理、`socks=`/`SOCKS5` 归一为 `socks5h://`，并支持 PAC 指令与绕过规则。
  - Windows 后端启用 `reqwest` `socks` 与 `Win32_Networking_WinHttp`，在请求时动态读取 `WinHttpGetIEProxyConfigForCurrentUser` / PAC / 环境变量并缓存代理客户端（代理连接失败/超时自动直连兜底），同时保留本地回环 `.no_proxy()`。
  - `updater.rs` 增加 `403`/`429` 限流时的官方 Release 页面重定向 + `HEAD` 降级检查、`404` 明确提示与底层根因透传；无窗口更新脚本将 `timeout /t` 改为 `ping -n`，`cmd.exe /D /C` 显式分离标准流，消除静默更新瞬间失败隐患。
  - `MainApp.tsx` 统一改用 `extractErrorMessage` 透传 Rust 字符串错误，避免被 `err instanceof Error` 吞掉，并在更新报错处补充「前往 Releases 页面」入口。

### `v0.2.5`（PR #19 · 仅 Windows 桌面端 · 已发布）
- **桌面端新增「历史版本查看与软件内一键回退」**：
  - `tsl-desktop-core` 新增 `compare_semver`、`is_older_version`、`VersionRelation`、`classify_version_relation`、`build_release_history` 及单元测试；自动过滤 `draft` / `prerelease` 与无 Windows `.exe` 资产的早期扩展版 Release，按安装形态（安装版 / 便携版）匹配并降序排列。
  - Rust `updater.rs` 新增 `list_desktop_releases` 命令（15s 超时与 403/429 限流友好提示），并扩展 `download_and_install_update` 支持可选 `action: "update" | "rollback"` 参数；完整复用官方源校验、文件名净化、体积校验、SHA-256 校验、并发互斥锁与安装版静默覆盖 / 便携版原子替换机制。
  - 设置页「版本与软件更新」新增按需懒加载的「历史版本 / 回退」列表、区块内二级确认及外置共享下载/校验进度条（最新版本执行回退时也全程可见进度），并补充 `releaseHistory.ts` 与 Vitest 单测。
- **支持桌面端独立发版**：`.github/workflows/release.yml` 新增 `[desktop-only]` 标签注释标记与 `include_extension` 手动开关，允许仅发布 Windows 桌面端双包而不重复打包浏览器扩展。

### `v0.2.4` / `v0.1.8`（PR #18 · 已发布）
- **浮窗支持「改词重查」+「OCR 纠偏与近似词推荐」**：
  - `@tsl-in-ai/core`（`TermMatcher`）新增纯函数 `suggestCloseTerms` 与 `lookupWithOcrRecovery`，支持去空格/连字符紧凑匹配、常见 OCR 混淆（`0/O`、`1/|/I/l`、`rn/ivi/m`、`vv/w`）自动纠偏与有界编辑距离候选推荐；保持 `findMatches` / `lookupExact` 原行为 100% 不变。
  - 桌面端浮窗 `LookupSessionView` 新增顶部轻量可编辑查询条（点击文本或「改词」编辑，`Enter` 秒查，`Escape` 取消编辑而不误关弹窗），OCR 纠偏命中时展示「已纠偏 + 改词 / 按原文问 AI」，未命中时在等待/报错上方展示可点击「离线词库近似词」秒开离线卡片。
- **桌面端轻量检查更新与软件内一键自动更新（Windows）**：
  - `tsl-desktop-core` 新增 `parse_semver`、`is_newer_version`、`parse_github_sha256_digest`、`is_trusted_github_release_url`、`select_windows_release_asset` 及单测。
  - 新增 Rust `updater.rs` 模块：启动后后台静默检查 GitHub Latest Release（设置内可开关），托盘菜单与「设置 → 版本与软件更新」支持手动检查；校验官方下载域名、文件体积与 SHA-256 后流式下载并展示进度条；自动区分**安装版**（静默运行 `setup.exe /S` 并重启）与**便携版**（原子替换 `.exe` + 失败回滚并重启）。
- **统一浏览器扩展与截图遮罩视觉风格**：
  - Chrome 扩展 `popup`（336px）、`options`（56px 毛玻璃顶栏 + 单容器分割线词库 + 220ms 折叠动画）、`viewer`（空态流动背景、阅读态沉静底色、钴蓝术语下划线与排版侧栏）及桌面端 `SnipOverlay` 全部统一为浅色画廊底（`#f7f8fb`）+ 钴蓝（`#2f5bea`）体系。

### `v0.2.3` / `v0.1.7`（PR #17 · 已发布）
- **内置离线词库大幅扩容 631 → 1029（+398 条零冲突新词，只增不删）**，`metricDirection` 标注从 **91 → 138 条**，全库精确术语图谱连通率提升至 **99.20%**：
  - `llm-transformer`（131 → 208，+77）：稀疏注意力（MoBA / DSA / MSA）、Engram 条件记忆、Mamba-3、BLT、潜空间推理、GenRM、Rubric 奖励、Agent 记忆与安全（Sycophancy / Emergent Misalignment / Sandbagging / Sleeper Agent / CoT Monitoring / Refusal Direction）及机制可解释性（Circuit Discovery / Superposition / Transcoder / CLT / Crosscoder）。
  - `dl-foundations`（81 → 138，+57）：初始化、归一化、正则与损失（Focal / Huber / Dice / Triplet / ArcFace）、ELBO / Score SDE / Neural ODE、WSD 调度、Lion / Adafactor / Shampoo、NTK / Spectral Bias、GNN / RNN / LSTM / GRU、MAE / SimCLR / MoCo / BYOL / DINO、元学习 / 持续学习 / 联邦学习与差分隐私。
  - `infra-systems`（72 → 122，+50）：Mooncake、NIXL、NVIDIA Dynamo、vLLM V1、SageAttention、FlexAttention、FA2/FA4、TileLang、ThunderKittens、CUTLASS / cuBLAS / cuDNN、TorchInductor、Pallas、S-LoRA、KV 驱逐与稀疏检索（H2O / SnapKV / PyramidKV / Quest）、推测解码树验证、QuaRot / SpinQuant / HQQ / BitsAndBytes、FP8 / Microscaling、Roofline 与并行调度（Zero-Bubble PP / 1F1B / HSDP / Async RL）。
  - `cv-classic-ml`（58 → 106，+48）：LightGBM / CatBoost / AdaBoost / Bagging / Stacking、经典概率图与聚类（Naive Bayes / KNN / DBSCAN / GMM / EM / HMM / CRF）、正则回归（Ridge / Lasso / Elastic Net）、核技巧与高斯过程、特征工程/SHAP/LIME/因果推断，以及 Swin / ConvNeXt / EfficientNet / MobileNet / YOLO / Mask R-CNN / RoIAlign / Homography / RANSAC / Kalman Filter / PointNet / Voxelization。
  - `paper-metrics`（90 → 150，+60）：2025–2026 前沿与经典基准（LiveCodeBench / FrontierMath / AIME / MATH-500 / GSM8K / HumanEval / BBH / SimpleQA / BrowseComp / Tau-bench / BFCL / GAIA / WebArena / RULER / NIAH / LongBench / LiveBench / Video-MME / Video-MMMU / OCRBench / MM-Vet / HallusionBench / RewardBench / ProcessBench / TruthfulQA / WildBench / SciCode / SuperGLUE / ImageNet / MS COCO / LIBERO）及统计指标与实验方法（MAPE / NFE / Maj@K / G-Eval / BLEURT / Silhouette / ARI / NMI / R² / Sample Efficiency / Statistical Power / Linear Probing / k-NN Eval / Pareto Frontier / Bootstrap / Bonferroni / Effect Size / McNemar / Wilcoxon / Calibration Curve / A/B Testing 等）。
  - `multimodal-gen`（55 → 94，+39）：MeanFlow、TeaCache、MMDiT、AdaLN-Zero、Flow-GRPO、Shortcut Model、LCM、DMD / SDS、DreamBooth / Textual Inversion / InstantID / PuLID、Causal Video VAE / Spatio-Temporal Patchification、Image-to-3D / 4DGS / SDF / Marching Cubes / Triplane / 运镜控制，以及神经音频编解码（EnCodec / RVQ / FSQ）、Whisper / CTC / ASR / TTS / Zero-Shot TTS / VAD / Full-Duplex Speech / Lip Sync。
  - `rl-decision`（57 → 91，+34）：SimPO / IPO / Iterative DPO / Bradley-Terry、过程/结果监督、Self-Rewarding LLM、组内相对优势与 PPO Clipping / Importance Sampling、STaR / Expert Iteration / DAgger / IDM、MPC / 轨迹优化、Dreamer / MuZero、离线 RL（CQL / IQL / Decision Transformer）、MARL / CTDE / 纳什均衡、HER / PER / Double DQN / DDPG / Distributional RL / 好奇心探索与分层/目标条件 RL。
  - `visual-reasoning`（87 → 120，+33）：具身与物理 AI（WAM / WLA / Physical AI / Action Chunking / Diffusion Policy / Flow Matching Policy / Sim-to-Real / Domain Randomization / Proprioception / End-Effector / IK / Teleop / 双臂操作 / WBC / 触觉感知 / 跨本体 / 灵巧手 / 视觉运动与闭环控制）与 3D 几何视觉（VGGT / SfM / MVS / Neural SLAM / VO / 单目深度 / 相机内外参 / 对极几何 / BEV / 3D 检测 / 开放词汇与指代分割 / VPT）。

### `v0.2.2` / `v0.1.6`（PR #16 · 已发布）
- **新增流动彩色数字符号画布背景（`MathGlyphFlowBackground`）**：在 `packages/ui/src/components/MathGlyphFlowBackground.tsx` 中基于纯 React + HTML5 `<canvas>` 实现（零 `wxt`/`chrome` 依赖），浅色画廊底色上轻柔漂浮随机彩色的数字（`0-9`）与运算符号（`+ - * / =`）；采用连续虚拟网格坐标避免循环回弹跳帧，卡片变体自带中心阅读区柔光遮罩，支持 `prefers-reduced-motion` 静态降级、`document.hidden` 自动暂停、~24fps 节流与 `dpr <= 2`。
- **重设计 `@tsl-in-ai/ui` 核心浮窗组件**（零 `packages/core` 修改、零对外 Props 破坏性变更）：
  - `TermCard` / `TermCardSkeleton`：浅色画廊底 + 3 级克制字号层级（`16px`/`14px`/`13px`），元数据改为纯排版行（移除装饰性胶囊，`AI 缓存` 并入元数据行），`类比` 改为左侧钴蓝强调引文，深入解析采用 `220ms` CSS `grid-rows` 平滑展开/收起。
  - `TranslationPopover`、`SelectionToolbar`、`SitePromptToast`：统一磨砂浅底、克制钴蓝主按钮（`#2f5bea`）、明确 `160–220ms` 过渡属性与 `tabular-nums` 计数排版。
- **同步打磨桌面端外壳（`apps/desktop/`）**：
  - `LookupPopup` 移除外层卡片嵌套（消除双层框线），改为细长浮顶拖拽栏搭配 `<LookupSessionView />`；`LookupSessionView` 改为一体式分段切换栏；`TriggerBadge` 统一浅色磨砂 `Extract` 样式。
  - `MainApp` 升级为 `56px` 单行顶栏、无边框毛玻璃面板与单容器分割线词库列表，并将工作台双栏断点调整为 `min-[820px]`，使默认 `920×680` 窗口左右均衡分布、`700×540` 最小窗口整洁单栏堆叠；词库换行领域标签改为柔和浅底圆角样式。
- **多尺寸浏览器视觉自检**：通过 Chrome DevTools 核验桌面端 `920×680`、`700×540`、浮标 `104×38` 及窄浮窗 `448px` / `360px`（`2x`），确认零文字截断与零横向溢出。

### `v0.2.1`（PR #14、PR #15 · 已发布）
- **修复浮标查完词后滞留屏幕的问题**：统一走 `hide_trigger_window()`，同步推进自动隐藏计时器代数并调用 Win32 `ShowWindow(SW_HIDE)` + Tauri `hide()`，覆盖点击浮标、弹窗打开/关闭、外部点击/滚轮、截图触发与 5 秒自动隐藏所有路径。
- **浮标改名为浅色极简「Extract」**：文案从「AI 查」改为 **`Extract`**（尺寸 `104×38`），改为磨砂白底 + 浅灰描边 + 柔和阴影风格，同步更新主界面提示文案与 Release 说明。
- **优化 Windows 本地 Ollama 延迟**：Rust HTTP 代理层自动把 `http://localhost` 改写为 `http://127.0.0.1`（避开 Windows IPv6 `::1` 回退产生的约 800–1000ms 等待），本地客户端开启 `tcp_nodelay(true)` 和 90 秒连接池复用；桌面版默认 Ollama 地址改为 `http://127.0.0.1:11434/v1`。

### `v0.2.0`（PR #13 · 已发布）
- **新增独立 Windows 桌面版（`apps/desktop/`，Tauri v2 + React 19 + Rust）**：
  - **全局划词浮标**：支持在 Chrome 自带高清 PDF、Adobe、Word、PPT、Zotero 等任意 Windows 应用中选中文字触发查词，自动备份/恢复剪贴板，自动跳过终端/命令行/资源管理器与自身窗口。
  - **全局快捷键**：`Alt+Q` 强制划词查词、`Alt+S` 框选截图调用 **Windows 内置离线 OCR**（无需下载大模型）。
  - **系统托盘与主工作台**：三页签（查词工作台 + 历史记录、631 词内置词库浏览器、设置），支持单实例、关闭最小化到托盘、开机自启与快捷键冲突提醒。
  - **代理与高分屏适配**：Rust 代理绕过 CORS 并对回环地址启用 `.no_proxy()`（开启 v2rayN / Clash 也能直连本地 Ollama）；根据 `GetDpiForMonitor` 动态缩放浮标与弹窗。
  - **CI 与自动发布**：新增 `.github/workflows/desktop-ci.yml`（Linux 测试 + `windows-latest` 实机编译），并在 `release.yml` 中增加 Windows `setup.exe` 安装包与 `portable.exe` 便携版上传。

### *(PR #12 · 已撤销关闭，未合并)*
- 曾尝试自动接管任意网页/本地 PDF 并替换为插件内置 PDF.js 阅读器；因放大清晰度不及 Chrome 原生黑灰阅读器，按产品反馈撤销关闭，改为做 Windows 桌面版保留原生高清体验。

### `v0.1.5`（PR #11 · 已发布）
- 新增 Google Drive / Adobe Acrobat 网页版一键「用 TSL-in-AI 论文阅读器打开」入口与浏览器右键菜单。
- 内置 PDF.js 阅读器升级为默认连续滚动（按需渲染 + 离屏回收）+ 单页切换 + 适宽（`适宽`）模式。

### `v0.1.4`（PR #10 · 已发布）
- 内置词库 **541 → 631**（+90）：新增第 8 个领域 `paper-metrics`（论文指标与实验方法）。
- 新增 `metricDirection` 指标方向标签（共 91 条标注 `↑ 越高越好` / `↓ 越低越好`），并在 `TermCard`、阅读器、选项页同步展示。
- 增强 `TermMatcher.lookupExact` 对 `@K` / `@threshold` 等指标写法的归一化查词。

### `v0.1.3`（PR #9 · 已发布）
- 内置词库 **362 → 541**（+179）：新增第 7 个领域 `infra-systems`（AI 推理与系统工程，含 vLLM 等）。
- 选项页新增可搜索、按领域筛选的内置词库浏览器（`#glossary`）。

### `v0.1.2`（PR #8 · 已发布）
- 优化复数与缩写的离线零延迟匹配，避免常见词误调 API。
- 升级新词解释卡片的 SSE 流式实时预览体验。

### `v0.1.1`（PR #6、PR #7 · 已发布）
- 默认 LLM 预设切换为本地 Ollama `qwen2.5:7b`，修复 MV3 请求头导致的 Ollama 403，新增「检测本地模型」与「测试连接」按钮。
- 修复 Service Worker 中 `globalThis.fetch` 绑定导致的 `Illegal invocation` 报错。

### `v0.1.0` / M1–M4（PR #1–#5 · 已发布）
- 搭建 Monorepo 架构（`packages/core`、`packages/ui`、`apps/extension`）及架构纯度测试。
- 完成 362 条首批 AI 词库（含视觉推理模型方向）、Aho-Corasick 单趟最长词组匹配器、SSE 流式翻译/精讲、PDF.js 文本层跨 Span 高亮与共享 `ReadingOverlay`。
- 建立 `.github/workflows/release.yml` 自动打包并发布 Chrome MV3 扩展压缩包。

---

## 3. 已敲定的产品原则与避坑备忘

1. **保留 Chrome 原生 PDF 高清体验**：不自动接管替换为 PDF.js 阅读器；桌面端阅读场景（Chrome 原生 PDF、Adobe、Word、PPT 等）统一由 Windows 桌面版承接。
2. **桌面版功能节奏**：一期聚焦最稳的「划词浮标 + `Alt+Q` + `Alt+S` 截图离线 OCR」；鼠标悬停取词（OCR）明确暂缓，避免延迟与误识别干扰。
3. **词库与架构红线**：
   - 内置 1029 条词库**只增不删、不覆盖旧词**；
   - `@tsl-in-ai/core` 必须保持零浏览器 / DOM / React / WXT / PDF.js 依赖；
   - `@tsl-in-ai/ui` 必须保持零 `wxt` / `chrome` 依赖（由 `architecturePurity.test.ts` 守护）。
4. **Windows 桌面版关键技术备忘**：
   - 浮标窗口显示使用 `SetWindowPos(..., SWP_NOACTIVATE)` + `ShowWindow(SW_SHOWNOACTIVATE)` + `WS_EX_TOOLWINDOW`（**不要**加 `WS_EX_NOACTIVATE`，否则 WebView2 会吞掉首次点击）；
   - 浮标隐藏必须统一调用 `hide_trigger_window()`，同步推进计时器代数并执行 Win32 `ShowWindow(SW_HIDE)` + Tauri `hide()`；
   - 浮标与弹窗尺寸/偏移需按 `GetDpiForMonitor` 做高分屏缩放；
   - 桌面端请求统一走 Rust HTTP 代理：回环地址自动 `.no_proxy()` 且 `localhost` → `127.0.0.1`（避免 v2rayN 拦截与 Windows IPv6 回退延迟）。
5. **发布约定**：PR 合并且确认后再推送带注释的 `v*` tag，由 GitHub Actions `.github/workflows/release.yml` 自动编译上传 Chrome 扩展 zip 与 Windows 双 `.exe`（若仅发桌面端，在 tag 注释中包含 `[desktop-only]` 即可跳过扩展 zip；因代理限制，不直接本地 `gh release upload`）。每次 Release 发布完成后需同步更新 `main` 上的 `docs/PROGRESS.md`；新对话在提议发版前应以 `git tag` / `gh release list` 为准进行核对。

---

## 4. 后续待办清单（Roadmap）

- [x] 打标发布 **`v0.2.1`** Release（PR #14、PR #15 已合并发布）
- [x] **桌面版与共享 UI 首轮视觉重设计**（PR #16：浅色画廊底 + 流动彩色数字符号背景、`@tsl-in-ai/ui` 核心浮窗排版升级、去嵌套边框与多视口自检）
- [x] 合并 PR #16 并打标发布 **`v0.2.2`** Release（含 `v0.1.6` 扩展包与 Windows 双 `.exe`）
- [x] **内置离线词库扩容 631 → 1029（+398 条）**（覆盖 2025–2026 前沿架构/Agent/安全/可解释性、推理系统/内核/量化、流与视频/3D/语音生成、具身与三维几何、RL/MARL、经典 ML/CV 及基准与统计指标）
- [x] 合并 PR #17 并打标发布 **`v0.2.3`** Release（含 `v0.1.7` 扩展包与 Windows 双 `.exe`）
- [x] 合并 PR #18 并打标发布 **`v0.2.4`** Release（含浮窗改词/OCR 纠偏、自动检查与软件内一键更新、扩展与截图框风格统一）
- [x] 合并 PR #19 并打标发布 **`v0.2.5`** 仅桌面端 Release（新增历史版本查看与软件内一键安全回退，扩展保持 `v0.1.8`）
- [ ] 结合日常读论文反馈持续微调划词触发、截图 OCR 与多模型切换体验（含轻量化本地模型 / 云端快模型引导）
- [ ] （暂缓 / 可选）鼠标悬停感应查词（`Alt` 悬停局部截图 OCR）
