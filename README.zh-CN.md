# Antigravity 桌面宠物插件（`agy-pet`）

[English](README.md) | **简体中文**

> **系统支持**：主要支持 **Windows 10 / 11**（含原生透明点击穿透、无边框全屏置顶保留、Win32 窗口唤起与切回自动消气泡）；macOS / Linux 目前处于实验阶段。

一款面向 **Antigravity** 的极简冷色调、完全可自定义的桌面伴生宠物插件。安装后通过原生 **MCP App** 直接内置在 Antigravity 侧边栏（`Pet`）中，并驱动轻量级透明桌面悬浮窗，根据各项目的实时运行阶段展示动作与堆叠状态气泡。

---

## 核心特性

- **完全自定义，无默认宠物**：内置零默认宠物。直接在 Antigravity 面板拖入单张图片/动图（`PNG` / `GIF` / `WebP` / `APNG` / `SVG`）、状态图文件夹、Sprite Sheet + `pet.json`、多层 `live2d-lite` 宠物包或可分享的 `.agypet` 归档包即可启用。
- **内置 Antigravity 原生面板（MCP App）**：启用插件后，**`Pet`** 自动出现在 Antigravity 左侧全局栏与右侧边栏 `+` 菜单中，无需外部脚本即可管理宠物、调节尺寸、切换隐私/提示音/全屏行为并一键启停桌面悬浮窗。
- **全生命周期动作状态机**：接入 `SessionStart`、`PreInvocation`、`PreToolUse`、`PostToolUse`、`PostInvocation`、`Stop` 六大原生钩子，内置 `1.5s` 状态防抖冷却，杜绝工具密集调用时的动作抽搐。
- **Antigravity 风格堆叠状态气泡**：
  - 上栏显示当前项目或会话标题（与 `ConversationService` 实时同步），下栏展示从 `transcript.jsonl` 增量提取的模型最新回复，超长自动以省略号截断，不遮挡视野。
  - 无活跃或未检看项目时气泡完全隐藏。
  - 项目完成后气泡右侧弹出冷雾绿对勾提示；鼠标悬停时左上角浮现 `x` 关闭按钮，右侧浮现「直达」按钮一键将 Antigravity 切至最上层。
  - 每个项目只显示最新进展，旧错误不会因关闭新气泡而重新出现。优先按项目 ID 合并，无 ID 时按完整工作区路径集合或根会话区分。不同项目仍独立堆叠。
  - Windows「直达」只选择事件来源应用（AGY Lab 或 Antigravity），优先通过系统辅助功能定位会话。目标不在侧栏、窗口不唯一或系统拒绝切换时，可能只能唤起应用；无法确认目标会话时保留气泡并提示，不会跨应用启动。
- **灵活缩放与桌面控制**：
  - 鼠标悬停宠物按 `Ctrl + 滚轮` 无级缩放（`40%`–`250%`），右键进入「调整宠物大小」拖拽角标，或在内置面板使用滑块与预设。
  - 支持全局显隐热键 `Alt+Shift+P`、隐私模式（隐藏回复正文）、可选完成轻提示音，以及独立的**「无边框 / 全屏保留宠物置顶」**与**「全屏应用时自动隐藏」**开关。
- **本地隔离与安全通信**：依赖缓存、用户配置与宠物素材全部隔离在仓库 `data/` 与 `.cache/` 内，不挤占系统盘；本地 `127.0.0.1` HTTP 接口启用每次启动随机生成的 `X-Agy-Pet-Token` 鉴权与端口冲突自动回退机制。

---

## 快速开始（Windows）

前置要求：**Node.js 20+** 与 **Antigravity**。

### 方式 A：PowerShell 一行远端安装（推荐）

自动拉取仓库、安装依赖、补齐 Electron 二进制、构建内置 MCP App 并注册插件到 Antigravity：

```powershell
# 默认安装到 %LOCALAPPDATA%\agy-pet
irm https://raw.githubusercontent.com/ironsnake-change/agy-pet/main/scripts/remote-install.ps1 | iex

# 指定安装到其他盘符（避免占用 C 盘空间）
$env:AGY_PET_INSTALL_DIR="D:\Apps\agy-pet"; irm https://raw.githubusercontent.com/ironsnake-change/agy-pet/main/scripts/remote-install.ps1 | iex
```

### 方式 B：直接对 Antigravity 说一句话

在 Antigravity 对话框粘贴以下指令即可由 Agent 自动完成安装：

> 请将 `https://github.com/ironsnake-change/agy-pet` 克隆到 `D:\Apps\agy-pet` 并执行 `npm run setup` 完成内置宠物插件安装。

### 方式 C：手动克隆安装

```powershell
git clone https://github.com/ironsnake-change/agy-pet.git
cd agy-pet
npm run setup
```

安装完成后，在 **Antigravity -> Customizations -> Plugins** 中确认 **`agy-pet`** 处于开启状态（若此前已开启，关闭再重新打开一次或重启 Antigravity 以加载 MCP 服务）。随后点击左侧栏或右侧边栏 `+` 菜单中的 **`Pet`** 即可拖入自定义宠物；也可先导入仓库自带的 CC0 示例包 [`examples/minimal-orb/`](examples/minimal-orb/) 体验。

