// Webview of the Script Explorer (HTML + CSS + JS). Colors come from the VS Code theme variables.
// NOTE: the CSS/JS below are plain strings: no backticks, no dollar-brace and no backslashes inside them.
// NOTE: the CSP blocks style="" attributes in the HTML: use classes (or SVG attributes) there. Setting element.style from JS is fine.

export const BODY = `
<div class="header">
  <div class="hleft">
    <svg class="brand-ico" width="24" height="24" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 1.5h6l3 3v10h-9z"/><path d="M9.5 1.5v3h3"/><path d="M6.5 8L5 9.5 6.5 11M9.5 8L11 9.5 9.5 11"/></svg>
    <h1>Script Explorer</h1>
    <div class="conn" id="sub"></div>
  </div>
  <div class="hactions">
    <button id="reload" class="btn-refresh" title="Reset and reload the panel">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8a5.5 5.5 0 1 1-1.7-4"/><path d="M13.5 2.5v3h-3"/></svg>
      <span>Reload</span>
    </button>
    <button id="change" class="btn-refresh" title="Use another connection">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5.5h10.5"/><path d="M10 3l2.5 2.5L10 8"/><path d="M14 10.5H3.5"/><path d="M6 8l-2.5 2.5L6 13"/></svg>
      <span>Change Connection</span>
    </button>
  </div>
</div>
<div class="tabs" id="tabs"></div>
<div id="msg" class="msg"></div>
<div id="loadline" class="loadline"></div>
<div id="view"></div>
<div id="dbpop" class="dbpop"></div>
<div id="modal"><div class="mbox" id="mbox"></div></div>
<div id="overlay"><div class="obox" id="obox"></div></div>`;

export const CSS = `
* { box-sizing: border-box; }
body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); background: var(--vscode-editor-background); margin: 0; padding: 24px 30px 52px; }
.header { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; margin-bottom: 14px; }
.hleft { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.hactions { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.brand-ico { color: var(--vscode-charts-blue, #3794ff); flex: 0 0 auto; }
h1 { font-size: 1.75em; font-weight: 600; letter-spacing: -0.015em; margin: 0; line-height: 1.2; }
.conn { display: inline-flex; align-items: center; gap: 8px; padding: 5px 13px; font-size: 0.94em; font-weight: 500; border-radius: 999px; color: var(--vscode-foreground); background: color-mix(in srgb, var(--pill, #8b7cf6) 16%, transparent); border: 1px solid color-mix(in srgb, var(--pill, #8b7cf6) 45%, transparent); }
.conn::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--pill, #8b7cf6); }
.btn-refresh { display: inline-flex; align-items: center; gap: 7px; padding: 7px 12px; font-size: 0.96em; font-weight: 500; color: var(--vscode-descriptionForeground); background: none; border: 1px solid transparent; border-radius: 8px; cursor: pointer; }
.btn-refresh:hover:enabled { color: var(--vscode-foreground); background: var(--vscode-toolbar-hoverBackground, var(--vscode-list-hoverBackground)); border-color: var(--vscode-panel-border); }
.spinner { width: 34px; height: 34px; box-sizing: border-box; border-radius: 50%; border: 3px solid color-mix(in srgb, var(--vscode-foreground) 15%, transparent); border-top-color: var(--vscode-progressBar-background, var(--vscode-focusBorder)); animation: spin 0.8s linear infinite; }
.spinner.sm { width: 14px; height: 14px; border-width: 2px; display: inline-block; vertical-align: middle; }
@keyframes spin { to { transform: rotate(360deg); } }
.hint, .dim { color: var(--vscode-descriptionForeground); }
.msg { margin-bottom: 10px; display: none; }
.msg.err, .msg.warn { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 14px; border-radius: 8px; }
.msg-x { background: none; border: none; color: inherit; cursor: pointer; font-size: 1.2em; line-height: 1; padding: 2px 6px; border-radius: 4px; opacity: 0.75; flex: 0 0 auto; }
.msg-x:hover { opacity: 1; background: color-mix(in srgb, currentColor 12%, transparent); }
.msg.err { color: var(--vscode-errorForeground, #f14c4c); background: color-mix(in srgb, var(--vscode-errorForeground, #f14c4c) 10%, transparent); border: 1px solid color-mix(in srgb, var(--vscode-errorForeground, #f14c4c) 30%, transparent); }
.msg.warn { color: var(--vscode-charts-yellow, #cca700); background: color-mix(in srgb, var(--vscode-charts-yellow, #cca700) 10%, transparent); border: 1px solid color-mix(in srgb, var(--vscode-charts-yellow, #cca700) 30%, transparent); }
.loadline { min-height: 20px; margin-bottom: 8px; color: var(--vscode-descriptionForeground); display: flex; align-items: center; gap: 8px; }
.loadline:empty { display: none; }

.tabs { display: inline-flex; margin: 2px 0 18px; border: 1px solid var(--vscode-panel-border); border-radius: 8px; overflow: hidden; background: color-mix(in srgb, var(--vscode-editor-foreground) 2%, var(--vscode-editor-background)); }
.tab { display: inline-flex; align-items: center; gap: 8px; padding: 8px 18px; color: var(--vscode-descriptionForeground); background: none; border: none; border-left: 1px solid var(--vscode-panel-border); cursor: pointer; font-size: 0.98em; font-weight: 500; }
.tab:first-child { border-left: none; }
.tab:hover { color: var(--vscode-foreground); background: var(--vscode-list-hoverBackground); }
.tab.on { color: var(--vscode-foreground); font-weight: 600; background: color-mix(in srgb, var(--vscode-focusBorder) 16%, transparent); }

input[type=text], input[type=number] { box-sizing: border-box; padding: 9px 12px; font-size: 1em; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); border-radius: 8px; }
input[type=text]:focus, input[type=number]:focus { outline: 1px solid var(--vscode-focusBorder); border-color: var(--vscode-focusBorder); }
input[type=checkbox] { accent-color: var(--vscode-focusBorder); }
.inp-wrap { position: relative; display: flex; align-items: center; width: 100%; }
.inp-ico { position: absolute; left: 11px; width: 16px; height: 16px; color: var(--vscode-descriptionForeground); pointer-events: none; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.inp-wrap input.inp-with-ico { width: 100%; padding: 9px 12px 9px 35px; min-height: 38px; font-size: 1.04em; }
.combo-wrap input.inp-with-ico { padding-right: 34px; }
.combo-btn { position: absolute; right: 5px; width: 26px; height: 26px; display: inline-flex; align-items: center; justify-content: center; padding: 0; color: var(--vscode-descriptionForeground); background: none; border: none; border-radius: 6px; cursor: pointer; }
.combo-btn:hover:enabled { color: var(--vscode-foreground); background: var(--vscode-list-hoverBackground); }
.combo-wrap.dis { opacity: 0.55; }
.combo-wrap.dis input, .combo-wrap.dis .combo-btn { cursor: not-allowed; }
.dbpop { display: none; position: fixed; z-index: 60; max-height: 260px; overflow-y: auto; padding: 4px; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-dropdown-foreground, var(--vscode-foreground)); background: var(--vscode-dropdown-background, var(--vscode-editorWidget-background, var(--vscode-editor-background))); border: 1px solid var(--vscode-focusBorder, var(--vscode-panel-border)); border-radius: 8px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28); }
.dbpop.show { display: block; }
.dbopt { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; border-radius: 6px; cursor: pointer; }
.dbopt .dbnm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dbopt:hover, .dbopt.hi { background: var(--vscode-list-hoverBackground); color: var(--vscode-foreground); }
.dbopt.cur { font-weight: 600; }
.dbopt.cur.hi { background: var(--vscode-list-activeSelectionBackground, color-mix(in srgb, var(--vscode-focusBorder) 28%, transparent)); color: var(--vscode-list-activeSelectionForeground, var(--vscode-foreground)); }
.dbopt.none { color: var(--vscode-descriptionForeground); cursor: default; justify-content: center; }
.dbopt.none:hover { background: none; }
.dbmark { font-weight: 700; color: var(--vscode-textLink-foreground, var(--vscode-focusBorder)); }

.row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-bottom: 12px; }
.grow { flex: 1; min-width: 200px; }
.w230 { width: 255px; flex: 0 0 auto; }
@media (max-width: 680px) { .w230 { width: 100%; } }

.bico { width: 15px; height: 15px; flex: 0 0 15px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 7px; padding: 8px 14px; min-height: 36px; color: var(--vscode-foreground); background: color-mix(in srgb, var(--vscode-editor-foreground) 3%, transparent); border: 1px solid var(--vscode-panel-border); border-radius: 8px; cursor: pointer; font-size: 0.96em; font-weight: 500; white-space: nowrap; }
.btn:hover:enabled { background: var(--vscode-list-hoverBackground); border-color: color-mix(in srgb, var(--vscode-foreground) 25%, var(--vscode-panel-border)); }
.btn:disabled { opacity: 0.42; cursor: not-allowed; }
.btn.pri { color: var(--vscode-button-foreground); background: var(--vscode-button-background); border-color: transparent; font-weight: 600; }
.btn.pri:hover:enabled { background: var(--vscode-button-hoverBackground); }
.btn.danger { color: var(--vscode-charts-red, #f14c4c); background: color-mix(in srgb, var(--vscode-charts-red, #f14c4c) 6%, transparent); border-color: color-mix(in srgb, var(--vscode-charts-red, #f14c4c) 55%, transparent); font-weight: 600; }
.btn.danger:hover:enabled { background: color-mix(in srgb, var(--vscode-charts-red, #f14c4c) 15%, transparent); }
.btn.ok { color: #ffffff; background: #2ea043; border-color: transparent; font-weight: 600; }
.btn.ok:hover:enabled { background: #26893a; }
.btn.on { color: var(--vscode-foreground); background: color-mix(in srgb, var(--vscode-focusBorder) 18%, transparent); border-color: var(--vscode-focusBorder); }
.btn.sm { padding: 4px 10px; min-height: 28px; font-size: 0.9em; border-radius: 6px; gap: 5px; }
button.link { padding: 0; font-family: inherit; font-size: inherit; line-height: inherit; display: inline-flex; align-items: center; color: var(--vscode-textLink-foreground); background: none; border: none; cursor: pointer; }
button.link:hover:enabled { text-decoration: underline; }
button.link:disabled { opacity: 0.45; cursor: not-allowed; }

.chips { display: flex; gap: 7px; flex-wrap: wrap; align-items: center; margin-bottom: 12px; }
.chip { display: inline-flex; align-items: center; gap: 5px; padding: 4px 13px; font-size: 0.92em; color: var(--vscode-descriptionForeground); background: color-mix(in srgb, var(--vscode-editor-foreground) 2%, transparent); border: 1px solid var(--vscode-panel-border); border-radius: 999px; cursor: pointer; }
.chip b { margin-left: 2px; color: var(--vscode-foreground); font-weight: 600; }
.chip:hover { background: var(--vscode-list-hoverBackground); color: var(--vscode-foreground); }
.chip.on { color: var(--vscode-foreground); background: color-mix(in srgb, var(--vscode-focusBorder) 18%, transparent); border-color: var(--vscode-focusBorder); font-weight: 500; }
.chip.sch input { margin: 0 2px 0 0; pointer-events: none; }
.lbl { font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; color: var(--vscode-descriptionForeground); margin-right: 2px; }
.chk { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; user-select: none; }
.bar { flex: 1; min-width: 120px; height: 6px; border-radius: 999px; background: color-mix(in srgb, var(--vscode-foreground) 12%, transparent); overflow: hidden; }
.bar i { display: block; height: 6px; border-radius: 999px; background: var(--vscode-progressBar-background, var(--vscode-focusBorder)); transition: width 0.15s ease; }

.card { border: 1px solid var(--vscode-panel-border); border-radius: 10px; overflow: hidden; background: color-mix(in srgb, var(--vscode-editor-foreground) 2%, var(--vscode-editor-background)); }
.split { display: grid; grid-template-columns: var(--split-w, minmax(300px, 355px)) 14px minmax(0, 1fr); gap: 2px; align-items: stretch; }
.split > .card { display: flex; flex-direction: column; min-width: 0; }
.split > .card .pager { margin-top: auto; }
.split-resizer { cursor: ew-resize; display: flex; align-items: center; justify-content: center; user-select: none; border-radius: 6px; }
.split-resizer span { width: 3px; height: 44px; border-radius: 999px; background: color-mix(in srgb, var(--vscode-foreground) 22%, transparent); transition: background 0.12s ease, height 0.12s ease; }
.split-resizer:hover span, body.resizing-x .split-resizer span { height: 72px; background: var(--vscode-focusBorder); }
body.resizing-x { user-select: none; cursor: ew-resize; }
@media (max-width: 820px) { .split { grid-template-columns: minmax(0, 1fr); gap: 16px; } .split-resizer { display: none; } }
.lhead { display: flex; align-items: center; gap: 8px; padding: 9px 12px; font-size: 0.92em; color: var(--vscode-foreground); background: color-mix(in srgb, var(--vscode-focusBorder) 12%, transparent); border-bottom: 1px solid var(--vscode-panel-border); }
.lhead .grow { min-width: 0; flex: 1; }
.lsel-wrap { background: color-mix(in srgb, var(--vscode-focusBorder) 5%, transparent); border-bottom: 2px solid var(--vscode-panel-border); }
.lsel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 12px; font-size: 0.76em; font-weight: 700; text-transform: uppercase; letter-spacing: 0.07em; color: var(--vscode-focusBorder); border-bottom: 1px solid color-mix(in srgb, var(--vscode-panel-border) 60%, transparent); }
.lsel-list { max-height: 170px; overflow-y: auto; }
.lfilt-head { padding: 5px 12px; font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; color: var(--vscode-descriptionForeground); background: color-mix(in srgb, var(--vscode-editor-foreground) 2%, transparent); border-bottom: 1px solid color-mix(in srgb, var(--vscode-panel-border) 60%, transparent); }
.item { display: flex; align-items: center; gap: 9px; padding: 8px 12px; border-top: 1px solid color-mix(in srgb, var(--vscode-panel-border) 60%, transparent); cursor: pointer; }
.item:first-of-type { border-top: none; }
.item:hover { background: var(--vscode-list-hoverBackground); }
.item.on { background: color-mix(in srgb, var(--vscode-focusBorder) 13%, transparent); }
.item input { pointer-events: none; margin: 0; }
.item .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }
.item .rm { opacity: 0.55; font-size: 1.05em; line-height: 1; padding: 0 2px; }
.item:hover .rm { opacity: 1; color: var(--vscode-errorForeground, #f14c4c); }
.empty { padding: 18px; color: var(--vscode-descriptionForeground); }
.empty-pane { padding: 42px 24px; text-align: center; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; min-height: 240px; }
.empty-pane .ep-ico { width: 32px; height: 32px; color: var(--vscode-descriptionForeground); opacity: 0.65; fill: none; stroke: currentColor; stroke-width: 1.3; stroke-linecap: round; stroke-linejoin: round; margin-bottom: 4px; }
.empty-pane .ep-ttl { font-weight: 600; font-size: 1.05em; color: var(--vscode-foreground); }
.empty-pane .ep-sub { color: var(--vscode-descriptionForeground); max-width: 420px; line-height: 1.45; }

.ico { width: 16px; height: 16px; flex: 0 0 16px; fill: none; stroke: currentColor; stroke-width: 1.45; stroke-linecap: round; stroke-linejoin: round; }
.ic-PROCEDURE { color: var(--vscode-charts-purple, #b180d7); }
.ic-FUNCTION { color: var(--vscode-charts-orange, #d18616); }
.ic-TABLE { color: var(--vscode-charts-blue, #3794ff); }
.ic-VIEW { color: var(--vscode-charts-green, #73c991); }
.ic-TRIGGER { color: var(--vscode-charts-yellow, #cca700); }
.ic-SYNONYM, .ic-SEQUENCE, .ic-TYPE, .ic-ASSEMBLY { color: var(--vscode-descriptionForeground); }
.ic-JOB { color: var(--vscode-charts-red, #f14c4c); }

.pane { min-width: 0; display: flex; flex-direction: column; }
.pane .empty-pane { flex: 1; }
.phead { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.phead .ttl { font-weight: 600; font-size: 1.06em; word-break: break-word; }
.phead .btns { margin-left: auto; display: flex; gap: 8px; flex-wrap: wrap; }
.opts { display: flex; gap: 18px; flex-wrap: wrap; margin-bottom: 10px; color: var(--vscode-descriptionForeground); font-size: 0.95em; }
pre.code { margin: 0; max-height: 60vh; overflow: auto; padding: 14px 16px; white-space: pre; line-height: 1.5; tab-size: 4; -moz-tab-size: 4; font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size); background: var(--vscode-textCodeBlock-background, var(--vscode-editor-background)); border: 1px solid var(--vscode-panel-border); border-radius: 10px; }
.code-box { position: relative; display: flex; flex-direction: column; border: 1px solid var(--vscode-panel-border); border-radius: 10px; overflow: hidden; background: var(--vscode-textCodeBlock-background, var(--vscode-editor-background)); }
.pv-loading { position: absolute; inset: 0; z-index: 5; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: var(--vscode-descriptionForeground); background: color-mix(in srgb, var(--vscode-editor-background) 78%, transparent); }
.code-box pre.code { border: none; border-radius: 0; max-height: none; min-height: 140px; box-sizing: border-box; }
.code-resizer { height: 11px; flex: 0 0 auto; cursor: ns-resize; display: flex; align-items: center; justify-content: center; background: color-mix(in srgb, var(--vscode-editor-foreground) 3%, transparent); border-top: 1px solid color-mix(in srgb, var(--vscode-panel-border) 65%, transparent); user-select: none; }
.code-resizer span { width: 40px; height: 3px; border-radius: 999px; background: color-mix(in srgb, var(--vscode-foreground) 26%, transparent); transition: background 0.12s ease, width 0.12s ease; }
.code-resizer:hover span, body.resizing .code-resizer span { width: 64px; background: var(--vscode-focusBorder); }
body.resizing { user-select: none; cursor: ns-resize; }
.bfind { display: flex; align-items: center; gap: 6px; padding: 6px 10px; background: color-mix(in srgb, var(--vscode-editor-foreground) 4%, var(--vscode-editor-background)); border-bottom: 1px solid var(--vscode-panel-border); }
.bfind input { flex: 1; min-width: 120px; padding: 5px 9px; font-size: 0.94em; border-radius: 6px; }
.bfind .cnt { min-width: 68px; text-align: right; font-size: 0.88em; color: var(--vscode-descriptionForeground); font-variant-numeric: tabular-nums; white-space: nowrap; }
.bfind .cnt.none { color: var(--vscode-errorForeground, #f14c4c); }
.bfind .fbtn { min-width: 26px; height: 26px; padding: 0 6px; display: inline-flex; align-items: center; justify-content: center; color: var(--vscode-foreground); background: none; border: 1px solid transparent; border-radius: 5px; cursor: pointer; font-size: 0.9em; font-weight: 600; }
.bfind .fbtn:hover:enabled { background: var(--vscode-list-hoverBackground); border-color: var(--vscode-panel-border); }
.bfind .fbtn.on { color: var(--vscode-foreground); background: color-mix(in srgb, var(--vscode-focusBorder) 22%, transparent); border-color: var(--vscode-focusBorder); }
.bfind .fbtn:disabled { opacity: 0.4; cursor: not-allowed; }
pre.code .k { color: var(--vscode-charts-blue, #569cd6); }
pre.code .s { color: var(--vscode-charts-orange, #ce9178); }
pre.code .c { color: var(--vscode-charts-green, #6a9955); }
mark { color: inherit; background: color-mix(in srgb, var(--vscode-charts-yellow, #cca700) 45%, transparent); border-radius: 3px; padding: 0 1px; }
mark.cur { background: color-mix(in srgb, var(--vscode-charts-orange, #d18616) 75%, transparent); outline: 1px solid var(--vscode-focusBorder); }
.note { margin-top: 10px; color: var(--vscode-descriptionForeground); font-size: 0.92em; }
.bfoot { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-top: 14px; padding-top: 12px; border-top: 1px solid color-mix(in srgb, var(--vscode-panel-border) 65%, transparent); }
.bfoot .btns { display: flex; gap: 10px; flex-wrap: wrap; }

.pager { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 10px 12px; border-top: 1px solid var(--vscode-panel-border); background: color-mix(in srgb, var(--vscode-editor-foreground) 1%, transparent); }
.pager button { min-width: 28px; padding: 4px 9px; color: var(--vscode-foreground); background: none; border: 1px solid var(--vscode-panel-border); border-radius: 6px; cursor: pointer; font-size: 0.92em; }
.pager button:hover:enabled { background: var(--vscode-list-hoverBackground); }
.pager button.on { background: color-mix(in srgb, var(--vscode-focusBorder) 22%, transparent); border-color: var(--vscode-focusBorder); font-weight: 600; }
.pager .gap { color: var(--vscode-descriptionForeground); }
.pager .info { color: var(--vscode-descriptionForeground); font-size: 0.9em; }
.pager .top { margin-left: auto; display: flex; align-items: center; gap: 7px; color: var(--vscode-descriptionForeground); font-size: 0.9em; }
.pager input.topin { width: 68px; padding: 4px 8px; font-size: 0.95em; text-align: center; border-radius: 6px; }

.endpoints { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: 12px; align-items: stretch; margin-bottom: 14px; }
.ep { padding: 12px 14px; border: 1px solid var(--vscode-panel-border); border-radius: 10px; background: color-mix(in srgb, var(--vscode-editor-foreground) 2%, var(--vscode-editor-background)); }
.ep.tgt { border-color: color-mix(in srgb, var(--vscode-focusBorder) 65%, transparent); }
.ep .lbl-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.ep .who { display: flex; align-items: center; gap: 8px; margin: 4px 0 10px; font-weight: 600; }
.ep .who::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--c, #8b7cf6); }
.who.c-src { --c: var(--pill, #8b7cf6); }
.who.c-tgt { --c: var(--tpill, var(--pill, #8b7cf6)); }
.arrow { align-self: center; color: var(--vscode-descriptionForeground); display: flex; align-items: center; justify-content: center; padding: 0 2px; }
@media (max-width: 760px) { .endpoints { grid-template-columns: minmax(0, 1fr); } .arrow { display: none; } }

table { border-collapse: collapse; width: 100%; }
table.grid thead th { text-align: left; padding: 11px 12px; font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; white-space: nowrap; color: var(--vscode-descriptionForeground); border-bottom: 1px solid var(--vscode-panel-border); }
table.grid td { padding: 9px 12px; border-top: 1px solid color-mix(in srgb, var(--vscode-panel-border) 60%, transparent); }
table.grid tbody tr:first-child td { border-top: none; }
table.grid tr.row-clk { cursor: pointer; }
table.grid tr.row-clk:hover td { background: var(--vscode-list-hoverBackground); }
table.grid tr.sel td { background: color-mix(in srgb, var(--vscode-focusBorder) 10%, transparent); }
table.grid td.n, table.grid th.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
table.grid td.ck, table.grid th.ck { width: 34px; text-align: center; }
table.grid td.ck input { margin: 0; cursor: pointer; }
table.grid td.ck input:disabled, table.grid td.bkcell input:disabled { cursor: not-allowed; opacity: 0.45; }
table.grid td.ck.dis, table.grid td.bkcell.dis { cursor: not-allowed; }
table.grid tr.row-clk td.ck input { pointer-events: none; }
table.grid td.nm { word-break: break-word; font-weight: 500; }
table.grid td.act { white-space: nowrap; text-align: right; }
.tcell { display: inline-flex; align-items: center; gap: 7px; }
.pill { display: inline-flex; align-items: center; gap: 6px; padding: 3px 11px; font-size: 0.86em; font-weight: 500; color: var(--c); background: color-mix(in srgb, var(--c) 14%, transparent); border-radius: 999px; white-space: nowrap; }
.pill::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--c); }
.s-diff { --c: var(--vscode-charts-yellow, #cca700); }
.s-src { --c: var(--vscode-charts-blue, #3794ff); }
.s-tgt { --c: var(--vscode-charts-red, #f14c4c); }
.s-same { --c: var(--vscode-charts-green, #73c991); }
.s-none { --c: var(--vscode-descriptionForeground, #8a8a8a); }
.w-both { --c: var(--vscode-charts-green, #73c991); }
.w-src { --c: var(--vscode-charts-blue, #3794ff); }
.w-tgt { --c: var(--vscode-charts-yellow, #cca700); }
.st-Failed { --c: var(--vscode-charts-red, #f14c4c); }
.st-Succeeded { --c: var(--vscode-charts-green, #73c991); }
.st-Running { --c: var(--vscode-charts-blue, #3794ff); }
.st-Retry, .st-Canceled { --c: var(--vscode-charts-yellow, #cca700); }
.st-Never { --c: var(--vscode-descriptionForeground, #8a8a8a); }
.applybar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 10px 14px; font-size: 0.96em; line-height: 1.4; border-top: 1px solid var(--vscode-panel-border); background: color-mix(in srgb, var(--vscode-focusBorder) 8%, transparent); }
table.grid thead th.bkth { text-align: center; vertical-align: middle; }
table.grid td.bkcell { text-align: center; }
table.grid td.bkcell input { margin: 0; cursor: pointer; }
.btn.bk-on { color: var(--vscode-foreground); background: color-mix(in srgb, var(--vscode-focusBorder) 18%, transparent); border-color: var(--vscode-focusBorder); }
#overlay { display: none; position: fixed; inset: 0; z-index: 55; align-items: center; justify-content: center; background: rgba(0, 0, 0, 0.55); }
#overlay.show { display: flex; animation: mfade 0.14s ease-out; }
.obox { width: min(460px, 90vw); padding: 22px 24px; border: 1px solid var(--vscode-focusBorder); border-radius: 12px; background: var(--vscode-editor-background); box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5); display: flex; flex-direction: column; gap: 14px; }
.ohead { display: flex; align-items: center; gap: 12px; font-size: 1.08em; font-weight: 600; }
.osub { color: var(--vscode-descriptionForeground); font-size: 0.94em; word-break: break-word; }
.ofoot { display: flex; justify-content: flex-end; gap: 10px; margin-top: 4px; }
.pair-lbl { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.pair-lbl .parr { color: var(--vscode-descriptionForeground); }
.cmptop { display: flex; align-items: center; justify-content: flex-end; gap: 10px; margin-bottom: 10px; }

#modal { display: none; position: fixed; inset: 0; z-index: 50; align-items: center; justify-content: center; background: rgba(0, 0, 0, 0.55); }
#modal.show { display: flex; animation: mfade 0.16s ease-out; }
#modal.show .mbox { animation: mzoom 0.18s cubic-bezier(0.16, 1, 0.3, 1); }
@keyframes mfade { from { opacity: 0; } to { opacity: 1; } }
@keyframes mzoom { from { opacity: 0; transform: scale(0.94); } to { opacity: 1; transform: scale(1); } }
.mbox { width: min(860px, 92vw); max-height: 85vh; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--vscode-focusBorder); border-radius: 12px; background: var(--vscode-editor-background); box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5); }
.mhead { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 22px; border-bottom: 1px solid var(--vscode-panel-border); }
.mhead h3 { margin: 0; font-size: 1.18em; font-weight: 600; }
.mbody { padding: 16px 22px; overflow: auto; }
.mnote { margin: 0 0 12px; color: var(--vscode-descriptionForeground); }
.mfoot { display: flex; align-items: center; justify-content: flex-end; gap: 10px; padding: 14px 22px; border-top: 1px solid var(--vscode-panel-border); background: color-mix(in srgb, var(--vscode-editor-foreground) 2%, transparent); }
.bksub { font-size: 0.84em; color: var(--vscode-descriptionForeground); display: block; margin-top: 2px; }
table.bkgrid th.optc, table.bkgrid td.optc { text-align: center; vertical-align: middle; }
table.bkgrid th.optc label { display: inline-flex; flex-direction: column; align-items: center; gap: 4px; cursor: pointer; text-transform: none; letter-spacing: 0; font-size: 1.05em; color: var(--vscode-foreground); }
table.bkgrid td.optc label { display: inline-flex; flex-direction: column; align-items: center; gap: 2px; cursor: pointer; }

.htop { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.hdays { display: inline-flex; align-items: center; gap: 6px; color: var(--vscode-descriptionForeground); font-size: 0.94em; margin-left: auto; }
.hdays input.hdays-in { width: 58px; padding: 5px 8px; font-size: 0.95em; text-align: center; border-radius: 6px; }
.hret { font-size: 0.86em; color: var(--vscode-descriptionForeground); }
.hpath { font-size: 0.88em; color: var(--vscode-descriptionForeground); word-break: break-all; margin-bottom: 12px; }
.tnode { display: flex; align-items: center; gap: 8px; padding: 9px 14px; cursor: pointer; user-select: none; border-top: 1px solid color-mix(in srgb, var(--vscode-panel-border) 55%, transparent); }
.tnode:first-child { border-top: none; }
.tnode:hover { background: var(--vscode-list-hoverBackground); }
.tnode .tchev { width: 14px; height: 14px; flex: 0 0 14px; color: var(--vscode-descriptionForeground); transition: transform 0.12s ease; }
.tnode.open .tchev { transform: rotate(90deg); }
.tnode .tcnt { margin-left: auto; font-size: 0.85em; color: var(--vscode-descriptionForeground); padding: 1px 8px; border-radius: 999px; background: color-mix(in srgb, var(--vscode-foreground) 8%, transparent); }
.t-day { font-weight: 600; background: color-mix(in srgb, var(--vscode-focusBorder) 7%, transparent); }
.t-pair { padding-left: 28px; font-weight: 500; }
.t-cat { padding-left: 46px; }
.t-type { padding-left: 64px; font-weight: 500; color: var(--vscode-descriptionForeground); }
.tfile { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 8px 14px 8px 86px; border-top: 1px solid color-mix(in srgb, var(--vscode-panel-border) 45%, transparent); }
.tfile:hover { background: var(--vscode-list-hoverBackground); }
.tfile .fnm { font-weight: 500; word-break: break-word; }
.tfile .ftm { font-size: 0.88em; color: var(--vscode-descriptionForeground); font-variant-numeric: tabular-nums; }
.tfile .fbtns { margin-left: auto; display: flex; gap: 6px; flex-wrap: wrap; }
.pill.p-rev { --c: var(--vscode-charts-purple, #b180d7); }

.res { margin-bottom: 12px; border: 1px solid var(--vscode-panel-border); border-radius: 10px; overflow: hidden; background: color-mix(in srgb, var(--vscode-editor-foreground) 2%, var(--vscode-editor-background)); }
.rh { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; padding: 10px 14px; background: color-mix(in srgb, var(--vscode-editor-foreground) 3%, transparent); }
.rh .ttl { font-weight: 600; font-size: 1.02em; }
.rh .btns { margin-left: auto; display: flex; gap: 7px; flex-wrap: wrap; }
.ln { display: flex; align-items: baseline; gap: 12px; padding: 5px 14px; font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size); border-top: 1px solid color-mix(in srgb, var(--vscode-panel-border) 50%, transparent); }
.ln .no { flex: 0 0 58px; text-align: right; color: var(--vscode-descriptionForeground); font-size: 0.92em; }
.ln .tx { white-space: pre-wrap; word-break: break-word; min-width: 0; }
.ln .go { margin-left: auto; white-space: nowrap; }
.pv { padding: 12px 14px; border-top: 1px solid var(--vscode-panel-border); background: var(--vscode-editor-background); }
.kv { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px 24px; margin-bottom: 10px; }
.kv .k { font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; color: var(--vscode-descriptionForeground); }
.kv .wide { grid-column: 1 / -1; }
table.mini { width: 100%; margin-bottom: 8px; }
table.mini th { text-align: left; padding: 6px 10px; font-size: 0.85em; color: var(--vscode-descriptionForeground); border-bottom: 1px solid var(--vscode-panel-border); }
table.mini td { padding: 7px 10px; border-bottom: 1px solid color-mix(in srgb, var(--vscode-panel-border) 60%, transparent); }
tr.hit td { background: color-mix(in srgb, var(--vscode-charts-yellow, #cca700) 12%, transparent); }
.sbusy { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 18px 20px; }
.sbusy-l { display: flex; align-items: center; gap: 12px; }
.smeta { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin: 4px 0 12px; color: var(--vscode-descriptionForeground); font-size: 0.94em; }
`;

