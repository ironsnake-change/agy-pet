# Antigravity Desktop Pet (`agy-pet`)

**English** | [简体中文](README.zh-CN.md)

> **Platform Support**: Primary support for **Windows 10 / 11** (native click-through overlay, borderless fullscreen keep-on-top, Win32 foreground focus & auto-dismiss). macOS / Linux are experimental.

A minimalist, cool-toned customizable desktop companion plugin for **Antigravity**. It embeds directly inside Antigravity via an **MCP App** sidebar panel (`Pet`) and drives a lightweight transparent desktop overlay that reacts to every project lifecycle event with stacked Antigravity-styled status bubbles.

---

## Features

- **100% Custom Pet (Zero Default Pet)**: Ships with no built-in default pet. Import a single image/animation (`PNG`, `GIF`, `WebP`, `APNG`, `SVG`), a folder of state images, a sprite sheet + `pet.json`, a multi-layer `live2d-lite` pack, or a portable `.agypet` archive right inside Antigravity.
- **Built-in Antigravity MCP App**: Once enabled, **`Pet`** appears natively in Antigravity's left sidebar and side-pane `+` menu — manage pets, resize, toggle privacy/sound/fullscreen behavior, and start/stop the desktop overlay without external scripts.
- **Full Lifecycle State Machine**: Hooks into `SessionStart`, `PreInvocation`, `PreToolUse`, `PostToolUse`, `PostInvocation`, and `Stop` with a 1.5s anti-thrashing debounce cooldown.
- **Antigravity-Styled Stacked Bubbles**:
  - Top bar displays the active project / conversation title (synced with `ConversationService`); bottom bar displays the latest model response from `transcript.jsonl` with strict ellipsis truncation.
  - Hidden completely when no project is active.
  - Completed projects display a sage-green checkmark on the right; hovering reveals a top-left `x` dismiss button and a **Focus** button that brings Antigravity to the foreground.
  - One latest bubble per project. The project ID takes precedence over normalized workspace roots and the root conversation. Dismissing it does not uncover older errors. Independent projects still stack.
  - On Windows, Focus targets the originating app (AGY Lab or Antigravity) and uses UI Automation to locate the conversation. A missing sidebar entry, ambiguous windows or denied focus can prevent a direct jump. Unconfirmed jumps keep the bubble and show feedback, without launching the other app.
- **Flexible Resizing & Controls**:
  - `Ctrl + Mouse Wheel` over the pet for continuous scaling (`40%`–`250%`), explicit corner-drag Resize Mode via right-click menu, or slider/presets in Pet Studio.
  - `Alt+Shift+P` global show/hide hotkey, privacy mode, optional subtle completion chime, and independent **Keep Above Borderless/Fullscreen** vs **Auto-Hide on Fullscreen** toggles.
- **Local-First & Secure**: Runtime data and caches stay inside the repository's `data/` and `.cache/` directories; local HTTP IPC (`127.0.0.1`) uses a per-session random `X-Agy-Pet-Token` and automatic dynamic port fallback on conflict.

---

## Quick Start (Windows)

Prerequisites: **Node.js 20+** and **Antigravity**.

### Option A: One-Line Install (Recommended)

Run in PowerShell (auto-downloads, installs dependencies & Electron binary, builds the MCP App, and registers the plugin inside Antigravity):

```powershell
# Default install directory (%LOCALAPPDATA%\agy-pet)
irm https://raw.githubusercontent.com/ironsnake-change/agy-pet/main/scripts/remote-install.ps1 | iex

# Or specify a custom drive/directory (keeps C: drive clean)
$env:AGY_PET_INSTALL_DIR="D:\Apps\agy-pet"; irm https://raw.githubusercontent.com/ironsnake-change/agy-pet/main/scripts/remote-install.ps1 | iex
```

### Option B: Ask Antigravity Directly

Paste into Antigravity chat:

> Clone `https://github.com/ironsnake-change/agy-pet` into `D:\Apps\agy-pet` and run `npm run setup` to install the built-in pet plugin.