---

## 自定义宠物包规范（`pet.json`）

直接拖入按状态命名的图片/动图（如 `idle.gif`、`working.webp`、`done.png`、`error.gif`）时，插件会自动推断状态并生成 `pet.json`；也可以手写清单进行精细控制：

```json
{
  "schemaVersion": 1,
  "id": "my-pet",
  "name": "我的宠物",
  "renderer": "frames",
  "pixelated": false,
  "baseSize": { "width": 128, "height": 128 },
  "bubbleAnchor": { "offsetX": 0, "offsetY": -6 },
  "states": {
    "idle": { "src": "assets/idle.webp", "loop": true },
    "working": { "src": "assets/working.webp", "loop": true },
    "thinking": { "src": "assets/thinking.webp", "loop": true },
    "reading": { "src": "assets/reading.webp", "loop": true },
    "waiting_approval": { "src": "assets/waiting.webp", "loop": true },
    "done": { "src": "assets/done.webp", "loop": false, "durationMs": 2500 },
    "error": { "src": "assets/error.webp", "loop": false, "durationMs": 2500 },
    "sleep": { "src": "assets/sleep.webp", "loop": true }
  }
}
```

### 支持的 3 种渲染模式
- `"frames"`（默认）：每个状态对应静态图或 `GIF / WebP / APNG / SVG`，缺失状态自动沿回落链平滑兼容。
- `"spritesheet"`：水平序列帧精灵图（需配置 `spriteSheet: { frameWidth, frameHeight, fps, pixelated }` 及各状态的 `frames` 帧数）。
- `"live2d-lite"`：多层精拆模式——刚体前景主体（裙摆零形变）+ 4 缕独立后发轻拂飘带（`hair_left_outer`、`hair_left_lower`、`hair_right_outer`、`hair_right_lower`）+ 二次物理垂饰摆动（`charm_1`、`charm_2`）+ 自然眨眼（`blink_half`、`blink_closed`）+ 脚底地面接触影。

---

## 配置项说明（`data/config.json`）

所有本地配置均持久化在 `data/config.json`（已被 `.gitignore` 忽略）：

| 配置项 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `activePetId` | `null` | 当前启用的自定义宠物 ID（首次安装为 `null`） |
| `scale` | `1.0` | 宠物缩放比例（`0.4` – `2.5`） |
| `bubble.maxWidthPx` | `280` | 气泡最大宽度（px） |
| `bubble.maxLines` | `2` | 回复预览最大行数，超出自动省略号截断 |
| `bubble.privacyMode` | `false` | 隐私模式：隐藏回复正文，仅显示项目名与状态 |
| `bubble.autoDismissOnFocus` | `true` | 确认目标会话位于前台后，自动收起对应的完成气泡 |
| `bubble.stripPrefixPatterns` | `[]` | 可选正则数组，用于过滤回复开头的固定前缀文本 |
| `behavior.keepAboveFullscreen` | `false` | 在无边框全屏游戏、全屏视频或演示窗口上方保留宠物置顶 |
| `behavior.hideOnFullscreen` | `true` | 检测到全屏应用时自动隐藏宠物与气泡 |
| `behavior.soundEnabled` | `false` | 项目完成时播放轻柔 WebAudio 提示音 |
| `hotkeyToggle` | `"Alt+Shift+P"` | 全局显隐快捷键 |

---

## 常用脚本与测试

```powershell
npm run setup          # 一键初始化（安装依赖 + 补齐 Electron + 构建 MCP App + 安装插件）
npm run build          # 重新打包内置 MCP App 单文件 studio.html
npm run install-plugin # 重新同步插件清单到 ~/.gemini/config/plugins/agy-pet
npm start              # 手动启动桌面悬浮窗（亦可双击 start-pet.bat）
npm test               # 运行单元测试
npm run test:e2e       # 运行端到端钩子、Token 鉴权与动态端口测试
npm run test:electron  # 用隔离的 Electron 窗口测试拖动、失焦、精灵图与点击期间刷新
```

---

## 常见问题（FAQ）

- **执行完 `npm run setup` 后在 Antigravity 里没看到 `Pet` 入口**：前往 Customizations -> Plugins -> `agy-pet`，将插件关闭再重新打开（或重启一次 Antigravity）即可加载内置面板。
- **全屏游戏把宠物遮住了**：在 `Pet -> 行为与隐私` 中开启**「无边框 / 全屏保留宠物置顶」**，并将游戏显示模式设为**无边框窗口（Borderless Windowed）**（Windows 硬件独占全屏会由显卡驱动接管桌面合成层）。
- **导入的自定义宠物保存在哪？**：统一保存在 `<仓库目录>/data/pets/` 下，不会提交到 Git，也不会占用系统盘空间。

## 开源协议

[MIT](LICENSE)
