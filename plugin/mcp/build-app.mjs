/**
 * Bundles plugin/mcp/app-src/studio.mjs + cool minimalist CSS into a single
 * self-contained HTML file (plugin/mcp/dist/studio.html) compliant with
 * Antigravity MCP App strict CSP.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OVERLAY_DIR = path.resolve(__dirname, "..", "..", "overlay");
const require = createRequire(path.join(OVERLAY_DIR, "package.json"));
const esbuild = require("esbuild");

const outDir = path.join(__dirname, "dist");
fs.mkdirSync(outDir, { recursive: true });

const built = await esbuild.build({
  entryPoints: [path.join(__dirname, "app-src", "studio.mjs")],
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: ["es2022"],
  nodePaths: [path.join(OVERLAY_DIR, "node_modules")],
  write: false
});

const jsCode = built.outputFiles[0].text;

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Pet</title>
<style>
  :root {
    --bg-canvas: var(--color-background-primary, #0a0c0f);
    --bg-surface: var(--color-background-secondary, #101318);
    --bg-elevated: var(--color-background-tertiary, #171b22);
    --border-hairline: var(--color-border-primary, rgba(216, 226, 238, 0.09));
    --border-strong: var(--color-border-secondary, rgba(216, 226, 238, 0.16));
    --text-primary: var(--color-text-primary, #e6ebf2);
    --text-secondary: var(--color-text-secondary, #8893a4);
    --text-muted: var(--color-text-tertiary, #535e6e);
    --accent-ice: #8cb4d8;
    --accent-ice-soft: rgba(140, 180, 216, 0.12);
    --state-done: #6eb59a;
    --state-error: #c77878;
    --font-sans: var(--font-sans, "Inter", "Segoe UI", "Microsoft YaHei UI", sans-serif);
    --font-mono: "JetBrains Mono", "Cascadia Code", Consolas, monospace;
  }

  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    height: 100%;
    background: var(--bg-canvas);
    color: var(--text-primary);
    font-family: var(--font-sans);
    -webkit-font-smoothing: antialiased;
    font-size: 12.5px;
  }

  .wrap {
    max-width: 680px;
    margin: 0 auto;
    padding: 18px 20px 28px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--border-hairline);
    gap: 12px;
  }

  .title-group {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }

  .title {
    font-size: 14px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }

  .ver {
    font-size: 11px;
    font-family: var(--font-mono);
    color: var(--text-muted);
  }

  .overlay-ctrl {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 11.5px;
    color: var(--text-secondary);
  }

  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--text-muted);
  }

  .dot.on {
    background: var(--state-done);
  }

  .tabs {
    display: inline-flex;
    gap: 2px;
    padding: 3px;
    border-radius: 7px;
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    align-self: flex-start;
  }

  .tab-btn {
    padding: 5px 12px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: color 120ms ease, background-color 120ms ease;
  }

  .tab-btn:hover { color: var(--text-primary); }
  .tab-btn.active { background: var(--bg-elevated); color: var(--text-primary); }

  .notice {
    display: none;
    padding: 8px 12px;
    border-radius: 6px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    color: var(--text-primary);
    font-size: 12px;
  }
  .notice.visible { display: block; }

  .pane { display: none; flex-direction: column; gap: 16px; }
  .pane.active { display: flex; }

  .dropzone {
    border: 1px solid var(--border-hairline);
    border-radius: 8px;
    background: var(--bg-surface);
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    transition: border-color 140ms ease, background-color 140ms ease;
  }

  .dropzone.drag-over {
    border-color: var(--accent-ice);
    background: var(--accent-ice-soft);
  }

  .drop-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  .drop-title { font-size: 12.5px; font-weight: 500; }
  .drop-hint { font-size: 11.5px; color: var(--text-muted); margin-top: 2px; }

  .upload-row {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .text-input {
    flex: 1;
    min-width: 120px;
    padding: 6px 10px;
    border-radius: 6px;
    border: 1px solid var(--border-hairline);
    background: var(--bg-canvas);
    color: var(--text-primary);
    font-size: 12px;
    outline: none;
  }

  .text-input:focus { border-color: var(--accent-ice); }

  .btn {
    padding: 6px 11px;
    border-radius: 6px;
    border: 1px solid var(--border-hairline);
    background: var(--bg-elevated);
    color: var(--text-primary);
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    transition: border-color 120ms ease, background-color 120ms ease, color 120ms ease;
  }

  .btn:hover { border-color: var(--border-strong); }

  .btn-solid {
    background: var(--text-primary);
    border-color: var(--text-primary);
    color: var(--bg-canvas);
  }

  .btn-danger:hover {
    border-color: rgba(199, 120, 120, 0.45);
    color: var(--state-error);
  }

  .pet-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(148px, 1fr));
    gap: 10px;
  }

  .empty-box {
    grid-column: 1 / -1;
    padding: 28px 16px;
    text-align: center;
    border-radius: 8px;
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    color: var(--text-muted);
    font-size: 12px;
  }

  .pet-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-radius: 8px;
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
  }

  .pet-card.active { border-color: var(--accent-ice); }

  .pet-thumb {
    height: 76px;
    border-radius: 6px;
    background: var(--bg-canvas);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }

  .pet-thumb img { max-width: 68px; max-height: 68px; object-fit: contain; }
  .pet-name { font-size: 12px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pet-meta { font-size: 10.5px; font-family: var(--font-mono); color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pet-actions { display: flex; gap: 5px; }
  .pet-actions .btn { flex: 1; padding: 4px 6px; font-size: 11px; }

  .rows { display: flex; flex-direction: column; }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding: 12px 0;
    border-bottom: 1px solid var(--border-hairline);
  }
  .row:last-child { border-bottom: none; }
  .row-label { font-size: 12.5px; font-weight: 500; }
  .row-desc { font-size: 11px; color: var(--text-muted); margin-top: 2px; }

  .range-box { display: flex; align-items: center; gap: 8px; }
  .range-box input[type="range"] { width: 120px; accent-color: var(--accent-ice); }
  .mono { font-family: var(--font-mono); font-size: 11.5px; color: var(--text-secondary); min-width: 40px; text-align: right; }

  .switch { position: relative; width: 34px; height: 19px; flex-shrink: 0; }
  .switch input { opacity: 0; width: 0; height: 0; }
  .slider {
    position: absolute; inset: 0; border-radius: 999px;
    background: var(--bg-elevated); border: 1px solid var(--border-hairline);
    cursor: pointer; transition: border-color 130ms ease, background-color 130ms ease;
  }
  .slider::before {
    content: ""; position: absolute; left: 2px; top: 2px;
    width: 13px; height: 13px; border-radius: 50%;
    background: var(--text-secondary); transition: transform 130ms ease, background-color 130ms ease;
  }
  .switch input:checked + .slider { background: var(--accent-ice-soft); border-color: var(--accent-ice); }
  .switch input:checked + .slider::before { transform: translateX(15px); background: var(--accent-ice); }
</style>
</head>
<body>
  <div class="wrap">
    <header class="header">
      <div class="title-group">
        <span class="title">Pet</span>
        <span class="ver">v2</span>
      </div>
      <div class="overlay-ctrl">
        <span id="overlay-dot" class="dot"></span>
        <span id="overlay-label">桌面悬浮</span>
        <button id="btn-toggle-overlay" class="btn">启动</button>
      </div>
    </header>

    <nav class="tabs">
      <button class="tab-btn active" data-tab="pets">宠物</button>
      <button class="tab-btn" data-tab="size">尺寸与气泡</button>
      <button class="tab-btn" data-tab="behavior">行为与隐私</button>
    </nav>

    <div id="notice" class="notice"></div>

    <section id="pane-pets" class="pane active">
      <div id="dropzone" class="dropzone">
        <div class="drop-top">
          <div>
            <div class="drop-title">添加自定义宠物</div>
            <div class="drop-hint">无默认宠物。支持多选状态图（如 idle.gif / working.gif / done.png）或 .agypet 包</div>
          </div>
        </div>
        <div class="upload-row">
          <input id="pet-name-input" class="text-input" type="text" placeholder="宠物名称（可选）" />
          <input id="file-input" type="file" multiple accept=".png,.gif,.webp,.apng,.jpg,.jpeg,.svg,.agypet,.zip" style="display:none" />
          <button id="btn-pick-files" class="btn btn-solid">选择文件 / 拖入</button>
        </div>
      </div>

      <div id="pet-grid" class="pet-grid"></div>
    </section>

    <section id="pane-size" class="pane">
      <div class="rows">
        <div class="row">
          <div>
            <div class="row-label">宠物缩放</div>
            <div class="row-desc">桌面端也可按住 Ctrl + 滚轮缩放</div>
          </div>
          <div class="range-box">
            <input id="input-scale" type="range" min="0.4" max="2.5" step="0.05" value="1.0" />
            <span id="val-scale" class="mono">100%</span>
          </div>
        </div>
        <div class="row">
          <div class="row-label">预设比例</div>
          <div style="display:flex;gap:6px;">
            <button class="btn preset-scale" data-scale="0.7">70%</button>
            <button class="btn preset-scale" data-scale="1.0">100%</button>
            <button class="btn preset-scale" data-scale="1.45">145%</button>
          </div>
        </div>
        <div class="row">
          <div>
            <div class="row-label">气泡最大宽度</div>
            <div class="row-desc">防止过宽遮挡视野</div>
          </div>
          <div class="range-box">
            <input id="input-bubble-width" type="range" min="200" max="360" step="10" value="268" />
            <span id="val-bubble-width" class="mono">268px</span>
          </div>
        </div>
        <div class="row">
          <div>
            <div class="row-label">回复预览行数</div>
            <div class="row-desc">超出部分自动使用省略号</div>
          </div>
          <div class="range-box">
            <input id="input-bubble-lines" type="range" min="1" max="4" step="1" value="2" />
            <span id="val-bubble-lines" class="mono">2</span>
          </div>
        </div>
      </div>
    </section>

    <section id="pane-behavior" class="pane">
      <div class="rows">
        <div class="row">
          <div>
            <div class="row-label">隐私模式</div>
            <div class="row-desc">仅显示项目名称与状态，隐藏回复正文</div>
          </div>
          <label class="switch"><input id="toggle-privacy" type="checkbox" /><span class="slider"></span></label>
        </div>
        <div class="row">
          <div>
            <div class="row-label">无边框 / 全屏保留宠物置顶</div>
            <div class="row-desc">在无边框全屏游戏、全屏视频或演示窗口上方持续保留并置顶宠物</div>
          </div>
          <label class="switch"><input id="toggle-keep-fullscreen" type="checkbox" /><span class="slider"></span></label>
        </div>
        <div class="row">
          <div>
            <div class="row-label">全屏自动隐藏</div>
            <div class="row-desc">全屏应用运行时自动隐藏宠物与气泡</div>
          </div>
          <label class="switch"><input id="toggle-fullscreen" type="checkbox" /><span class="slider"></span></label>
        </div>
        <div class="row">
          <div>
            <div class="row-label">完成提示音</div>
            <div class="row-desc">项目完成时播放轻提示音</div>
          </div>
          <label class="switch"><input id="toggle-sound" type="checkbox" /><span class="slider"></span></label>
        </div>
        <div class="row">
          <div>
            <div class="row-label">直达后自动收起已完成气泡</div>
            <div class="row-desc">点击气泡切换至 Antigravity 后自动消掉已完成卡片</div>
          </div>
          <label class="switch"><input id="toggle-autodismiss" type="checkbox" /><span class="slider"></span></label>
        </div>
        <div class="row">
          <div>
            <div class="row-label">边缘磁吸</div>
            <div class="row-desc">拖拽靠近屏幕边缘时轻度吸附</div>
          </div>
          <label class="switch"><input id="toggle-snap" type="checkbox" /><span class="slider"></span></label>
        </div>
      </div>
    </section>
  </div>
  <script>${jsCode}</script>
</body>
</html>`;

fs.writeFileSync(path.join(outDir, "studio.html"), html, "utf8");
console.log(`Built ${path.join(outDir, "studio.html")} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