### Option C: Manual Clone

```powershell
git clone https://github.com/ironsnake-change/agy-pet.git
cd agy-pet
npm run setup
```

Then open **Antigravity -> Customizations -> Plugins** and enable **`agy-pet`** (if already enabled, toggle off and back on once or restart Antigravity so the MCP server loads). Open **`Pet`** from the left sidebar or side-pane `+` menu and drag in your custom pet assets — or test immediately with the included CC0 example folder [`examples/minimal-orb/`](examples/minimal-orb/).

---

## Custom Pet Pack Format (`pet.json`)

You can import raw state-named images (e.g. `idle.gif`, `working.webp`, `done.png`, `error.gif`) directly — `PetManager` will auto-generate `pet.json` — or author a manifest for full control:

```json
{
  "schemaVersion": 1,
  "id": "my-pet",
  "name": "My Pet",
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

### Supported Renderers
- `"frames"` (default): Static images or animated GIF/WebP/APNG/SVG per state with graceful fallback chain.
- `"spritesheet"`: Horizontal frame strip (`spriteSheet: { frameWidth, frameHeight, fps, pixelated }` + per-state `frames`).
- `"live2d-lite"`: Multi-layer rigid body + independent back-hair silk ribbons (`hair_left_outer`, `hair_left_lower`, `hair_right_outer`, `hair_right_lower`), secondary-motion dangling charms (`charm_1`, `charm_2`), natural blinking (`blink_half`, `blink_closed`), and grounded contact shadow.

---

## Configuration (`data/config.json`)

All settings are persisted in `data/config.json` (gitignored):

| Key | Default | Description |
| :--- | :--- | :--- |
| `activePetId` | `null` | Currently active custom pet ID (`null` on fresh install) |
| `scale` | `1.0` | Pet display scale (`0.4` – `2.5`) |
| `bubble.maxWidthPx` | `280` | Max bubble width in px |
| `bubble.maxLines` | `2` | Max response preview lines before ellipsis |
| `bubble.privacyMode` | `false` | Hide response body and show project name + status only |
| `bubble.autoDismissOnFocus` | `true` | Dismiss only the completed bubble matching the verified foreground conversation |
| `bubble.stripPrefixPatterns` | `[]` | Optional array of regex strings stripped from leading response lines |
| `behavior.keepAboveFullscreen` | `false` | Keep pet pinned above borderless fullscreen games/videos |
| `behavior.hideOnFullscreen` | `true` | Automatically hide pet when a fullscreen app is active |
| `behavior.soundEnabled` | `false` | Subtle WebAudio completion chime |
| `hotkeyToggle` | `"Alt+Shift+P"` | Global visibility toggle shortcut |

---

## Scripts & Verification

```powershell
npm run setup          # Full first-time install + build + plugin registration
npm run build          # Rebuild built-in MCP App single-file studio.html
npm run install-plugin # Re-sync plugin manifest into ~/.gemini/config/plugins/agy-pet
npm start              # Manually launch the desktop overlay (also via start-pet.bat)
npm test               # Run unit tests
npm run test:e2e       # Run end-to-end hook, auth, and dynamic-port tests
npm run test:electron  # Isolated Electron window: drag, blur, sprites and mid-click updates
```

---

## FAQ

- **I don't see `Pet` in Antigravity after `npm run setup`**: Open Customizations -> Plugins -> `agy-pet`, toggle it off and back on (or restart Antigravity) so the MCP server registers its sidebar entrypoints.
- **Fullscreen games cover the pet**: Enable **Keep Above Borderless/Fullscreen** in `Pet -> Behavior & Privacy` and set the game display mode to **Borderless Windowed** (exclusive hardware D3D fullscreen takes over the OS compositor on Windows).
- **Where are my imported pets stored?**: Inside `<repo>/data/pets/` (excluded by `.gitignore`).

## License

[MIT](LICENSE)