export const SCRIPT = `
(function () {
  var vscode = acquireVsCodeApi();
  var NL = String.fromCharCode(10);
  var BS = String.fromCharCode(92);
  var label = document.body.getAttribute('data-label') || '';

  var GROUPS = [['table', 'Tables'], ['view', 'Views'], ['proc', 'Procedures'], ['func', 'Functions'], ['trig', 'Triggers'], ['other', 'Others']];
  var GRP = { TABLE: 'table', VIEW: 'view', PROCEDURE: 'proc', FUNCTION: 'func', TRIGGER: 'trig' };
  var ONE = { TABLE: 'Table', VIEW: 'View', PROCEDURE: 'Procedure', FUNCTION: 'Function', TRIGGER: 'Trigger', SYNONYM: 'Synonym', SEQUENCE: 'Sequence', TYPE: 'Type', ASSEMBLY: 'Assembly', JOB: 'Job' };
  var ICONS = {
    PROCEDURE: '<path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5"/>',
    FUNCTION: '<path d="M9.5 2.5c-1.5 0-2 .8-2.3 2.2L6.2 11c-.3 1.4-.8 2.3-2.3 2.3"/><path d="M4.5 6.5h5"/><path d="M9.5 8.5l3 3.5M12.5 8.5l-3 3.5"/>',
    TABLE: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 6.5h12M2 10h12M6.5 6.5V13"/>',
    VIEW: '<path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/>',
    TRIGGER: '<path d="M9 1.8L3.8 9h3.7L7 14.2 12.2 7H8.5z"/>',
    SYNONYM: '<path d="M6.5 9.5l3-3"/><path d="M7 4.5l1-1a2.6 2.6 0 013.7 3.7l-1 1"/><path d="M9 11.5l-1 1a2.6 2.6 0 01-3.7-3.7l1-1"/>',
    SEQUENCE: '<path d="M5.5 4h8M5.5 8h8M5.5 12h8"/><circle cx="2.8" cy="4" r=".6"/><circle cx="2.8" cy="8" r=".6"/><circle cx="2.8" cy="12" r=".6"/>',
    TYPE: '<path d="M3 3.5h10M8 3.5v9"/>',
    ASSEMBLY: '<path d="M8 1.8l5.5 3v6.4L8 14.2l-5.5-3V4.8z"/><path d="M2.5 4.8L8 8l5.5-3.2M8 8v6.2"/>',
    JOB: '<circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.2 1.5"/>'
  };
  var BICONS = {
    browse: '<path d="M3 4h2M7 4h6M3 8h2M7 8h6M3 12h2M7 12h4"/>',
    compare: '<path d="M2.5 5.5h9.5M9.5 3l2.5 2.5L9.5 8"/><path d="M13.5 10.5H4M6.5 8L4 10.5 6.5 13"/>',
    searchCode: '<path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3l-2 10"/>',
    db: '<ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4"/><path d="M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/>',
    q: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/>',
    copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.3"/><path d="M10.5 5.5V3.8A1.3 1.3 0 009.2 2.5H3.8A1.3 1.3 0 002.5 3.8v5.4a1.3 1.3 0 001.3 1.3h1.7"/>',
    tab: '<path d="M4 2h5.5L13 5.5V14H4z"/><path d="M9.5 2v3.5H13"/><path d="M6 8.5h4M6 11h2.5"/>',
    folder: '<path d="M2 4.5A1.5 1.5 0 013.5 3h3l1.4 1.5H12.5A1.5 1.5 0 0114 6v6a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 12z"/>',
    refresh: '<path d="M13.5 8a5.5 5.5 0 11-1.7-4"/><path d="M13.5 2.5v3h-3"/>',
    play: '<path d="M4.5 3l8 5-8 5z"/>',
    diff: '<path d="M2.5 5.5h10M10 3l2.5 2.5L10 8"/><path d="M13.5 10.5h-10M6 8l-2.5 2.5L6 13"/>',
    eye: '<path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/>',
    clear: '<path d="M3 4h10M5.5 4V2.8h5V4M6.5 7v4.5M9.5 7v4.5M4.5 4l.6 9.2h5.8L11.5 4"/>',
    stop: '<circle cx="8" cy="8" r="5.8"/><path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4"/>',
    back: '<path d="M10 3.5L5.5 8 10 12.5"/>',
    check: '<path d="M3 8.5l3.2 3.2L13 4.8"/>',
    job: '<circle cx="8" cy="8" r="5.8"/><path d="M8 4.8V8l2.2 1.4"/>',
    step: '<path d="M3 8h9"/><path d="M8.5 4.5L12 8l-3.5 3.5"/>',
    chev: '<path d="M4.5 6.2L8 9.8l3.5-3.6"/>',
    chevr: '<path d="M6.2 4.5L9.8 8l-3.6 3.5"/>',
    history: '<path d="M3.2 8a4.8 4.8 0 101.4-3.4"/><path d="M3 3.2v2.4h2.4"/><path d="M8 5.2V8l2 1.2"/>',
    undo: '<path d="M4.5 6H10a3.5 3.5 0 010 7H7"/><path d="M6.5 3.5L4 6l2.5 2.5"/>'
  };
  var KW = {};
  ('SELECT FROM WHERE AND OR NOT NULL IS IN EXISTS BETWEEN LIKE JOIN INNER LEFT RIGHT FULL OUTER CROSS APPLY ON AS GROUP BY ORDER HAVING TOP DISTINCT UNION ALL INSERT INTO VALUES UPDATE SET DELETE MERGE USING WHEN THEN ELSE END CASE CREATE ALTER DROP TABLE VIEW PROCEDURE PROC FUNCTION TRIGGER INDEX UNIQUE CLUSTERED NONCLUSTERED PRIMARY KEY FOREIGN REFERENCES CONSTRAINT DEFAULT CHECK ADD COLUMN RETURNS RETURN BEGIN DECLARE IF WHILE BREAK CONTINUE EXEC EXECUTE GO USE WITH NOCOUNT TRY CATCH TRANSACTION TRAN COMMIT ROLLBACK RAISERROR THROW PRINT OUTPUT OVER PARTITION FOR AFTER INSTEAD OF SYNONYM SEQUENCE TYPE ASSEMBLY CURSOR OPEN FETCH NEXT CLOSE DEALLOCATE INT BIGINT SMALLINT TINYINT BIT DECIMAL NUMERIC MONEY FLOAT REAL DATE DATETIME DATETIME2 TIME VARCHAR NVARCHAR CHAR NCHAR TEXT VARBINARY BINARY UNIQUEIDENTIFIER XML MAX IDENTITY ASC DESC').split(' ').forEach(function (w) { KW[w] = 1; });

  var S = {
    mode: 'browse', dbs: null, busy: 0, busyText: '', err: '', errKind: 'err', updated: '',
    def: { useDb: true, alter: false, dbBackup: false },
    b: { db: '', objs: [], loaded: false, q: '', g: {}, sch: {}, sel: {}, top: '', codeH: 0, splitW: 0, opts: { useDb: true, alter: false, single: true }, prev: { req: 0, text: '', note: '', loading: false }, find: { open: false, q: '', mc: false, idx: 0 } },
    c: { tLabel: '', tColor: '', sdb: '', tdb: '', tdbs: null, phase: 'setup', prevPhase: 'setup', objs: [], hiddenBk: 0, loaded: false, q: '', g: {}, inc: {}, top1: '', rows: [], f: {}, q2: '', top2: '', apply: {}, bkMap: {}, applying: null, prog: null, running: false, cancelling: false },
    h: { root: '', days: null, loading: false, exp: {}, files: {}, daysFilter: 7, retentionDays: 60 },
    bkModal: null,
    s: { q: '', db: '', t: {}, mc: false, ww: false, top: '', res: null, open: {}, defs: {}, jobs: {}, busy: false }
  };
  var PG = { b: { page: 1, all: false }, c1: { page: 1, all: false }, c2: { page: 1, all: false }, s: { page: 1, all: false } };
  var SIZE = { b: 10, c1: 15, c2: 15, s: 8 };

  function el(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function stamp(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
  function grp(type) { return GRP[type] || 'other'; }
  function kOf(o) { return o.type + '|' + o.name; }
  function icon(type) { return '<svg class="ico ic-' + type + '" viewBox="0 0 16 16">' + (ICONS[type] || ICONS.TYPE) + '</svg>'; }
  function bicon(name, cls) { return '<svg class="' + (cls || 'bico') + '" viewBox="0 0 16 16">' + (BICONS[name] || '') + '</svg>'; }
  function schemaOf(name) { var i = name.indexOf('.'); return i < 0 ? '' : name.slice(0, i); }
  function schemaLabel(s) { return s === '' ? '(none)' : s; }
  function kb(n) { return n < 1024 ? n + ' B' : (Math.round(n / 102.4) / 10) + ' KB'; }
  function post(m) { vscode.postMessage(m); }
  function items(list) { return list.map(function (o) { return { name: o.name, type: o.type }; }); }
  function digitsOnly(v) {
    var out = '', i, ch;
    v = String(v || '');
    for (i = 0; i < v.length; i++) {
      ch = v.charAt(i);
      if (ch >= '0' && ch <= '9') { out += ch; }
    }
    return out;
  }
  // Multi-select pill helper: empty map means "All". Clicking a specific key toggles it; picking all keys or clearing the last returns to "All".
  function isAllMap(map) { return Object.keys(map).length === 0; }
  function mapHas(map, key) { return isAllMap(map) || !!map[key]; }
  function toggleMapKey(map, key, allKeys) {
    if (key === 'all') { return {}; }
    var next = {};
    if (isAllMap(map)) {
      next[key] = true;
      return next;
    }
    Object.keys(map).forEach(function (k) { if (map[k]) { next[k] = true; } });
    if (next[key]) { delete next[key]; } else { next[key] = true; }
    var n = Object.keys(next).length;
    if (n === 0 || (allKeys && n >= allKeys.length)) { return {}; }
    return next;
  }

  // ---- syntax coloring (small tokenizer, no regular expressions with backslashes) ----
  function isW(c) { return c === '_' || c === '@' || c === '#' || c.toLowerCase() !== c.toUpperCase(); }
  function isW2(c) { return isW(c) || c === '$' || (c >= '0' && c <= '9'); }
  function hl(t) {
    var out = '', i = 0, n = t.length, j;
    while (i < n) {
      var c = t.charAt(i), d = t.charAt(i + 1);
      if (c === '-' && d === '-') {
        j = t.indexOf(NL, i); if (j < 0) { j = n; }
        out += '<span class="c">' + esc(t.slice(i, j)) + '</span>'; i = j;
      } else if (c === '/' && d === '*') {
        j = t.indexOf('*/', i + 2); j = j < 0 ? n : j + 2;
        out += '<span class="c">' + esc(t.slice(i, j)) + '</span>'; i = j;
      } else if (c === "'") {
        j = i + 1;
        while (j < n) {
          if (t.charAt(j) === "'") { if (t.charAt(j + 1) === "'") { j += 2; continue; } j++; break; }
          j++;
        }
        out += '<span class="s">' + esc(t.slice(i, j)) + '</span>'; i = j;
      } else if (isW(c)) {
        j = i + 1;
        while (j < n && isW2(t.charAt(j))) { j++; }
        var w = t.slice(i, j);
        out += KW[w.toUpperCase()] ? '<span class="k">' + esc(w) + '</span>' : esc(w);
        i = j;
      } else { out += esc(c); i++; }
    }
    return out;
  }
  // The text with the search matches marked (and colored by pieces).
  function markHtml(t, re, curIdx) {
    if (!re) { return hl(t); }
    var out = '', last = 0, m, idx = 0;
    re.lastIndex = 0;
    while ((m = re.exec(t)) !== null) {
      if (m[0] === '') { re.lastIndex++; continue; }
      out += hl(t.slice(last, m.index)) + '<mark' + (curIdx != null && idx === curIdx ? ' class="cur"' : '') + '>' + esc(m[0]) + '</mark>';
      idx++;
      last = m.index + m[0].length;
    }
    return out + hl(t.slice(last));
  }
  function bFindRe() {
    var f = S.b.find;
    if (!f || !f.open || !f.q) { return null; }
    try { return new RegExp(escRegex(f.q), f.mc ? 'g' : 'gi'); } catch (x) { return null; }
  }
  function countMatches(t, re) {
    if (!re || !t) { return 0; }
    var n = 0, m;
    re.lastIndex = 0;
    while ((m = re.exec(t)) !== null) {
      if (m[0] === '') { re.lastIndex++; continue; }
      n++;
    }
    return n;
  }
  function escRegex(s) {
    var special = BS + '.*+?^$()[]{}|/-', e = '', i;
    for (i = 0; i < s.length; i++) { e += special.indexOf(s.charAt(i)) >= 0 ? BS + s.charAt(i) : s.charAt(i); }
    return e;
  }
  function parseWildcard(q) {
    var parts = [], cur = '', hasWild = false, i, ch;
    for (i = 0; i < q.length; i++) {
      ch = q.charAt(i);
      if (ch === BS && q.charAt(i + 1) === '%') { cur += '%'; i++; }
      else if (ch === '%') { parts.push(cur); cur = ''; hasWild = true; }
      else { cur += ch; }
    }
    parts.push(cur);
    return { parts: parts, hasWild: hasWild, hasLiteral: parts.join('').trim().length > 0 };
  }
  function likeMatch(fullName, query) {
    var q = String(query || '').trim();
    if (!q) { return true; }
    var lo = String(fullName || '').toLowerCase(), ql = q.toLowerCase();
    var pw = parseWildcard(ql);
    if (!pw.hasWild) { return lo.indexOf(pw.parts[0]) >= 0; }
    var pat = '^' + pw.parts.map(escRegex).join('.*') + '$';
    try {
      var re = new RegExp(pat);
      if (re.test(lo)) { return true; }
      if (ql.indexOf('.') < 0) {
        var dot = lo.indexOf('.');
        if (dot >= 0 && re.test(lo.slice(dot + 1))) { return true; }
      }
      return false;
    } catch (x) {
      return lo.indexOf(ql) >= 0;
    }
  }
  function termRe() {
    var src = S.s.last || S.s, q = src.q, e = '';
    if (!q) { return null; }
    var pw = parseWildcard(q);
    if (!pw.hasLiteral) { return null; }
    if (pw.hasWild) {
      var parts = pw.parts.map(escRegex);
      if (parts.length === 2 && parts[0] && !parts[1]) {
        e = '(?<![A-Za-z0-9_@#$])' + parts[0] + '[A-Za-z0-9_@#$]*';
      } else if (parts.length === 2 && !parts[0] && parts[1]) {
        e = '[A-Za-z0-9_@#$]*' + parts[1] + '(?![A-Za-z0-9_@#$])';
      } else {
        e = parts.join('[^' + String.fromCharCode(13) + NL + ']*?');
      }
    } else {
      e = escRegex(pw.parts[0]);
    }
    if (src.ww) { e = '(?<![A-Za-z0-9_@#$])' + e + '(?![A-Za-z0-9_@#$])'; }
    try { return new RegExp(e, src.mc ? 'g' : 'gi'); } catch (x) { return null; }
  }

  // ---- paging ----
  function topVal(topKey) {
    if (topKey === 'b') { return S.b.top; }
    if (topKey === 'c1') { return S.c.top1; }
    if (topKey === 'c2') { return S.c.top2; }
    if (topKey === 's') { return S.s.top; }
    return '';
  }
  function pageSize(key, topKey) {
    var n = parseInt(topVal(topKey || key), 10);
    return n > 0 ? n : SIZE[key];
  }
  function slice(list, key, topKey) {
    var st = PG[key], size = pageSize(key, topKey);
    if (st.all) { return list; }
    var pages = Math.max(1, Math.ceil(list.length / size));
    if (st.page > pages) { st.page = pages; }
    return list.slice((st.page - 1) * size, st.page * size);
  }
  function pager(key, total, topKey) {
    var st = PG[key], size = pageSize(key, topKey), pages = Math.max(1, Math.ceil(total / size));
    if (st.page > pages) { st.page = pages; }
    var h = '<div class="pager">';
    if (!st.all && pages > 1) {
      var shown = {}, p;
      [1, pages, st.page - 1, st.page, st.page + 1].forEach(function (x) { if (x >= 1 && x <= pages) { shown[x] = 1; } });
      var last = 0;
      for (p = 1; p <= pages; p++) {
        if (!shown[p]) { continue; }
        if (p - last > 1) { h += '<span class="gap">...</span>'; }
        h += '<button data-a="pg" data-k="' + key + '" data-v="' + p + '" class="' + (p === st.page ? 'on' : '') + '">' + p + '</button>';
        last = p;
      }
    }
    if (total > size) { h += '<button data-a="pgall" data-k="' + key + '">' + (st.all ? 'Paginate' : 'Show All (' + total + ')') + '</button>'; }
    h += '<span class="info">' + total + (total === 1 ? ' result' : ' results') + '</span>';
    if (topKey) {
      h += '<span class="top" title="Rows per page. Leave empty for default (' + SIZE[key] + ').">Top <input class="topin" id="top_' + topKey + '" type="text" inputmode="numeric" maxlength="6" placeholder="' + SIZE[key] + '" value="' + esc(topVal(topKey)) + '"></span>';
    }
    return h + '</div>';
  }
  function resetPages(resetAll) { Object.keys(PG).forEach(function (k) { PG[k].page = 1; if (resetAll) { PG[k].all = false; } }); }
  function resetPanelState(keepPrefs) {
    hideDbPop();
    showBanner('');
    document.documentElement.style.removeProperty('--tpill');
    var b = S.b, c = S.c, s = S.s;
    S = {
      mode: keepPrefs ? S.mode : 'browse',
      dbs: null, busy: 0, busyText: '', err: '', errKind: 'err', updated: '',
      def: S.def,
      b: { db: '', objs: [], loaded: false, q: '', g: {}, sch: {}, sel: {}, top: keepPrefs ? b.top : '', codeH: keepPrefs ? b.codeH : 0, splitW: keepPrefs ? b.splitW : 0, opts: keepPrefs ? b.opts : { useDb: S.def.useDb, alter: S.def.alter, single: true }, prev: { req: b.prev.req + 1, text: '', note: '', loading: false }, find: { open: false, q: '', mc: false, idx: 0 } },
      c: { tLabel: '', tColor: '', sdb: '', tdb: '', tdbs: null, phase: 'setup', prevPhase: 'setup', objs: [], hiddenBk: 0, loaded: false, q: '', g: keepPrefs ? c.g : {}, inc: {}, top1: '', rows: [], f: {}, q2: '', top2: '', apply: {}, bkMap: {}, applying: null, prog: null, running: false, cancelling: false },
      h: { root: '', days: null, loading: false, exp: {}, files: {}, daysFilter: keepPrefs ? S.h.daysFilter : 7, retentionDays: S.h.retentionDays },
      bkModal: null,
      s: { q: keepPrefs ? s.q : '', db: '', t: keepPrefs ? s.t : {}, mc: keepPrefs ? s.mc : false, ww: keepPrefs ? s.ww : false, top: keepPrefs ? s.top : '', res: null, open: {}, defs: {}, jobs: {}, busy: false }
    };
    resetPages(!keepPrefs);
  }

  // ---------------------------------------------------------------- inputs & smart database combobox
  var POP = { id: '', items: [], idx: -1 };
  function comboList(id) { return id === 'c_tdb' ? (S.c.tdbs || []) : (S.dbs || []); }
  function comboVal(id) {
    if (id === 'b_db') { return S.b.db; }
    if (id === 'c_sdb') { return S.c.sdb; }
    if (id === 'c_tdb') { return S.c.tdb; }
    if (id === 's_db') { return S.s.db; }
    return '';
  }
  function setComboVal(id, val, fromEnter) {
    if (id === 'b_db') {
      if (S.b.db !== val) { S.b.db = val; loadObjects(); }
      else { S.b.db = val; if (fromEnter && S.b.loaded) { nextFocus = 'b_q'; } render(); }
    } else if (id === 'c_sdb') {
      if (S.c.sdb !== val) { S.c.sdb = val; S.c.loaded = false; }
      nextFocus = 'c_tdb';
      render();
    } else if (id === 'c_tdb') {
      if (S.c.tdb !== val) { S.c.tdb = val; S.c.loaded = false; }
      if (fromEnter && S.c.sdb && S.c.tdb) { loadCompare(); }
      else { render(); }
    } else if (id === 's_db') {
      S.s.db = val; showBanner('');
      nextFocus = 's_q';
      render();
    }
  }
  var LIKE_TIP = 'Supports SQL LIKE wildcards with %: e.g. sp_% (starts with "sp_"), %_log (ends with "_log"), sp_%_log (starts with "sp_" and ends with "_log"). Use ' + BS + '% to search a literal %. Without %, matches anywhere.';
  function dbInput(id, value, ph, disabled, tip) {
    var dis = disabled ? ' disabled' : '';
    return '<div class="inp-wrap combo-wrap' + (disabled ? ' dis' : '') + '"' + (tip ? ' title="' + esc(tip) + '"' : '') + '>' + bicon('db', 'inp-ico') +
      '<input class="inp-with-ico" type="text" id="' + id + '" data-combo="' + id + '" value="' + esc(value) + '" placeholder="' + esc(ph || 'Select a database...') + '" autocomplete="off"' + dis + '>' +
      '<button class="combo-btn" type="button" tabindex="-1" data-combobtn="' + id + '" title="' + esc(disabled ? (tip || 'Not required') : 'Show databases') + '"' + dis + '>' + bicon('chev', 'bico') + '</button></div>';
  }
  function dbList() { return ''; }
  function searchInput(id, value, ph) {
    return '<div class="inp-wrap">' + bicon('q', 'inp-ico') + '<input class="inp-with-ico" type="text" id="' + id + '" value="' + esc(value) + '" placeholder="' + esc(ph) + '" title="' + esc(LIKE_TIP) + '"></div>';
  }
  function dbExact(list, v) {
    var x = String(v).trim().toLowerCase(), r = '';
    (list || []).forEach(function (d) { if (d.toLowerCase() === x) { r = d; } });
    return r;
  }
  function fuzzyMatch(name, q) {
    var lo = name.toLowerCase(), i = 0, j = 0;
    while (i < q.length && j < lo.length) {
      if (q.charAt(i) === lo.charAt(j)) { i++; }
      j++;
    }
    return i === q.length;
  }
  function filterDbs(list, query) {
    var q = String(query || '').trim().toLowerCase();
    if (!q) { return (list || []).slice(); }
    var starts = [], contains = [], fuzzy = [];
    (list || []).forEach(function (d) {
      var lo = d.toLowerCase(), pos = lo.indexOf(q);
      if (pos === 0) { starts.push(d); }
      else if (pos > 0) { contains.push(d); }
      else if (fuzzyMatch(d, q)) { fuzzy.push(d); }
    });
    return starts.concat(contains).concat(fuzzy);
  }
  function hlDb(name, query) {
    var q = String(query || '').trim();
    if (!q) { return esc(name); }
    var pos = name.toLowerCase().indexOf(q.toLowerCase());
    if (pos < 0) { return esc(name); }
    return esc(name.slice(0, pos)) + '<span class="dbmark">' + esc(name.slice(pos, pos + q.length)) + '</span>' + esc(name.slice(pos + q.length));
  }
  function showDbPop(inp, filterText) {
    var id = inp.getAttribute('data-combo'), list = comboList(id), cur = comboVal(id);
    var items = filterDbs(list, filterText);
    var idx = filterText ? 0 : Math.max(0, items.indexOf(cur));
    POP = { id: id, items: items, idx: items.length ? idx : -1 };
    var p = el('dbpop'), wrap = inp.closest('.combo-wrap') || inp, r = wrap.getBoundingClientRect();
    p.innerHTML = items.length ? items.map(function (d, i) {
      var cls = 'dbopt' + (d === cur ? ' cur' : '') + (i === POP.idx ? ' hi' : '');
      return '<div class="' + cls + '" data-dbi="' + i + '"><span class="dbnm">' + hlDb(d, filterText) + '</span>' + (d === cur ? bicon('check', 'bico') : '') + '</div>';
    }).join('') : '<div class="dbopt none">' + (list.length ? 'No databases match' : 'Loading databases...') + '</div>';
    p.style.left = r.left + 'px';
    p.style.width = r.width + 'px';
    p.className = 'dbpop show';
    var popH = p.offsetHeight || 220;
    var below = window.innerHeight - r.bottom - 8;
    var topPos = (below >= Math.min(popH, 160) || below >= r.top) ? (r.bottom + 4) : Math.max(8, r.top - popH - 4);
    p.style.top = topPos + 'px';
    var hi = p.querySelector('.dbopt.hi');
    if (hi) { hi.scrollIntoView({ block: 'nearest' }); }
  }
  function hideDbPop() {
    var p = el('dbpop');
    if (p) { p.className = 'dbpop'; p.innerHTML = ''; }
    POP = { id: '', items: [], idx: -1 };
  }
  function moveDbIdx(delta) {
    if (!POP.items.length) { return; }
    POP.idx = (POP.idx + delta + POP.items.length) % POP.items.length;
    var rows = el('dbpop').querySelectorAll('.dbopt[data-dbi]'), i;
    for (i = 0; i < rows.length; i++) { rows[i].classList.toggle('hi', i === POP.idx); }
    if (rows[POP.idx]) { rows[POP.idx].scrollIntoView({ block: 'nearest' }); }
  }
  var nextFocus = '';
  function pickDb(i, fromEnter) {
    if (!POP.id || i < 0 || i >= POP.items.length) { return; }
    var id = POP.id, val = POP.items[i], inp = el(id);
    hideDbPop();
    if (inp) { inp.value = val; inp.setAttribute('data-picked', '1'); inp.blur(); }
    setComboVal(id, val, !!fromEnter);
  }

  // ---------------------------------------------------------------- Browse
  function bBase() {
    var q = S.b.q;
    return S.b.objs.filter(function (o) {
      if (!mapHas(S.b.sch, o.schema)) { return false; }
      return likeMatch(o.name, q);
    });
  }
  function bFilt() {
    return bBase().filter(function (o) { return mapHas(S.b.g, grp(o.type)); });
  }
  function selList() { return S.b.objs.filter(function (o) { return S.b.sel[kOf(o)]; }); }

  function renderBrowse() {
    var b = S.b, h = '';
    h += '<div class="row"><div class="w230">' + dbInput('b_db', b.db) + dbList('b_db', S.dbs) + '</div>' +
      '<div class="grow">' + searchInput('b_q', b.q, 'Filter objects by name...') + '</div>' +
      '<button class="btn" data-a="breload"' + (b.db ? '' : ' disabled') + '>' + bicon('refresh') + '<span>Reload</span></button></div>';
    if (!b.loaded) {
      return h + '<div class="card empty-pane">' + bicon('db', 'ep-ico') + '<div class="ep-ttl">' + (b.db ? (S.busy ? 'Loading Objects...' : 'No Objects Loaded') : 'Select a Database') + '</div><div class="ep-sub">' + (b.db ? (S.busy ? 'Reading tables, views, procedures, functions and triggers.' : 'Click Reload or choose another database.') : 'Pick a database from the dropdown above to browse and script its objects.') + '</div></div>';
    }
    var base = bBase(), counts = { all: base.length }, f = bFilt(), bAll = isAllMap(b.g);
    GROUPS.forEach(function (g) { counts[g[0]] = base.filter(function (o) { return grp(o.type) === g[0]; }).length; });
    h += '<div class="chips"><button class="chip' + (bAll ? ' on' : '') + '" data-a="grp" data-v="all">All <b>' + counts.all + '</b></button>';
    GROUPS.forEach(function (g) { h += '<button class="chip' + (!bAll && b.g[g[0]] ? ' on' : '') + '" data-a="grp" data-v="' + g[0] + '">' + g[1] + ' <b>' + counts[g[0]] + '</b></button>'; });
    h += '</div>';

    // schemas
    var schemas = {}, names = [];
    b.objs.forEach(function (o) { if (schemas[o.schema] == null) { schemas[o.schema] = 0; names.push(o.schema); } schemas[o.schema]++; });
    names.sort(function (x, y) { return x.toLowerCase() < y.toLowerCase() ? -1 : 1; });
    var schAll = isAllMap(b.sch);
    h += '<div class="chips"><span class="lbl">Schemas</span><button class="chip' + (schAll ? ' on' : '') + '" data-a="sch" data-v="__ALL__">All <b>' + b.objs.length + '</b></button>';
    names.forEach(function (s) {
      var on = !schAll && !!b.sch[s];
      h += '<button class="chip' + (on ? ' on' : '') + '" data-a="sch" data-v="' + esc(s) + '">' + esc(schemaLabel(s)) + ' <b>' + schemas[s] + '</b></button>';
    });
    h += '</div>';

    // list
    var page = slice(f, 'b', 'b');
    var sels = selList(), allSel = f.length > 0 && f.every(function (o) { return b.sel[kOf(o)]; });
    h += '<div class="split"><div class="card"><div class="lhead"><label class="chk"><input type="checkbox" data-a="selall"' + (allSel ? ' checked' : '') + (f.length ? '' : ' disabled') + '> Select All (' + f.length + ')</label>' +
      '<span class="grow"></span><span>' + sels.length + ' selected</span> <button class="link" data-a="clear"' + (sels.length ? '' : ' disabled') + '>Clear</button></div>';
    if (sels.length) {
      h += '<div class="lsel-wrap"><div class="lsel-head"><span>Selected (' + sels.length + ')</span><span>Click to Deselect</span></div><div class="lsel-list">';
      sels.forEach(function (o) {
        h += '<div class="item on" data-a="row" data-k="' + esc(kOf(o)) + '" title="' + esc(o.name) + ' (' + esc(ONE[o.type] || o.type) + ') — Click to deselect"><input type="checkbox" checked>' + icon(o.type) + '<span class="nm">' + esc(o.name) + '</span><span class="rm">&times;</span></div>';
      });
      h += '</div></div><div class="lfilt-head">Objects (' + f.length + ')</div>';
    }
    if (!page.length) { h += '<div class="empty">No objects match the filters.</div>'; }
    page.forEach(function (o) {
      var on = !!b.sel[kOf(o)];
      h += '<div class="item' + (on ? ' on' : '') + '" data-a="row" data-k="' + esc(kOf(o)) + '" title="' + esc(o.name) + ' (' + esc(ONE[o.type] || o.type) + ')"><input type="checkbox"' + (on ? ' checked' : '') + '>' + icon(o.type) + '<span class="nm">' + esc(o.name) + '</span></div>';
    });
    h += pager('b', f.length, 'b') + '</div>';
    h += '<div class="split-resizer" data-resize="bsplit" title="Drag left or right to resize objects panel"><span></span></div>';

    // preview
    h += '<div class="pane">';
    if (!sels.length) {
      h += '<div class="card empty-pane">' + bicon('tab', 'ep-ico') + '<div class="ep-ttl">Script Preview</div><div class="ep-sub">Select one or more objects on the left to inspect their T-SQL script here, copy it, or open it in SQL tabs.</div></div>';
    } else {
      var one = sels.length === 1;
      h += '<div class="phead">' + (one ? icon(sels[0].type) + '<span class="ttl">' + esc(sels[0].name) + '</span><span class="chip">' + esc(ONE[sels[0].type] || sels[0].type) + '</span>' :
        '<span class="ttl">' + sels.length + ' objects selected</span>') +
        '<span class="btns"><button class="btn' + (b.find.open ? ' on' : '') + '" data-a="bfind" title="Find in script preview (Ctrl+F)">' + bicon('q') + '<span>Find</span></button>' +
        '<button class="btn" data-a="bcopy">' + bicon('copy') + '<span>Copy</span></button><button class="btn" data-a="bopen">' + bicon('tab') + '<span>Open in SQL Tab</span></button></span></div>';
      h += '<div class="opts"><label class="chk"><input type="checkbox" data-a="optdb"' + (b.opts.useDb ? ' checked' : '') + '>Include USE [database]</label>' +
        '<label class="chk"><input type="checkbox" data-a="optalter"' + (b.opts.alter ? ' checked' : '') + '>ALTER instead of CREATE</label>' +
        (one ? '' : '<label class="chk" title="One tab (and one copied text) with every selected script, separated by the batch separator of the settings. Off: one tab per object."><input type="checkbox" data-a="optsingle"' + (b.opts.single ? ' checked' : '') + '>Everything in a Single File</label>') + '</div>';
      var fre = bFindRe();
      var fCnt = fre ? countMatches(b.prev.text, fre) : 0;
      if (fCnt > 0 && b.find.idx >= fCnt) { b.find.idx = fCnt - 1; }
      if (b.find.idx < 0 || fCnt === 0) { b.find.idx = 0; }
      var fLabel = !b.find.q ? '' : (fCnt ? (b.find.idx + 1) + ' of ' + fCnt : 'No matches');
      h += '<div class="code-box">';
      if (b.find.open) {
        h += '<div class="bfind">' +
          '<input type="text" id="b_find" value="' + esc(b.find.q) + '" placeholder="Find in preview... (Enter: next, Shift+Enter: prev, Esc: close)" autocomplete="off">' +
          '<span class="cnt' + (b.find.q && !fCnt ? ' none' : '') + '" id="bfind_cnt">' + fLabel + '</span>' +
          '<button class="fbtn' + (b.find.mc ? ' on' : '') + '" type="button" data-a="bfindmc" title="Match Case">Aa</button>' +
          '<button class="fbtn" type="button" id="bfind_prev" data-a="bfindprev" title="Previous Match (Shift+Enter)"' + (fCnt ? '' : ' disabled') + '>&uarr;</button>' +
          '<button class="fbtn" type="button" id="bfind_next" data-a="bfindnext" title="Next Match (Enter)"' + (fCnt ? '' : ' disabled') + '>&darr;</button>' +
          '<button class="fbtn" type="button" data-a="bfindclose" title="Close (Esc)">&times;</button>' +
          '</div>';
      }
      h += '<pre class="code">' + markHtml(b.prev.text, fre, b.find.idx) + '</pre>' +
        '<div class="code-resizer" data-resize="bcode" title="Drag up or down to resize preview"><span></span></div>' +
        (b.prev.loading ? '<div class="pv-loading"><div class="spinner"></div><span>Loading script...</span></div>' : '') +
        '</div>';
      if (b.prev.note) { h += '<div class="note">' + esc(b.prev.note) + '</div>'; }
    }
    h += '</div></div>';
    if (sels.length) {
      var tabLabel = sels.length === 1 ? 'Open in SQL Tab' : (b.opts.single ? 'Open ' + sels.length + ' in SQL Tab' : 'Open ' + sels.length + ' in SQL Tabs');
      var saveLabel = sels.length > 1 && b.opts.single ? 'Save 1 File to Folder' : 'Save ' + sels.length + ' to Folder';
      h += '<div class="bfoot"><div class="btns"><button class="btn" data-a="bopen">' + bicon('tab') + '<span>' + tabLabel + '</span></button>' +
        '<button class="btn" data-a="bsave">' + bicon('folder') + '<span>' + saveLabel + '</span></button></div></div>';
    }
    return h;
  }

  function scrollBrowseMatch() {
    var pre = document.querySelector('.code-box pre.code');
    if (!pre) { return; }
    var curEl = pre.querySelector('mark.cur');
    if (!curEl) { return; }
    var pr = pre.getBoundingClientRect(), cr = curEl.getBoundingClientRect();
    if (cr.top < pr.top + 20 || cr.bottom > pr.bottom - 20) {
      pre.scrollTop += (cr.top - pr.top) - Math.round(pre.clientHeight / 2) + Math.round(cr.height / 2);
    }
    if (cr.left < pr.left + 16 || cr.right > pr.right - 16) {
      pre.scrollLeft += (cr.left - pr.left) - Math.round(pre.clientWidth / 3);
    }
  }
  function updateBrowseFindDom(step) {
    var b = S.b, pre = document.querySelector('.code-box pre.code');
    if (!pre || !b.find.open) { return; }
    var fre = bFindRe(), cnt = fre ? countMatches(b.prev.text, fre) : 0;
    if (cnt <= 0) { b.find.idx = 0; }
    else if (step) { b.find.idx = ((b.find.idx + step) % cnt + cnt) % cnt; }
    else if (b.find.idx >= cnt) { b.find.idx = 0; }
    pre.innerHTML = markHtml(b.prev.text, fre, b.find.idx);
    var cntEl = el('bfind_cnt');
    if (cntEl) {
      cntEl.textContent = !b.find.q ? '' : (cnt ? (b.find.idx + 1) + ' of ' + cnt : 'No matches');
      cntEl.className = 'cnt' + (b.find.q && !cnt ? ' none' : '');
    }
    var pBtn = el('bfind_prev'), nBtn = el('bfind_next');
    if (pBtn) { pBtn.disabled = !cnt; }
    if (nBtn) { nBtn.disabled = !cnt; }
    if (cnt > 0) { scrollBrowseMatch(); }
  }
  function openBrowseFind() {
    if (S.mode !== 'browse' || !selList().length) { return; }
    if (!S.b.find.open) {
      S.b.find.open = true;
      S.b.find.idx = 0;
      render();
    }
    var inp = el('b_find');
    if (inp) { inp.focus(); inp.select(); }
    if (S.b.find.q) { scrollBrowseMatch(); }
  }
  function clampSplitW(w, splitEl) {
    var total = splitEl ? splitEl.clientWidth : (window.innerWidth - 60);
    var maxW = Math.max(260, total - 320);
    return Math.max(220, Math.min(maxW, Math.round(w)));
  }
  function applyBrowseSplit() {
    if (S.mode !== 'browse') { return; }
    var sp = document.querySelector('.split');
    if (!sp) { return; }
    if (S.b.splitW > 0 && window.innerWidth > 820) {
      var cw = clampSplitW(S.b.splitW, sp);
      S.b.splitW = cw;
      sp.style.setProperty('--split-w', cw + 'px');
    } else {
      sp.style.removeProperty('--split-w');
    }
  }
  function syncBrowseHeights() {
    if (S.mode !== 'browse') { return; }
    applyBrowseSplit();
    var card = document.querySelector('.split > .card');
    var pane = document.querySelector('.split > .pane');
    var pre = document.querySelector('.code-box pre.code');
    if (!pane || !pre) { return; }
    pane.style.alignSelf = 'start';
    pre.style.display = 'none';
    var cardH = card ? card.getBoundingClientRect().height : 0;
    var overhead = pane.getBoundingClientRect().height;
    pre.style.display = '';
    pane.style.alignSelf = '';
    var matchCardH = Math.max(140, Math.round(cardH - overhead));
    var defH = Math.max(320, Math.min(480, Math.round(window.innerHeight * 0.50)));
    var targetH = S.b.codeH > 0 ? Math.max(S.b.codeH, matchCardH) : Math.max(defH, matchCardH);
    pre.style.height = targetH + 'px';
  }

  function requestPreview() {
    var b = S.b, sels = selList();
    b.prev.req++;
    if (!sels.length) { b.prev.text = ''; b.prev.note = ''; b.prev.loading = false; return; }
    b.prev.loading = true;
    var req = b.prev.req;
    setTimeout(function () {
      if (req !== b.prev.req) { return; }
      post({ type: 'build', action: 'preview', req: req, db: b.db, items: items(sels), useDb: b.opts.useDb, alter: b.opts.alter });
    }, 200);
  }
  function buildAction(action) {
    var b = S.b, sels = selList();
    if (!sels.length) { return; }
    post({ type: 'build', action: action, db: b.db, items: items(sels), useDb: b.opts.useDb, alter: b.opts.alter, single: b.opts.single || sels.length === 1 });
  }

  function loadObjects() {
    var b = S.b;
    b.loaded = false; b.objs = []; b.sel = {}; b.sch = {}; b.prev = { req: b.prev.req + 1, text: '', note: '', loading: false }; b.find.open = false;
    hideDbPop();
    resetPages();
    if (b.db) { post({ type: 'objects', db: b.db }); }
    render();
  }

  // ---------------------------------------------------------------- Compare
  function cSetupFilt() {
    var c = S.c, q = c.q;
    return c.objs.filter(function (o) {
      if (!mapHas(c.g, grp(o.type))) { return false; }
      return likeMatch(o.name, q);
    });
  }
  function cSelected() {
    var c = S.c;
    return c.objs.filter(function (o) { return !!c.inc[kOf(o)]; });
  }
  var APPLY_ALTER = { PROCEDURE: 1, FUNCTION: 1, VIEW: 1, TRIGGER: 1, SYNONYM: 1 };
  var APPLY_DROP = { PROCEDURE: 1, FUNCTION: 1, VIEW: 1, TRIGGER: 1, SYNONYM: 1, SEQUENCE: 1, TYPE: 1 };
  var BACKUP_TYPES = { PROCEDURE: 1, FUNCTION: 1, VIEW: 1, SYNONYM: 1 };
  function canApply(r) {
    if (r.status === 'src') { return true; }
    if (r.status === 'diff') { return !!APPLY_ALTER[r.type]; }
    if (r.status === 'tgt') { return !!APPLY_DROP[r.type]; }
    return false;
  }
  function canBackup(r) {
    return (r.status === 'diff' || r.status === 'tgt') && !!BACKUP_TYPES[r.type];
  }
  var SLBL = { diff: 'Different', src: 'Only in Source', tgt: 'Only in Target', same: 'Same' };
  function endpoints() {
    var c = S.c;
    return '<div class="endpoints"><div class="ep"><div class="lbl-row"><span class="lbl">Source</span></div><div class="who c-src">' + esc(label) + '</div>' + dbInput('c_sdb', c.sdb) + dbList('c_sdb', S.dbs) + '</div>' +
      '<div class="arrow">' + bicon('diff') + '</div>' +
      '<div class="ep tgt"><div class="lbl-row"><span class="lbl">Target</span><button class="link" data-a="ctarget">Change Connection</button></div><div class="who c-tgt">' + esc(c.tLabel || label) + '</div>' + dbInput('c_tdb', c.tdb) + dbList('c_tdb', c.tdbs) + '</div></div>';
  }
  function renderCompare() {
    var c = S.c;
    if (c.phase === 'history') { return renderHistory(); }
    var h = '<div class="cmptop"><button class="btn" data-a="chist">' + bicon('history') + '<span>Change History</span></button></div>' + endpoints();
    if (c.phase === 'results') { return h + renderResults(); }
    h += '<div class="row"><button class="btn pri" data-a="cload"' + (c.sdb && c.tdb ? '' : ' disabled') + '>' + bicon('refresh') + '<span>' + (c.loaded ? 'Reload Objects' : 'Load Objects') + '</span></button>' +
      '<span class="dim">Choose both databases, load their objects and mark the ones to compare.</span></div>';
    if (!c.loaded) {
      return h + '<div class="card empty-pane">' + bicon('compare', 'ep-ico') + '<div class="ep-ttl">Compare Databases</div><div class="ep-sub">Select a Source and Target database above, then click Load Objects to choose which objects to compare.</div></div>';
    }
    var f = cSetupFilt(), page = slice(f, 'c1', 'c1');
    var sels = cSelected(), inc = sels.length;
    var cAllG = isAllMap(c.g);
    h += '<div class="row"><div class="grow">' + searchInput('c_q', c.q, 'Filter objects by name...') + '</div></div>';
    h += '<div class="chips"><span class="lbl">Types</span>' +
      '<button class="chip' + (cAllG ? ' on' : '') + '" data-a="cgrp" data-v="all">All <b>' + c.objs.length + '</b></button>';
    GROUPS.forEach(function (g) {
      var n = c.objs.filter(function (o) { return grp(o.type) === g[0]; }).length;
      h += '<button class="chip' + (!cAllG && c.g[g[0]] ? ' on' : '') + '" data-a="cgrp" data-v="' + g[0] + '">' + g[1] + ' <b>' + n + '</b></button>';
    });
    h += '</div>';
    var allSel = f.length > 0 && f.every(function (o) { return c.inc[kOf(o)]; });
    h += '<div class="card"><div class="lhead"><label class="chk"><input type="checkbox" data-a="cselall"' + (allSel ? ' checked' : '') + (f.length ? '' : ' disabled') + '> Select All (' + f.length + ')</label>' +
      '<span class="grow"></span><span>' + inc + ' selected</span> <button class="link" data-a="cclear"' + (inc ? '' : ' disabled') + '>Clear</button></div>';
    if (sels.length) {
      h += '<div class="lsel-wrap"><div class="lsel-head"><span>Selected (' + sels.length + ')</span><span>Click to Deselect</span></div><div class="lsel-list">';
      sels.forEach(function (o) {
        var sw = o.s && o.t ? 'Both' : (o.s ? 'Source Only' : 'Target Only'), swCls = o.s && o.t ? 'w-both' : (o.s ? 'w-src' : 'w-tgt');
        h += '<div class="item on" data-a="cinc" data-k="' + esc(kOf(o)) + '" title="' + esc(o.name) + ' (' + esc(ONE[o.type] || o.type) + ') — Click to deselect"><input type="checkbox" checked>' + icon(o.type) + '<span class="nm">' + esc(o.name) + '</span><span class="pill ' + swCls + '">' + sw + '</span><span class="rm">&times;</span></div>';
      });
      h += '</div></div><div class="lfilt-head">Objects (' + f.length + ')</div>';
    }
    h += '<table class="grid"><thead><tr><th class="ck"></th><th>Type</th><th>Object</th><th>Exists in</th></tr></thead><tbody>';
    if (!page.length) { h += '<tr><td colspan="4" class="empty">No objects match the filters.</td></tr>'; }
    page.forEach(function (o) {
      var on = !!c.inc[kOf(o)], where = o.s && o.t ? 'Both' : (o.s ? 'Source Only' : 'Target Only'), wCls = o.s && o.t ? 'w-both' : (o.s ? 'w-src' : 'w-tgt');
      h += '<tr class="row-clk' + (on ? ' sel' : '') + '" data-a="cinc" data-k="' + esc(kOf(o)) + '"><td class="ck"><input type="checkbox"' + (on ? ' checked' : '') + '></td>' +
        '<td><span class="tcell">' + icon(o.type) + esc(ONE[o.type] || o.type) + '</span></td><td class="nm">' + esc(o.name) + '</td><td><span class="pill ' + wCls + '">' + where + '</span></td></tr>';
    });
    h += '</tbody></table>' + pager('c1', f.length, 'c1') + '</div>';
    h += '<div class="row note"><button class="btn pri" data-a="crun"' + (inc ? '' : ' disabled') + '>' + bicon('play') + '<span>Compare ' + inc + ' Selected</span></button><span>' + inc + ' of ' + c.objs.length + ' objects marked to compare.' + (c.hiddenBk ? ' (' + c.hiddenBk + ' backup ' + (c.hiddenBk === 1 ? 'object' : 'objects') + ' hidden)' : '') + '</span></div>';
    return h;
  }
  function cResFilt() {
    var c = S.c, q = c.q2;
    return c.rows.filter(function (r) {
      if (!mapHas(c.f, r.status)) { return false; }
      return likeMatch(r.name, q);
    });
  }
  function renderResults() {
    var c = S.c, h = '';
    if (c.running) {
      var p = c.prog || { done: 0, total: 0 }, pct = p.total ? Math.round(p.done * 100 / p.total) : 0;
      return h + '<div class="card sbusy"><div class="sbusy-l"><span class="spinner sm"></span><span id="cmp_prog_txt">' + (c.cancelling ? 'Cancelling comparison...' : 'Compared ' + p.done + ' of ' + p.total + ' objects') + '</span></div><span class="bar"><i id="cmp_prog_bar" data-w="' + pct + '"></i></span><button class="btn danger sm" id="cmp_cancel_btn" data-a="ccancel"' + (c.cancelling ? ' disabled' : '') + '>' + bicon('stop') + '<span>' + (c.cancelling ? 'Cancelling...' : 'Cancel') + '</span></button></div>';
    }
    var counts = { all: c.rows.length, diff: 0, src: 0, tgt: 0, same: 0 };
    c.rows.forEach(function (r) { counts[r.status]++; });
    var f = cResFilt(), page = slice(f, 'c2', 'c2');
    var appl = f.filter(canApply), allSel = appl.length > 0 && appl.every(function (r) { return c.apply[kOf(r)]; });
    var bkEnabled = !!S.def.dbBackup;
    var bkable = bkEnabled ? f.filter(canBackup) : [];
    var allBk = bkable.length > 0 && bkable.every(function (r) { return !!c.apply[kOf(r)] && !!c.bkMap[kOf(r)]; });
    var busyAp = !!c.applying;
    var bkDisTip = 'Enable sqlScriptToolkit.compareDbBackupEnabled in Settings to create backup copies in Target';
    h += '<div class="row"><button class="btn" data-a="cback">' + bicon('back') + '<span>Back to Selection</span></button><button class="btn" data-a="crun2">' + bicon('play') + '<span>Compare Again</span></button>' +
      '<span class="dim">Compared ' + c.rows.length + ' objects. Source is the reference: Apply updates Target to match.</span><span class="grow"></span>' +
      '<button class="btn' + (allBk ? ' bk-on' : '') + '" data-a="cbkall"' + (bkable.length && !busyAp ? '' : ' disabled') + ' title="' + esc(!bkEnabled ? bkDisTip : (allBk ? 'Unmark backup for all eligible objects' : 'Mark all eligible objects to create a backup in Target before applying')) + '">' + bicon('copy') + '<span>' + (allBk ? 'Clear Backups' : 'Backup All (' + bkable.length + ')') + '</span></button></div>';
    var fAll = isAllMap(c.f);
    h += '<div class="chips"><button class="chip' + (fAll ? ' on' : '') + '" data-a="cf" data-v="all">All <b>' + counts.all + '</b></button>';
    [['diff', 'Different'], ['src', 'Only in Source'], ['tgt', 'Only in Target'], ['same', 'Same']].forEach(function (x) {
      h += '<button class="chip' + (!fAll && c.f[x[0]] ? ' on' : '') + '" data-a="cf" data-v="' + x[0] + '">' + x[1] + ' <b>' + counts[x[0]] + '</b></button>';
    });
    h += '</div><div class="row"><div class="grow">' + searchInput('c_q2', c.q2, 'Filter objects by name...') + '</div></div>';
    h += '<div class="card"><table class="grid"><thead><tr><th class="ck"><input type="checkbox" data-a="caall"' + (allSel ? ' checked' : '') + (appl.length ? '' : ' disabled') + ' title="Select every result that can be applied"></th><th>Status</th><th>Type</th><th>Object</th><th class="n">Source</th><th class="n">Target</th><th class="bkth">Backup</th><th></th></tr></thead><tbody>';
    if (!page.length) { h += '<tr><td colspan="8" class="empty">' + (c.rows.length ? 'No objects match the filters.' : 'Nothing was compared.') + '</td></tr>'; }
    page.forEach(function (r) {
      var k = kOf(r), ok = canApply(r), on = !!c.apply[k], bkOk = bkEnabled && canBackup(r), bkOn = bkOk && on && !!c.bkMap[k];
      var tip = r.status === 'same' ? 'Objects are identical — nothing to apply'
        : (ok ? 'Mark to apply to Target'
          : (r.type === 'TABLE'
            ? (r.status === 'tgt' ? 'Tables cannot be dropped automatically to protect existing data' : 'Tables cannot be altered automatically to protect existing data — use Diff to migrate manually')
            : 'Cannot be applied automatically — use Diff to review and update manually'));
      var bkTip = !bkEnabled ? bkDisTip
        : (bkOk ? 'Create a backup copy of the current Target version before applying'
          : (r.type === 'TABLE' || r.type === 'TRIGGER' ? 'Database backup copies are not created for tables or triggers (triggers are backed up in Local Change History)' : 'No previous Target version to back up'));
      h += '<tr class="' + (on ? 'sel' : '') + '"><td class="ck' + (ok ? '' : ' dis') + '" title="' + esc(tip) + '"><input type="checkbox" data-a="capply" data-k="' + esc(k) + '"' + (on ? ' checked' : '') + (ok ? '' : ' disabled') + ' title="' + esc(tip) + '"></td>' +
        '<td><span class="pill s-' + r.status + '">' + SLBL[r.status] + '</span></td><td><span class="tcell">' + icon(r.type) + esc(ONE[r.type] || r.type) + '</span></td><td class="nm">' + esc(r.name) + '</td>' +
        '<td class="n">' + (r.status === 'tgt' ? '&mdash;' : kb(r.sl)) + '</td><td class="n">' + (r.status === 'src' ? '&mdash;' : kb(r.tl)) + '</td>' +
        '<td class="bkcell' + (bkOk ? '' : ' dis') + '" title="' + esc(bkTip) + '"><input type="checkbox" data-a="cbkrow" data-k="' + esc(k) + '"' + (bkOn ? ' checked' : '') + (bkOk ? '' : ' disabled') + ' title="' + esc(bkTip) + '"></td><td class="act">' +
        (r.status === 'diff' ? '<button class="btn sm" data-a="cdiff" data-k="' + esc(k) + '">' + bicon('diff') + '<span>Diff</span></button> ' : '') +
        '<button class="btn sm" data-a="cview" data-k="' + esc(k) + '">' + bicon('eye') + '<span>View</span></button></td></tr>';
    });
    var nSel = Object.keys(c.apply).filter(function (k) { return c.apply[k]; }).length;
    h += '</tbody></table>' + pager('c2', f.length, 'c2') +
      '<div class="applybar"><span>' + nSel + ' marked to apply</span><button class="link" data-a="cpick"' + (busyAp ? ' disabled' : '') + '>Select All Different</button><button class="link" data-a="cnone"' + (nSel && !busyAp ? '' : ' disabled') + '>Clear</button>' +
      '<span class="grow"></span><button class="btn" data-a="cscript"' + (nSel && !busyAp ? '' : ' disabled') + '>' + bicon('tab') + '<span>Open Script</span></button>' +
      '<button class="btn ok" data-a="capplygo"' + (nSel && !busyAp ? '' : ' disabled') + '>' + bicon('check') + '<span>Apply to Target...</span></button></div></div>';
    h += '<div class="note">Different procedures, functions, views, triggers and synonyms are applied with ALTER (a synonym with DROP and CREATE). Objects only in the source are created. Objects only in the target are dropped (not tables, assemblies or user-defined types). Different tables, sequences, types and assemblies are not changed automatically: use Diff.</div>';
    return h;
  }

  // ---------------------------------------------------------------- Compare History
  var CAT_INFO = {
    different: ['Different', 's-diff'],
    only_in_source: ['Only in Source', 's-src'],
    only_in_target: ['Only in Target', 's-tgt']
  };
  var TYPE_PLURAL = {
    tables: 'Tables', views: 'Views', procedures: 'Procedures', functions: 'Functions',
    triggers: 'Triggers', synonyms: 'Synonyms', sequences: 'Sequences', types: 'Types', assemblies: 'Assemblies', others: 'Others'
  };
  function fmtDay(d) {
    return d && d.length === 8 ? d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8) : d;
  }
  function countFiles(node) {
    var n = 0;
    if (node.files) { return node.files.length; }
    (node.pairs || node.cats || node.types || []).forEach(function (x) { n += countFiles(x); });
    return n;
  }
  function fmtPairHtml(p) {
    if (p.sourceLabel && p.targetLabel) {
      var sTxt = '<b>' + esc(p.sourceLabel) + '</b>' + (p.sourceDb ? ' / ' + esc(p.sourceDb) : '');
      var tTxt = '<b>' + esc(p.targetLabel) + '</b>' + (p.targetDb ? ' / ' + esc(p.targetDb) : '');
      return '<span class="pair-lbl"><span>' + sTxt + '</span><span class="parr">&rarr;</span><span>' + tTxt + '</span></span>';
    }
    return '<span>' + esc(p.name) + '</span>';
  }
  function renderHistory() {
    var hh = S.h, h = '';
    S.h.files = {};
    var df = typeof hh.daysFilter === 'number' ? hh.daysFilter : 7;
    h += '<div class="htop"><button class="btn" data-a="chistback">' + bicon('back') + '<span>Back to Compare</span></button>' +
      '<button class="btn" data-a="chistrefresh">' + bicon('refresh') + '<span>Refresh</span></button>' +
      '<label class="hdays" title="Show change history from the last N days (0 = show all)">Last <input class="hdays-in" id="hdays_in" type="text" inputmode="numeric" maxlength="4" value="' + esc(String(df)) + '"> days</label>' +
      '<button class="chip' + (df === 0 ? ' on' : '') + '" data-a="hdaysall" title="Show all saved change history">' + (df === 0 ? 'Showing All' : 'Show All') + '</button>' +
      (hh.retentionDays > 0 ? '<span class="hret" title="Configured in sqlScriptToolkit.compareLocalHistoryRetentionDays">Auto-delete &gt; ' + hh.retentionDays + 'd</span>' : '') +
      '</div>';
    if (hh.loading) {
      return h + '<div class="card sbusy"><div class="sbusy-l"><span class="spinner sm"></span><span>Reading local change history...</span></div></div>';
    }
    if (!hh.days || !hh.days.length) {
      var emptyTitle = df > 0 ? 'No Change History in the Last ' + df + (df === 1 ? ' Day' : ' Days') : 'No Local Change History Yet';
      var emptySub = df > 0
        ? 'Try increasing the days filter above or click Show All to view older snapshots.'
        : 'Previous versions of objects changed in Compare are saved here automatically while <b>sqlScriptToolkit.compareLocalHistoryEnabled</b> is enabled.';
      return h + '<div class="card empty-pane">' + bicon('history', 'ep-ico') + '<div class="ep-ttl">' + emptyTitle + '</div><div class="ep-sub">' + emptySub + '</div></div>';
    }
    var fid = 0;
    h += '<div class="card">';
    hh.days.forEach(function (d) {
      var dk = 'd|' + d.day, dOpen = !!hh.exp[dk];
      h += '<div class="tnode t-day' + (dOpen ? ' open' : '') + '" data-a="htog" data-k="' + esc(dk) + '">' + bicon('chevr', 'tchev') + bicon('folder') + '<span>' + esc(fmtDay(d.day)) + '</span><span class="tcnt">' + countFiles(d) + '</span></div>';
      if (!dOpen) { return; }
      d.pairs.forEach(function (p) {
        var pk = dk + '|' + p.name, pOpen = !!hh.exp[pk];
        h += '<div class="tnode t-pair' + (pOpen ? ' open' : '') + '" data-a="htog" data-k="' + esc(pk) + '">' + bicon('chevr', 'tchev') + bicon('compare') + fmtPairHtml(p) + '<span class="tcnt">' + countFiles(p) + '</span></div>';
        if (!pOpen) { return; }
        p.cats.forEach(function (cat) {
          var ck = pk + '|' + cat.name, cOpen = !!hh.exp[ck], ci = CAT_INFO[cat.name] || [cat.name, 's-none'];
          h += '<div class="tnode t-cat' + (cOpen ? ' open' : '') + '" data-a="htog" data-k="' + esc(ck) + '">' + bicon('chevr', 'tchev') + '<span class="pill ' + ci[1] + '">' + esc(ci[0]) + '</span><span class="tcnt">' + countFiles(cat) + '</span></div>';
          if (!cOpen) { return; }
          cat.types.forEach(function (tp) {
            var tk = ck + '|' + tp.name, tOpen = !!hh.exp[tk];
            h += '<div class="tnode t-type' + (tOpen ? ' open' : '') + '" data-a="htog" data-k="' + esc(tk) + '">' + bicon('chevr', 'tchev') + icon(tp.otype) + '<span>' + esc(TYPE_PLURAL[tp.name] || tp.name) + '</span><span class="tcnt">' + tp.files.length + '</span></div>';
            if (!tOpen) { return; }
            tp.files.forEach(function (f) {
              var id = 'f' + (++fid);
              var noAutoDrop = cat.name === 'only_in_source' && (f.objType === 'TABLE' || f.objType === 'ASSEMBLY');
              S.h.files[id] = {
                path: f.path, objName: f.objName, objType: f.objType, cat: cat.name,
                pair: p.name, sourceLabel: p.sourceLabel, sourceDb: p.sourceDb,
                targetLabel: p.targetLabel, targetDb: p.targetDb, targetKey: p.targetKey
              };
              h += '<div class="tfile">' + icon(f.objType) + '<span class="fnm">' + esc(f.objName) + '</span>' +
                (f.time ? '<span class="ftm">' + esc(f.time) + '</span>' : '') +
                (f.revertedAt ? '<span class="pill p-rev" title="Reverted on ' + esc(f.revertedTarget || '') + '">Reverted ' + esc(f.revertedAt) + '</span>' : '') +
                '<span class="fbtns">' +
                '<button class="btn sm" data-a="hdiff" data-k="' + id + '">' + bicon('diff') + '<span>Diff</span></button>' +
                '<button class="btn sm" data-a="hopen" data-k="' + id + '">' + bicon('tab') + '<span>Open in SQL Tab</span></button>' +
                '<button class="btn sm danger" data-a="hrevert" data-k="' + id + '"' + (noAutoDrop ? ' disabled title="Tables and assemblies cannot be dropped automatically — drop manually if needed"' : '') + '>' + bicon('undo') + '<span>Revert</span></button>' +
                '</span></div>';
            });
          });
        });
      });
    });
    return h + '</div>';
  }

  // ---------------------------------------------------------------- Backup Conflict Modal
  function renderModal() {
    var m = S.bkModal, wrap = el('modal'), box = el('mbox');
    if (!wrap || !box) { return; }
    if (!m) { wrap.className = ''; box.innerHTML = ''; return; }
    var allSkip = m.conflicts.every(function (x) { return m.choices[x.key] === 'skip'; });
    var allRep = m.conflicts.every(function (x) { return m.choices[x.key] === 'replace'; });
    var allNew = m.conflicts.every(function (x) { return m.choices[x.key] === 'new'; });
    var h = '<div class="mhead"><h3>Backup Name Conflicts in Target</h3><button class="btn sm" data-a="bkclose">Close</button></div>' +
      '<div class="mbody"><div class="mnote">The following backup objects already exist in the Target database. Choose what to do for each one:</div><div class="card"><table class="grid bkgrid"><thead><tr>' +
      '<th>Object</th><th>Existing Backup</th>' +
      '<th class="optc"><label><input type="checkbox" data-a="bkall" data-v="skip"' + (allSkip ? ' checked' : '') + '><span>Skip Backup</span></label></th>' +
      '<th class="optc"><label><input type="checkbox" data-a="bkall" data-v="replace"' + (allRep ? ' checked' : '') + '><span>Replace Current</span></label></th>' +
      '<th class="optc"><label><input type="checkbox" data-a="bkall" data-v="new"' + (allNew ? ' checked' : '') + '><span>Create New (_1, _2...)</span></label></th>' +
      '</tr></thead><tbody>';
    m.conflicts.forEach(function (x, i) {
      var ch = m.choices[x.key] || 'new';
      h += '<tr><td class="nm"><span class="tcell">' + icon(x.type) + esc(x.name) + '</span></td>' +
        '<td>' + esc(x.bkName) + '</td>' +
        '<td class="optc"><label><input type="radio" name="bkr_' + i + '" data-a="bkone" data-k="' + esc(x.key) + '" data-v="skip"' + (ch === 'skip' ? ' checked' : '') + '></label></td>' +
        '<td class="optc"><label><input type="radio" name="bkr_' + i + '" data-a="bkone" data-k="' + esc(x.key) + '" data-v="replace"' + (ch === 'replace' ? ' checked' : '') + '></label></td>' +
        '<td class="optc"><label><input type="radio" name="bkr_' + i + '" data-a="bkone" data-k="' + esc(x.key) + '" data-v="new"' + (ch === 'new' ? ' checked' : '') + '><span class="bksub">' + esc(x.newName) + '</span></label></td></tr>';
    });
    h += '</tbody></table></div></div>' +
      '<div class="mfoot"><button class="btn" data-a="bkclose">Cancel</button>' +
      '<button class="btn pri" data-a="bkgo">' + bicon('check') + '<span>' + (m.mode === 'script' ? 'Continue &amp; Open Script' : 'Continue &amp; Apply') + '</span></button></div>';
    box.innerHTML = h;
    wrap.className = 'show';
  }
  function renderOverlay() {
    var ap = S.c.applying, wrap = el('overlay'), box = el('obox');
    if (!wrap || !box) { return; }
    if (!ap) { wrap.className = ''; box.innerHTML = ''; return; }
    var title = ap.phase === 'exec' ? 'Applying Changes to Target' : (ap.mode === 'script' ? 'Preparing Deployment Script' : 'Preparing Changes');
    var pct = ap.total > 0 ? Math.min(100, Math.round((ap.done || 0) * 100 / ap.total)) : 0;
    var h = '<div class="ohead"><span class="spinner sm"></span><span>' + title + '</span></div>' +
      '<div class="osub">' + esc(ap.text || 'Working...') + (ap.current ? '<br><b>' + esc(ap.current) + '</b>' : '') + '</div>';
    if (ap.total > 0) {
      h += '<div class="bar"><i data-w="' + pct + '"></i></div>';
    }
    h += '<div class="ofoot"><button class="btn danger" data-a="capplycancel"' + (ap.cancelling ? ' disabled' : '') + '>' + bicon('stop') + '<span>' + (ap.cancelling ? 'Cancelling...' : 'Cancel') + '</span></button></div>';
    box.innerHTML = h;
    wrap.className = 'show';
    Array.prototype.forEach.call(box.querySelectorAll('.bar i'), function (i) { i.style.width = (i.getAttribute('data-w') || '0') + '%'; });
  }

  // ---------------------------------------------------------------- Search Code
  var SEARCH_TYPES = [['proc', 'Procedures'], ['func', 'Functions'], ['view', 'Views'], ['trig', 'Triggers'], ['jobs', 'Jobs']];
  var SEARCH_KEYS = SEARCH_TYPES.map(function (t) { return t[0]; });
  var GROUP_KEYS = GROUPS.map(function (g) { return g[0]; });
  var STATUS_KEYS = ['diff', 'src', 'tgt', 'same'];
  function searchFlags() {
    var out = {}, all = isAllMap(S.s.t);
    SEARCH_TYPES.forEach(function (t) { out[t[0]] = all || !!S.s.t[t[0]]; });
    return out;
  }
  function isJobsOnly() {
    var f = searchFlags();
    return !!(f.jobs && !f.proc && !f.func && !f.view && !f.trig);
  }
  function canClickSearch() {
    var s = S.s;
    return !!(s.q.trim() && !s.busy);
  }
  function canDoSearch() {
    var s = S.s;
    return !!(s.q.trim() && (isJobsOnly() || s.db) && !s.busy);
  }
  function renderSearch() {
    var s = S.s, h = '', jobsOnly = isJobsOnly();
    var hasClear = !!(s.res || s.q.trim() || S.err);
    h += '<div class="row"><div class="w230">' + dbInput('s_db', jobsOnly ? '' : s.db, jobsOnly ? 'All jobs (no database needed)' : 'Select a database...', jobsOnly, jobsOnly ? 'Searching SQL Server Agent jobs does not filter by database' : '') + dbList('s_db', S.dbs) + '</div>' +
      '<div class="grow">' + searchInput('s_q', s.q, jobsOnly ? 'Text to search in SQL Agent jobs...' : 'Text to search in object code and SQL Agent jobs...') + '</div>' +
      '<button class="btn pri" data-a="ssearch"' + (canClickSearch() ? '' : ' disabled') + '>' + bicon('searchCode') + '<span>Search</span></button>' +
      (s.busy ? '<button class="btn danger" data-a="scancel">' + bicon('stop') + '<span>Cancel</span></button>' : '') +
      '<button class="btn" data-a="sclear"' + (hasClear && !s.busy ? '' : ' disabled') + ' title="Clear the search query and results while keeping the selected database">' + bicon('clear') + '<span>Clear</span></button></div>';
    var cnt = s.res ? s.res.counts : null;
    var sAll = isAllMap(s.t);
    var totalCnt = cnt ? SEARCH_KEYS.reduce(function (acc, k) { return acc + (cnt[k] || 0); }, 0) : null;
    h += '<div class="chips"><span class="lbl">Types</span>' +
      '<button class="chip' + (sAll ? ' on' : '') + '" data-a="st" data-v="all">All' + (totalCnt != null ? ' <b>' + totalCnt + '</b>' : '') + '</button>';
    SEARCH_TYPES.forEach(function (t) {
      h += '<button class="chip' + (!sAll && s.t[t[0]] ? ' on' : '') + '" data-a="st" data-v="' + t[0] + '">' + t[1] + (cnt ? ' <b>' + (cnt[t[0]] || 0) + '</b>' : '') + '</button>';
    });
    h += '<span class="grow"></span><label class="chk"><input type="checkbox" data-a="smc"' + (s.mc ? ' checked' : '') + '>Match Case</label>' +
      '<label class="chk"><input type="checkbox" data-a="sww"' + (s.ww ? ' checked' : '') + '>Whole Word</label></div>';
    if (s.busy) {
      var scope = s.last && s.last.jobsOnly ? '<b>SQL Server Agent Jobs</b>' : '<b>' + esc(s.db) + '</b>';
      return h + '<div class="card sbusy"><div class="sbusy-l"><span class="spinner sm"></span><span>Searching for "' + esc(s.q) + '" in ' + scope + '...</span></div></div>';
    }
    if (!s.res) {
      return h + '<div class="card empty-pane">' + bicon('q', 'ep-ico') + '<div class="ep-ttl">Search Code</div><div class="ep-sub">Type the text to search inside stored procedures, functions, views, triggers and SQL Agent jobs, then press Search.</div></div>';
    }
    var r = s.res, nm = 0;
    r.objects.forEach(function (o) { nm += o.total; });
    var searchedText = (r.jobsSearched && !r.searched && !r.db)
      ? 'Searched ' + r.jobsSearched + ' SQL Agent jobs.'
      : 'Searched ' + r.searched + ' procedures, functions, views and triggers' + (r.jobsSearched ? ' and ' + r.jobsSearched + ' jobs' : '') + '.';
    h += '<div class="smeta"><span>' + r.objects.length + ' objects mention it, ' + nm + ' matches. ' + searchedText + (r.capped ? ' The list was capped at ' + r.capped + ' objects: refine the text.' : '') + '</span></div>';
    if (r.warn) { h += '<div class="msg warn">' + esc(r.warn) + '</div>'; }
    var page = slice(r.objects, 's', 's'), re = termRe();
    page.forEach(function (o) { h += resultBlock(o, re); });
    if (!r.objects.length) { h += '<div class="card empty-pane"><div class="ep-ttl">No Matches Found</div><div class="ep-sub">Try another term or enable more object types above.</div></div>'; }
    return h + '<div class="card">' + pager('s', r.objects.length, 's') + '</div>' + (r.db ? '<div class="note">Tables and columns are found through their dependencies, not through text.</div>' : '');
  }
  function resultBlock(o, re) {
    var k = kOf(o), open = !!S.s.open[k], h = '<div class="res"><div class="rh">' + icon(o.type) + '<span class="ttl">' + esc(o.name) + '</span><span class="dim">' + esc(ONE[o.type] || o.type) + ' &middot; ' + o.total + (o.total === 1 ? ' match' : ' matches') + (o.enabled === 'No' ? ' &middot; disabled' : '') + '</span><span class="btns">' +
      '<button class="btn sm" data-a="spv" data-k="' + esc(k) + '">' + bicon('eye') + '<span>' + (open ? 'Hide Preview' : 'Preview') + '</span></button>';
    if (o.type === 'JOB') { h += '<button class="btn sm" data-a="sgojob" data-id="' + esc(o.jobId) + '">' + bicon('job') + '<span>Go to Job</span></button>'; }
    else { h += '<button class="btn sm" data-a="sopen" data-k="' + esc(k) + '" data-line="' + (o.matches.length ? o.matches[0].line : 1) + '">' + bicon('tab') + '<span>Open in SQL Tab</span></button>'; }
    h += '</span></div>';
    var shown = o.matches.slice(0, 5);
    shown.forEach(function (m) {
      if (o.type === 'JOB') {
        h += '<div class="ln"><span class="no">' + esc(m.where) + '</span><span class="tx">' + markHtml(m.text, re) + '</span>' + (m.step ? '<button class="link go" data-a="sgostep" data-id="' + esc(o.jobId) + '" data-step="' + esc(m.step) + '">Go to Step &rarr;</button>' : '') + '</div>';
      } else {
        h += '<div class="ln"><span class="no">' + m.line + '</span><span class="tx">' + markHtml(m.text, re) + '</span></div>';
      }
    });
    if (o.total > shown.length) { h += '<div class="ln"><span class="no"></span><span class="dim">+ ' + (o.total - shown.length) + ' more (see the preview)</span></div>'; }
    if (open) { h += '<div class="pv">' + previewBody(o, re) + '</div>'; }
    return h + '</div>';
  }
  function previewBody(o, re) {
    var k = kOf(o);
    if (o.type === 'JOB') {
      var j = S.s.jobs[o.jobId];
      if (!j) { return '<span class="spinner sm"></span> Loading job...'; }
      if (j.error) { return '<span class="dim">' + esc(j.error) + '</span>'; }
      var i = j.info || {}, st = String(i.status || 'Never run'), h = '<div class="kv">' +
        '<div><div class="k">Status</div><span class="pill st-' + esc(st.split(' ')[0]) + '">' + esc(st) + '</span></div>' +
        '<div><div class="k">Enabled</div>' + esc(i.enabled || '') + '</div><div><div class="k">Last Run</div>' + esc(i.last_run || '-') + '</div><div><div class="k">Next Run</div>' + esc(i.next_run || '-') + '</div>' +
        '<div><div class="k">Owner</div>' + esc(i.owner || '-') + '</div><div><div class="k">Category</div>' + esc(i.category || '-') + '</div>' +
        '<div><div class="k">Created</div>' + esc(i.created || '-') + '</div><div><div class="k">Last Modified</div>' + esc(i.modified || '-') + '</div>' +
        '<div class="wide"><div class="k">Description</div>' + markHtml(i.description || '-', re) + '</div></div>';
      h += '<table class="mini"><thead><tr><th>#</th><th>Step</th><th>Type</th><th>Database</th><th></th></tr></thead><tbody>';
      j.steps.forEach(function (s) {
        var hitName = re && (re.lastIndex = 0, re.test(s.step_name));
        var hitCmd = re && s.command && (re.lastIndex = 0, re.test(s.command));
        var hit = hitName || hitCmd;
        var cmdEx = '';
        if (hitCmd) {
          re.lastIndex = 0;
          var cm = re.exec(s.command);
          if (cm) {
            var cFrom = Math.max(0, cm.index - 45);
            cmdEx = '<div class="dim">' + (cFrom > 0 ? '...' : '') + markHtml(s.command.slice(cFrom, cFrom + 160).trim(), re) + '</div>';
          }
        }
        h += '<tr class="' + (hit ? 'hit' : '') + '"><td>' + esc(s.step_id) + '</td><td>' + markHtml(s.step_name, re) + cmdEx + '</td><td>' + esc(s.subsystem) + '</td><td>' + esc(s.db) + '</td><td><button class="link" data-a="sgostep" data-id="' + esc(o.jobId) + '" data-step="' + esc(s.step_id) + '">Go to Step</button></td></tr>';
      });
      h += '</tbody></table>';
      if (j.scheds && j.scheds.length) {
        h += '<table class="mini"><thead><tr><th>Schedule</th><th>Enabled</th><th>Next Run</th></tr></thead><tbody>';
        j.scheds.forEach(function (s) { h += '<tr><td>' + esc(s.name) + '</td><td>' + esc(s.enabled) + '</td><td>' + esc(s.next_run || '-') + '</td></tr>'; });
        h += '</tbody></table>';
      }
      return h;
    }
    var d = S.s.defs[k];
    if (d == null) { return '<span class="spinner sm"></span> Loading script...'; }
    return '<pre class="code">' + markHtml(d, re) + '</pre>';
  }

  // ---------------------------------------------------------------- shell
  function renderTabs() {
    var T = [['browse', 'Browse', 'browse'], ['compare', 'Compare', 'compare'], ['search', 'Search Code', 'searchCode']];
    el('tabs').innerHTML = T.map(function (t) { return '<button class="tab' + (S.mode === t[0] ? ' on' : '') + '" data-a="mode" data-v="' + t[0] + '">' + bicon(t[2]) + '<span>' + t[1] + '</span></button>'; }).join('');
  }
  function renderLoad() {
    el('loadline').innerHTML = S.busy ? '<span class="spinner sm"></span><span>' + esc(S.busyText || 'Loading...') + '</span>' : '';
  }
  var msgTimer = null;
  function showBanner(text, kind, autoMs) {
    if (msgTimer) { clearTimeout(msgTimer); msgTimer = null; }
    S.err = text || '';
    S.errKind = kind || 'err';
    if (S.err && autoMs > 0) {
      msgTimer = setTimeout(function () {
        msgTimer = null;
        if (S.err) { S.err = ''; render(); }
      }, autoMs);
    }
  }
  function updateCmpProgressDom() {
    var c = S.c, p = c.prog || { done: 0, total: 0 }, pct = p.total ? Math.round(p.done * 100 / p.total) : 0;
    var txt = el('cmp_prog_txt'), bar = el('cmp_prog_bar'), btn = el('cmp_cancel_btn');
    if (txt) { txt.textContent = c.cancelling ? 'Cancelling comparison...' : 'Compared ' + p.done + ' of ' + p.total + ' objects'; }
    if (bar) { bar.style.width = pct + '%'; }
    if (btn) {
      btn.disabled = !!c.cancelling;
      var sp = btn.querySelector('span');
      if (sp) { sp.textContent = c.cancelling ? 'Cancelling...' : 'Cancel'; }
    }
  }
  function render() {
    var ae = document.activeElement, id = ae && ae.id ? ae.id : '', ss = 0, se = 0, hasSel = false;
    if (id && ae.selectionStart != null) { ss = ae.selectionStart; se = ae.selectionEnd; hasSel = true; }
    var prevPre = document.querySelector('.code-box pre.code');
    var preTop = prevPre ? prevPre.scrollTop : 0, preLeft = prevPre ? prevPre.scrollLeft : 0;
    var prevSelList = document.querySelector('.lsel-list');
    var selTop = prevSelList ? prevSelList.scrollTop : 0;
    renderTabs(); renderLoad();
    el('sub').textContent = label + (S.updated ? ' · Updated ' + S.updated : '');
    var msgEl = el('msg');
    if (S.err) {
      msgEl.className = 'msg ' + (S.errKind === 'warn' ? 'warn' : 'err');
      msgEl.innerHTML = '<span>' + esc(S.err) + '</span><button class="msg-x" type="button" data-a="msgclose" title="Dismiss">&times;</button>';
    } else {
      msgEl.className = 'msg';
      msgEl.innerHTML = '';
    }
    el('view').innerHTML = S.mode === 'browse' ? renderBrowse() : (S.mode === 'compare' ? renderCompare() : renderSearch());
    var fid = nextFocus || id;
    var hadNext = !!nextFocus;
    nextFocus = '';
    if (fid) {
      var n = el(fid);
      if (n && !n.disabled) {
        n.focus();
        if (!hadNext && hasSel && fid === id) { try { n.setSelectionRange(ss, se); } catch (x) { /* ignored */ } }
      }
    }
    // bars get their width here (the CSP blocks inline styles)
    Array.prototype.forEach.call(document.querySelectorAll('.bar i'), function (i) { i.style.width = (i.getAttribute('data-w') || '0') + '%'; });
    syncBrowseHeights();
    var newPre = document.querySelector('.code-box pre.code');
    if (newPre) { newPre.scrollTop = preTop; newPre.scrollLeft = preLeft; }
    var newSelList = document.querySelector('.lsel-list');
    if (newSelList) { newSelList.scrollTop = selTop; }
    renderModal();
    renderOverlay();
  }

  // ---------------------------------------------------------------- events
  document.addEventListener('click', function (e) {
    if (e.target && e.target.id === 'modal' && S.bkModal) { S.bkModal = null; renderModal(); return; }
    var t = e.target.closest('[data-a]');
    if (!t) { return; }
    var a = t.getAttribute('data-a'), v = t.getAttribute('data-v'), k = t.getAttribute('data-k');
    var b = S.b, c = S.c, s = S.s;
    switch (a) {
      case 'mode':
        S.mode = v;
        hideDbPop();
        if (v === 'browse') { nextFocus = S.b.loaded ? 'b_q' : (S.dbs !== null ? 'b_db' : ''); }
        else if (v === 'compare' && S.c.phase === 'setup') { nextFocus = S.c.loaded ? 'c_q' : (S.dbs !== null ? 'c_sdb' : ''); }
        else if (v === 'search') { nextFocus = isJobsOnly() ? 's_q' : (S.dbs !== null ? 's_db' : ''); }
        render();
        if (v !== 'browse') { ensureDbs(); }
        return;
      case 'msgclose': showBanner(''); render(); return;
      case 'pg': PG[k].page = parseInt(v, 10); render(); return;
      case 'pgall': PG[k].all = !PG[k].all; if (k === 'b') { S.b.codeH = 0; } PG[k].page = 1; render(); return;
      // browse
      case 'breload': loadObjects(); return;
      case 'grp': b.g = toggleMapKey(b.g, v, GROUP_KEYS); PG.b.page = 1; render(); return;
      case 'sch': {
        if (v === '__ALL__') { b.sch = {}; }
        else {
          var schSet = {}, schKeys = [];
          b.objs.forEach(function (o) { if (!schSet[o.schema]) { schSet[o.schema] = 1; schKeys.push(o.schema); } });
          b.sch = toggleMapKey(b.sch, v, schKeys);
        }
        PG.b.page = 1; render(); return;
      }
      case 'selall': {
        var bf = bFilt(), every = bf.every(function (o) { return b.sel[kOf(o)]; });
        bf.forEach(function (o) { if (every) { delete b.sel[kOf(o)]; } else { b.sel[kOf(o)] = true; } });
        requestPreview(); render(); return;
      }
      case 'clear': b.sel = {}; requestPreview(); render(); return;
      case 'row': if (b.sel[k]) { delete b.sel[k]; } else { b.sel[k] = true; } requestPreview(); render(); return;
      case 'optdb': b.opts.useDb = !b.opts.useDb; requestPreview(); render(); return;
      case 'optalter': b.opts.alter = !b.opts.alter; requestPreview(); render(); return;
      case 'optsingle': b.opts.single = !b.opts.single; render(); return;
      case 'bcopy': buildAction('copy'); return;
      case 'bopen': buildAction('open'); return;
      case 'bsave': buildAction('save'); return;
      case 'bfind':
        if (b.find.open) { b.find.open = false; render(); } else { openBrowseFind(); }
        return;
      case 'bfindclose': b.find.open = false; render(); return;
      case 'bfindmc': b.find.mc = !b.find.mc; b.find.idx = 0; updateBrowseFindDom(0); return;
      case 'bfindprev': updateBrowseFindDom(-1); return;
      case 'bfindnext': updateBrowseFindDom(1); return;
      // compare
      case 'ctarget': post({ type: 'pickTarget' }); return;
      case 'cload': loadCompare(); return;
      case 'cgrp': c.g = toggleMapKey(c.g, v, GROUP_KEYS); PG.c1.page = 1; render(); return;
      case 'cselall': {
        var cf = cSetupFilt(), ev = cf.every(function (o) { return c.inc[kOf(o)]; });
        cf.forEach(function (o) { if (ev) { delete c.inc[kOf(o)]; } else { c.inc[kOf(o)] = true; } });
        render(); return;
      }
      case 'cclear': c.inc = {}; render(); return;
      case 'cinc': if (c.inc[k]) { delete c.inc[k]; } else { c.inc[k] = true; } render(); return;
      case 'crun': case 'crun2': runCompare(a === 'crun2'); return;
      case 'ccancel':
        if (!c.running || c.cancelling) { return; }
        c.cancelling = true;
        post({ type: 'cmpCancel' });
        updateCmpProgressDom();
        return;
      case 'cback': c.phase = 'setup'; render(); return;
      case 'cf': c.f = toggleMapKey(c.f, v, STATUS_KEYS); PG.c2.page = 1; render(); return;
      case 'caall': {
        var ap = cResFilt().filter(canApply), evr = ap.every(function (r) { return c.apply[kOf(r)]; });
        ap.forEach(function (r) {
          var rk = kOf(r);
          c.apply[rk] = !evr;
          if (evr) { delete c.bkMap[rk]; }
        });
        render(); return;
      }
      case 'capply':
        c.apply[k] = !c.apply[k];
        if (!c.apply[k]) { delete c.bkMap[k]; }
        render(); return;
      case 'cpick': c.rows.forEach(function (r) { if (r.status === 'diff' && canApply(r)) { c.apply[kOf(r)] = true; } }); render(); return;
      case 'cnone': c.apply = {}; c.bkMap = {}; render(); return;
      case 'cdiff': case 'cview': {
        var row = c.rows.filter(function (r) { return kOf(r) === k; })[0];
        if (row) { post({ type: a === 'cdiff' ? 'cmpDiff' : 'cmpView', sdb: c.sdb, tdb: c.tdb, name: row.name, otype: row.type, status: row.status }); }
        return;
      }
      case 'cscript':
      case 'capplygo': {
        if (c.applying) { return; }
        var chosen = c.rows.filter(function (r) { return c.apply[kOf(r)] && canApply(r); });
        if (chosen.length) {
          var isScript = a === 'cscript';
          c.applying = {
            phase: 'prep', mode: isScript ? 'script' : 'apply',
            text: isScript ? 'Reading scripts...' : 'Reading scripts to apply...',
            done: 0, total: chosen.length, current: '', cancelling: false
          };
          render();
          post({
            type: isScript ? 'cmpScript' : 'cmpApply',
            sdb: c.sdb, tdb: c.tdb,
            items: chosen.map(function (r) { return { name: r.name, type: r.type, status: r.status, backup: !!(c.bkMap[kOf(r)] && canBackup(r)) }; })
          });
        }
        return;
      }
      case 'capplycancel': {
        if (!c.applying || c.applying.cancelling) { return; }
        c.applying.cancelling = true;
        c.applying.text = 'Cancelling execution...';
        renderOverlay();
        post({ type: 'cmpApplyCancel' });
        return;
      }
      case 'cbkall': {
        if (!S.def.dbBackup) { return; }
        var bkList = cResFilt().filter(canBackup);
        if (!bkList.length) { return; }
        var allB = bkList.every(function (r) { return !!c.apply[kOf(r)] && !!c.bkMap[kOf(r)]; });
        bkList.forEach(function (r) {
          var rk = kOf(r);
          if (allB) { delete c.bkMap[rk]; }
          else { c.apply[rk] = true; c.bkMap[rk] = true; }
        });
        render(); return;
      }
      case 'cbkrow': {
        if (!S.def.dbBackup) { return; }
        if (c.bkMap[k]) { delete c.bkMap[k]; }
        else { c.bkMap[k] = true; c.apply[k] = true; }
        render(); return;
      }
      case 'chist':
        c.prevPhase = c.phase === 'history' ? c.prevPhase : c.phase;
        c.phase = 'history'; S.h.loading = true; post({ type: 'historyLoad' }); render(); return;
      case 'chistback': c.phase = c.prevPhase || 'setup'; render(); return;
      case 'chistrefresh': S.h.loading = true; post({ type: 'historyLoad' }); render(); return;
      case 'hdaysall':
        S.h.daysFilter = S.h.daysFilter === 0 ? 7 : 0;
        S.h.loading = true;
        post({ type: 'historyDays', days: S.h.daysFilter });
        render(); return;
      case 'htog': S.h.exp[k] = !S.h.exp[k]; render(); return;
      case 'hopen': {
        var hf1 = S.h.files[k];
        if (hf1) { post({ type: 'historyOpen', path: hf1.path }); }
        return;
      }
      case 'hdiff': {
        var hf2 = S.h.files[k];
        if (hf2) {
          post({
            type: 'historyDiff', path: hf2.path, objName: hf2.objName, objType: hf2.objType,
            targetLabel: hf2.targetLabel, targetDb: hf2.targetDb, targetKey: hf2.targetKey
          });
        }
        return;
      }
      case 'hrevert': {
        var hf3 = S.h.files[k];
        if (hf3) {
          post({
            type: 'historyRevert', path: hf3.path, objName: hf3.objName, objType: hf3.objType, cat: hf3.cat,
            pair: hf3.pair, sourceLabel: hf3.sourceLabel, sourceDb: hf3.sourceDb,
            targetLabel: hf3.targetLabel, targetDb: hf3.targetDb, targetKey: hf3.targetKey
          });
        }
        return;
      }
      case 'bkall': {
        if (!S.bkModal) { return; }
        S.bkModal.conflicts.forEach(function (x) { S.bkModal.choices[x.key] = v; });
        renderModal(); return;
      }
      case 'bkone': {
        if (!S.bkModal) { return; }
        S.bkModal.choices[k] = v;
        renderModal(); return;
      }
      case 'bkclose': S.bkModal = null; renderModal(); return;
      case 'bkgo': {
        if (!S.bkModal || c.applying) { return; }
        var bm = S.bkModal, res = {};
        bm.conflicts.forEach(function (x) {
          var act = bm.choices[x.key] || 'new';
          res[x.key] = { action: act, name: act === 'new' ? x.newName : x.bkName };
        });
        var chosen2 = c.rows.filter(function (r) { return c.apply[kOf(r)] && canApply(r); });
        S.bkModal = null;
        if (chosen2.length) {
          var isScript2 = bm.mode === 'script';
          c.applying = {
            phase: 'prep', mode: isScript2 ? 'script' : 'apply',
            text: isScript2 ? 'Preparing script with backup selections...' : 'Preparing changes with backup selections...',
            done: 0, total: chosen2.length, current: '', cancelling: false
          };
          render();
          post({
            type: isScript2 ? 'cmpScript' : 'cmpApply', sdb: c.sdb, tdb: c.tdb, suffix: bm.suffix, resolutions: res,
            items: chosen2.map(function (r) { return { name: r.name, type: r.type, status: r.status, backup: !!(c.bkMap[kOf(r)] && canBackup(r)) }; })
          });
        } else {
          renderModal();
        }
        return;
      }
      // search
      case 'st': s.t = toggleMapKey(s.t, v, SEARCH_KEYS); showBanner(''); render(); return;
      case 'smc': s.mc = !s.mc; if (s.res && canDoSearch()) { doSearch(); } else { render(); } return;
      case 'sww': s.ww = !s.ww; if (s.res && canDoSearch()) { doSearch(); } else { render(); } return;
      case 'ssearch': doSearch(); return;
      case 'scancel': cancelSearch(); return;
      case 'sclear':
        s.q = ''; s.res = null; s.open = {}; s.defs = {}; s.jobs = {}; showBanner(''); PG.s = { page: 1, all: false };
        render(); return;
      case 'spv': {
        s.open[k] = !s.open[k];
        var o = s.res.objects.filter(function (x) { return kOf(x) === k; })[0];
        if (s.open[k] && o) {
          if (o.type === 'JOB') { if (!s.jobs[o.jobId]) { post({ type: 'jobView', jobId: o.jobId }); } }
          else if (s.defs[k] == null) { post({ type: 'defView', db: s.res.db, name: o.name, otype: o.type }); }
        }
        render(); return;
      }
      case 'sopen': post({ type: 'openObject', db: s.res.db, name: k.slice(k.indexOf('|') + 1), otype: k.slice(0, k.indexOf('|')), line: parseInt(t.getAttribute('data-line'), 10) || 1 }); return;
      case 'sgojob': post({ type: 'jobGeneral', jobId: t.getAttribute('data-id') }); return;
      case 'sgostep': post({ type: 'jobStep', jobId: t.getAttribute('data-id'), stepId: t.getAttribute('data-step') }); return;
    }
  });

  function handleTopInput(e, kind) {
    var raw = e.target.value, clean = digitsOnly(raw);
    if (clean !== raw) {
      var pos = e.target.selectionStart || 0;
      var leftClean = digitsOnly(raw.slice(0, pos)).length;
      e.target.value = clean;
      try { e.target.setSelectionRange(leftClean, leftClean); } catch (x) { /* ignored */ }
    }
    if (kind === 'b') { S.b.top = clean; S.b.codeH = 0; PG.b.page = 1; }
    else if (kind === 'c1') { S.c.top1 = clean; PG.c1.page = 1; }
    else if (kind === 'c2') { S.c.top2 = clean; PG.c2.page = 1; }
    else if (kind === 's') { S.s.top = clean; PG.s.page = 1; }
    render();
  }

  document.addEventListener('focusin', function (e) {
    var t = e.target;
    if (t && t.getAttribute && t.getAttribute('data-combo')) {
      t.select();
      showDbPop(t, '');
    }
  });
  document.addEventListener('focusout', function (e) {
    var t = e.target;
    if (t && t.getAttribute && t.getAttribute('data-combo')) {
      if (t.getAttribute('data-picked')) { t.removeAttribute('data-picked'); return; }
      var id = t.getAttribute('data-combo'), exact = dbExact(comboList(id), t.value);
      hideDbPop();
      if (exact && exact !== comboVal(id)) {
        setComboVal(id, exact);
      } else {
        t.value = comboVal(id);
      }
    }
  });
  document.addEventListener('scroll', function (e) {
    if (POP.id && e.target !== el('dbpop')) { hideDbPop(); }
  }, true);
  var DRAG = null;
  document.addEventListener('mousedown', function (e) {
    var rszX = e.target.closest ? e.target.closest('[data-resize="bsplit"]') : null;
    if (rszX) {
      var spEl = document.querySelector('.split');
      var cardEl = document.querySelector('.split > .card');
      if (spEl && cardEl) {
        e.preventDefault();
        DRAG = { kind: 'x', startX: e.clientX, startW: cardEl.getBoundingClientRect().width, sp: spEl };
        document.body.classList.add('resizing-x');
      }
      return;
    }
    var rsz = e.target.closest ? e.target.closest('[data-resize="bcode"]') : null;
    if (rsz) {
      var pre = document.querySelector('.code-box pre.code');
      if (pre) {
        e.preventDefault();
        DRAG = { kind: 'y', startY: e.clientY, startH: pre.getBoundingClientRect().height };
        document.body.classList.add('resizing');
      }
      return;
    }
    var opt = e.target.closest ? e.target.closest('#dbpop .dbopt[data-dbi]') : null;
    if (opt) { e.preventDefault(); pickDb(parseInt(opt.getAttribute('data-dbi'), 10)); return; }
    var btn = e.target.closest ? e.target.closest('[data-combobtn]') : null;
    if (btn) {
      if (btn.disabled) { return; }
      e.preventDefault();
      var cid = btn.getAttribute('data-combobtn'), cinp = el(cid);
      if (POP.id === cid) { hideDbPop(); if (cinp) { cinp.blur(); } }
      else if (cinp) { cinp.focus(); }
    }
  });
  document.addEventListener('mousemove', function (e) {
    if (!DRAG) { return; }
    if (DRAG.kind === 'x') {
      var nw = clampSplitW(DRAG.startW + (e.clientX - DRAG.startX), DRAG.sp);
      S.b.splitW = nw;
      DRAG.sp.style.setProperty('--split-w', nw + 'px');
      syncBrowseHeights();
      return;
    }
    var nh = Math.max(140, Math.round(DRAG.startH + (e.clientY - DRAG.startY)));
    S.b.codeH = nh;
    var pre = document.querySelector('.code-box pre.code');
    if (pre) { pre.style.height = nh + 'px'; }
  });
  document.addEventListener('mouseup', function () {
    if (DRAG) {
      DRAG = null;
      document.body.classList.remove('resizing');
      document.body.classList.remove('resizing-x');
    }
  });
  window.addEventListener('resize', function () { hideDbPop(); syncBrowseHeights(); });

  document.addEventListener('input', function (e) {
    var id = e.target.id;
    if (e.target.getAttribute && e.target.getAttribute('data-combo')) {
      showDbPop(e.target, e.target.value);
      return;
    }
    if (id === 'b_find') { S.b.find.q = e.target.value; S.b.find.idx = 0; updateBrowseFindDom(0); }
    else if (id === 'b_q') { S.b.q = e.target.value; PG.b.page = 1; render(); }
    else if (id === 'c_q') { S.c.q = e.target.value; PG.c1.page = 1; render(); }
    else if (id === 'c_q2') { S.c.q2 = e.target.value; PG.c2.page = 1; render(); }
    else if (id === 's_q') {
      S.s.q = e.target.value;
      var bt = document.querySelector('[data-a=ssearch]');
      if (bt) { bt.disabled = !canClickSearch(); }
      var cl = document.querySelector('[data-a=sclear]');
      if (cl) { cl.disabled = !(S.s.res || S.s.q.trim() || S.err) || S.s.busy; }
    }
    else if (id === 'top_b') { handleTopInput(e, 'b'); }
    else if (id === 'top_c1') { handleTopInput(e, 'c1'); }
    else if (id === 'top_c2') { handleTopInput(e, 'c2'); }
    else if (id === 'top_s') { handleTopInput(e, 's'); }
    else if (id === 'hdays_in') {
      var cleanD = digitsOnly(e.target.value);
      if (cleanD !== e.target.value) { e.target.value = cleanD; }
    }
  });
  function applyHistoryDaysInput(inp) {
    var n = parseInt(digitsOnly(inp.value), 10);
    if (isNaN(n)) { n = 7; }
    S.h.daysFilter = n;
    S.h.loading = true;
    post({ type: 'historyDays', days: n });
    render();
  }
  document.addEventListener('change', function (e) {
    if (e.target && e.target.id === 'hdays_in') { applyHistoryDaysInput(e.target); }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && S.bkModal) { S.bkModal = null; renderModal(); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && String(e.key || '').toLowerCase() === 'f') {
      if (S.mode === 'browse' && selList().length) {
        e.preventDefault();
        e.stopPropagation();
        openBrowseFind();
        return;
      }
    }
    if (S.mode === 'browse' && S.b.find.open) {
      if (e.key === 'Escape') { e.preventDefault(); S.b.find.open = false; render(); return; }
      if (e.key === 'F3' || (e.key === 'Enter' && e.target.id === 'b_find')) {
        e.preventDefault();
        updateBrowseFindDom(e.shiftKey ? -1 : 1);
        return;
      }
    }
    if (e.target.getAttribute && e.target.getAttribute('data-combo')) {
      if (e.key === 'ArrowDown') { e.preventDefault(); moveDbIdx(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); moveDbIdx(-1); }
      else if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
        e.preventDefault();
        var cid = e.target.id;
        if (POP.items.length) { pickDb(POP.idx >= 0 ? POP.idx : 0, true); }
        else {
          var ex = dbExact(comboList(cid), e.target.value) || comboVal(cid);
          hideDbPop();
          if (ex) { e.target.value = ex; e.target.setAttribute('data-picked', '1'); e.target.blur(); setComboVal(cid, ex, true); }
        }
      }
      else if (e.key === 'Escape') { e.preventDefault(); e.target.value = comboVal(e.target.id); hideDbPop(); e.target.blur(); }
      return;
    }
    if (e.key === 'Enter' && (e.target.id === 'hdays_in')) { e.preventDefault(); applyHistoryDaysInput(e.target); return; }
    if (e.key === 'Enter' && (e.target.id === 's_q')) { e.preventDefault(); doSearch(); }
  });
  el('reload').addEventListener('click', function () { post({ type: 'reloadPanel' }); });
  el('change').addEventListener('click', function () { post({ type: 'changeConnection' }); });

  function ensureDbs() {
    if (S.dbs === null) { S.dbs = []; post({ type: 'databases' }); }
    if (S.mode === 'compare' && S.c.tdbs === null) { S.c.tdbs = []; post({ type: 'tdatabases' }); }
  }
  function loadCompare() {
    var c = S.c;
    c.loaded = false; c.objs = []; c.hiddenBk = 0; c.inc = {}; c.rows = []; c.apply = {}; c.bkMap = {}; c.phase = 'setup'; resetPages();
    post({ type: 'cmpLoad', sdb: c.sdb, tdb: c.tdb });
    render();
  }
  function runCompare(again) {
    var c = S.c;
    var list = again ? c.rows.map(function (r) { return { name: r.name, type: r.type, s: r.status !== 'tgt', t: r.status !== 'src' }; })
                     : cSelected();
    if (!list.length) { return; }
    c.phase = 'results'; c.running = true; c.cancelling = false; c.prog = { done: 0, total: list.length }; c.rows = []; c.apply = {}; c.bkMap = {}; c.f = {}; c.q2 = ''; resetPages();
    post({ type: 'cmpRun', sdb: c.sdb, tdb: c.tdb, items: list.map(function (o) { return { name: o.name, type: o.type, s: !!o.s, t: !!o.t }; }) });
    render();
  }
  function doSearch() {
    var s = S.s, jobsOnly = isJobsOnly();
    if (!s.q.trim() || s.busy) { return; }
    if (!parseWildcard(s.q).hasLiteral) {
      showBanner('Include at least one character besides % wildcards (use ' + BS + '% for a literal %).', 'err', 30000);
      render();
      var qEl = el('s_q');
      if (qEl) { qEl.focus(); }
      return;
    }
    if (!jobsOnly && !s.db) {
      showBanner('Please select a database to search procedures, functions, views or triggers.', 'err', 30000);
      render();
      var dbEl = el('s_db');
      if (dbEl && !dbEl.disabled) { dbEl.focus(); }
      return;
    }
    s.last = { q: s.q, mc: s.mc, ww: s.ww, jobsOnly: jobsOnly };
    s.busy = true; s.res = null; s.open = {}; s.defs = {}; s.jobs = {}; showBanner(''); PG.s = { page: 1, all: false };
    post({ type: 'search', q: s.q, db: jobsOnly ? '' : s.db, t: searchFlags(), mc: s.mc, ww: s.ww });
    render();
  }
  function cancelSearch() {
    if (!S.s.busy) { return; }
    S.s.busy = false;
    post({ type: 'searchCancel' });
    render();
  }

  window.addEventListener('message', function (e) {
    var m = e.data, b = S.b, c = S.c, s = S.s;
    switch (m.type) {
      case 'init': S.def = m.defaults; b.opts.useDb = m.defaults.useDb; b.opts.alter = m.defaults.alter; if (m.color) { document.documentElement.style.setProperty('--pill', m.color); } break;
      case 'config': S.def.dbBackup = !!m.dbBackupEnabled; if (!S.def.dbBackup) { c.bkMap = {}; } break;
      case 'color': if (m.color) { document.documentElement.style.setProperty('--pill', m.color); } return;
      case 'connection':
        label = m.label; if (m.color) { document.documentElement.style.setProperty('--pill', m.color); }
        resetPanelState(true); ensureDbs(); break;
      case 'reload':
        resetPanelState(false); render(); post({ type: 'ready' }); ensureDbs(); return;
      case 'databases':
        S.dbs = m.list;
        if (m.defaultDb) {
          if (!S.b.db) { S.b.db = m.defaultDb; loadObjects(); }
          if (!S.c.sdb) { S.c.sdb = m.defaultDb; }
          if (!S.s.db) { S.s.db = m.defaultDb; }
        }
        if (S.mode === 'browse' && !S.b.loaded) { nextFocus = 'b_db'; }
        else if (S.mode === 'compare' && c.phase === 'setup' && !c.loaded) { nextFocus = 'c_sdb'; }
        else if (S.mode === 'search' && !s.res && !isJobsOnly()) { nextFocus = 's_db'; }
        if (POP.id && POP.id !== 'c_tdb' && el(POP.id)) { showDbPop(el(POP.id), el(POP.id).value); }
        break;
      case 'tdatabases':
        c.tdbs = m.list; if (m.defaultDb && !c.tdb) { c.tdb = m.defaultDb; }
        if (POP.id === 'c_tdb' && el('c_tdb')) { showDbPop(el('c_tdb'), el('c_tdb').value); }
        break;
      case 'target':
        c.tLabel = m.label; c.tdbs = m.list || []; c.tdb = m.defaultDb || ''; c.loaded = false;
        if (c.phase !== 'history') { c.phase = 'setup'; nextFocus = 'c_tdb'; }
        if (m.color) { document.documentElement.style.setProperty('--tpill', m.color); } else { document.documentElement.style.removeProperty('--tpill'); } break;
      case 'busy': S.busy = Math.max(0, S.busy + (m.on ? 1 : -1)); S.busyText = m.on ? m.text : S.busyText; break;
      case 'error': showBanner(m.message || '', 'err', 30000); break;
      case 'objects':
        if (m.db !== b.db) { return; }
        b.objs = m.rows.map(function (o) { return { name: o.name, type: o.type, schema: schemaOf(o.name) }; });
        b.loaded = true; S.updated = stamp(new Date()); showBanner('');
        if (S.mode === 'browse') { hideDbPop(); nextFocus = 'b_q'; }
        break;
      case 'preview':
        if (m.req !== b.prev.req) { return; }
        b.prev.loading = false; b.prev.text = m.text; b.prev.note = m.shown < m.total ? 'Showing the first ' + m.shown + ' of ' + m.total + ' selected objects. Copy, Open and Save include all of them.' : '';
        b.find.idx = 0; break;
      case 'cmpObjects':
        if (m.sdb !== c.sdb || m.tdb !== c.tdb) { return; }
        c.objs = m.rows; c.hiddenBk = m.hiddenBackups || 0; c.loaded = true; c.inc = {}; S.updated = stamp(new Date());
        if (S.mode === 'compare' && c.phase === 'setup') { nextFocus = 'c_q'; }
        break;
      case 'cmpProgress':
        if (c.running && !c.cancelling) { c.prog = { done: m.done, total: m.total }; updateCmpProgressDom(); }
        return;
      case 'cmpDone':
        c.running = false; c.cancelling = false; c.rows = m.rows; c.f = {}; S.updated = stamp(new Date());
        if (m.cancelled) { showBanner('The comparison was cancelled: only ' + m.rows.length + ' objects were compared.', 'warn', 30000); } break;
      case 'cmpRecompare':
        if (S.mode === 'compare' && c.phase === 'results' && c.rows.length) { runCompare(true); }
        return;
      case 'applyState':
        if (m.phase === 'done') { c.applying = null; render(); return; }
        c.applying = {
          phase: m.phase || 'prep', mode: m.mode || (c.applying ? c.applying.mode : 'apply'),
          text: m.text || '', done: m.done || 0, total: m.total || 0,
          current: m.current || '', cancelling: c.applying ? !!c.applying.cancelling : false
        };
        renderOverlay(); return;
      case 'applyResult': {
        c.applying = null;
        var okKeys = {};
        m.results.forEach(function (r) { if (r.ok) { okKeys[r.type + '|' + r.name] = true; } });
        c.rows = c.rows.filter(function (r) { return !(okKeys[kOf(r)] && r.status === 'tgt'); }).map(function (r) {
          if (okKeys[kOf(r)] && r.status !== 'tgt') { r.status = 'same'; r.tl = r.sl; }
          return r;
        });
        c.apply = {}; c.bkMap = {}; break;
      }
      case 'cmpBkConflicts': {
        c.applying = null;
        var chMap = {};
        (m.conflicts || []).forEach(function (x) { chMap[x.key] = 'new'; });
        S.bkModal = { conflicts: m.conflicts || [], suffix: m.suffix || '', mode: m.mode || 'apply', choices: chMap };
        render(); return;
      }
      case 'historyData': {
        S.h.loading = false;
        S.h.root = m.root || '';
        if (typeof m.daysFilter === 'number') { S.h.daysFilter = m.daysFilter; }
        if (typeof m.retentionDays === 'number') { S.h.retentionDays = m.retentionDays; }
        S.h.days = m.days || [];
        if (S.h.days.length && !Object.keys(S.h.exp).length) {
          var d0 = S.h.days[0], dk0 = 'd|' + d0.day;
          S.h.exp[dk0] = true;
          (d0.pairs || []).forEach(function (p) {
            var pk0 = dk0 + '|' + p.name;
            S.h.exp[pk0] = true;
            (p.cats || []).forEach(function (ct) {
              var ck0 = pk0 + '|' + ct.name;
              S.h.exp[ck0] = true;
              (ct.types || []).forEach(function (tp) { S.h.exp[ck0 + '|' + tp.name] = true; });
            });
          });
        }
        break;
      }
      case 'searchResult': s.busy = false; s.res = m; break;
      case 'searchError': s.busy = false; showBanner(m.message || '', 'err', 30000); break;
      case 'searchCancelled': s.busy = false; break;
      case 'defView': s.defs[m.otype + '|' + m.name] = m.text; break;
      case 'jobView': s.jobs[m.jobId] = m; break;
    }
    render();
  });

  render();
  post({ type: 'ready' });
  ensureDbs();
})();
`;
