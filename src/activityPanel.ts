import * as vscode from "vscode";
import { randomBytes } from "crypto";
import { panelIcon, closeBottomPanel } from "./panelIcons";

// What the panel needs from the extension (keeps this file independent from extension.ts).
export interface ActivitySource {
    label: string;
    key: string;      // identifies the connection profile: one panel per profile
    color?: () => string;   // color of the connection pill (read again on every refresh)
    changeConnection(): void | Promise<void>;
    queryRows(database: string, inner: string, cols: string[], orderBy?: string): Promise<Record<string, string>[]>;
    queryText(database: string, query: string): Promise<string>;
    exec(database: string, query: string): Promise<void>;
}

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

// Short notice (about one second) that something was copied.
function copiedNotice(text: string) {
    void vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: text }, () => new Promise<void>(resolve => setTimeout(resolve, 1000)));
}
const num = (v: unknown) => { const n = Number(v); return isNaN(n) ? 0 : n; };

function errorText(error: any): string {
    const msg = String(error?.message ?? error);
    if (/request failed to complete/i.test(msg)) {
        return msg + " (you can increase sqlScriptToolkit.requestTimeout in the settings)";
    }
    return /permission|denied/i.test(msg)
        ? msg + " (the login needs VIEW SERVER STATE; to kill sessions it needs ALTER ANY CONNECTION)"
        : msg;
}

// ---------------------------------------------------------------------------
// Queries (SQL Server 2008 compatible). Counters are cumulative: the webview calculates the deltas.
// ---------------------------------------------------------------------------

// CPU history: the scheduler monitor ring buffer keeps one sample per minute (newest first here).
const CPU_COLS = ["sql_cpu", "idle", "ts"];
const CPU_QUERY = `
SELECT TOP 30 CAST(x.sql_cpu AS VARCHAR(5)) AS sql_cpu, CAST(x.idle AS VARCHAR(5)) AS idle, x.ts AS ts
FROM (
    SELECT y.record.value('(./Record/SchedulerMonitorEvent/SystemHealth/ProcessUtilization)[1]', 'int') AS sql_cpu,
           y.record.value('(./Record/SchedulerMonitorEvent/SystemHealth/SystemIdle)[1]', 'int') AS idle,
           y.timestamp AS ts
    FROM (SELECT timestamp, CONVERT(xml, record) AS record
          FROM sys.dm_os_ring_buffers
          WHERE ring_buffer_type = N'RING_BUFFER_SCHEDULER_MONITOR' AND record LIKE N'%<SystemHealth>%') y
) x
ORDER BY x.ts DESC`;

const COUNTER_COLS = ["counter", "value"];
const COUNTER_QUERY = `
SELECT RTRIM(counter_name) AS counter, CAST(cntr_value AS BIGINT) AS value
FROM sys.dm_os_performance_counters
WHERE (RTRIM(counter_name) = 'Page life expectancy' AND object_name LIKE '%Buffer Manager%')
   OR (RTRIM(counter_name) = 'Batch Requests/sec' AND object_name LIKE '%SQL Statistics%')
   OR (RTRIM(counter_name) = 'User Connections' AND object_name LIKE '%General Statistics%')
   OR (RTRIM(counter_name) IN ('Total Server Memory (KB)', 'Target Server Memory (KB)') AND object_name LIKE '%Memory Manager%')
UNION ALL
SELECT 'ms_ticks', CAST(ms_ticks AS BIGINT) FROM sys.dm_os_sys_info`;

// Per database: cumulative I/O of its files + size.
const DB_COLS = ["db", "reads", "writes", "bytes_read", "bytes_written", "stall_read", "stall_write", "size_mb"];
const DB_QUERY = `
SELECT ISNULL(d.name, 'DB ' + CAST(v.database_id AS VARCHAR(10))) AS db,
    CAST(v.reads AS VARCHAR(30)) AS reads, CAST(v.writes AS VARCHAR(30)) AS writes,
    CAST(v.bytes_read AS VARCHAR(30)) AS bytes_read, CAST(v.bytes_written AS VARCHAR(30)) AS bytes_written,
    CAST(v.stall_read AS VARCHAR(30)) AS stall_read, CAST(v.stall_write AS VARCHAR(30)) AS stall_write,
    CAST(ISNULL(f.size_mb, 0) AS VARCHAR(30)) AS size_mb
FROM (
    SELECT database_id, SUM(num_of_reads) AS reads, SUM(num_of_writes) AS writes,
           SUM(num_of_bytes_read) AS bytes_read, SUM(num_of_bytes_written) AS bytes_written,
           SUM(io_stall_read_ms) AS stall_read, SUM(io_stall_write_ms) AS stall_write
    FROM sys.dm_io_virtual_file_stats(NULL, NULL)
    GROUP BY database_id
) v
LEFT JOIN sys.databases d ON d.database_id = v.database_id
LEFT JOIN (SELECT database_id, SUM(CAST(size AS BIGINT)) * 8 / 1024 AS size_mb FROM sys.master_files GROUP BY database_id) f
    ON f.database_id = v.database_id`;

// User sessions. A sleeping session shows the last statement it ran (a typical head blocker with an open transaction).
// scpu = CPU of the whole session since it connected: the webview uses its growth to know who used CPU between refreshes.
const PROC_COLS = ["spid", "login", "host", "program", "db", "status", "command", "wait", "secs", "cpu", "reads", "blocked_by", "open_tran", "scpu", "preview"];
const PROC_QUERY = `
SELECT s.session_id AS spid,
    ISNULL(s.login_name, '') AS [login],
    ISNULL(s.host_name, '') AS host,
    ISNULL(s.program_name, '') AS program,
    ISNULL(ISNULL(DB_NAME(r.database_id), DB_NAME(sp.dbid)), '') AS db,
    LOWER(ISNULL(r.status, s.status)) AS status,
    ISNULL(r.command, '') AS command,
    ISNULL(r.wait_type, '') AS wait,
    CASE WHEN r.session_id IS NOT NULL THEN r.total_elapsed_time / 1000
         WHEN s.last_request_end_time IS NULL THEN 0
         WHEN s.last_request_end_time < DATEADD(YEAR, -20, GETDATE()) THEN 0
         ELSE DATEDIFF(SECOND, s.last_request_end_time, GETDATE()) END AS secs,
    ISNULL(r.cpu_time, 0) AS cpu,
    ISNULL(r.logical_reads, 0) AS reads,
    ISNULL(r.blocking_session_id, 0) AS blocked_by,
    ISNULL(r.open_transaction_count, ISNULL(sp.open_tran, 0)) AS open_tran,
    s.cpu_time AS scpu,
    LEFT(REPLACE(REPLACE(REPLACE(LTRIM(ISNULL(st.text, '')), CHAR(13), ' '), CHAR(10), ' '), CHAR(9), ' '), 90) AS preview
FROM sys.dm_exec_sessions s
LEFT JOIN sys.dm_exec_requests r ON r.session_id = s.session_id
LEFT JOIN sys.dm_exec_connections c ON c.session_id = s.session_id
LEFT JOIN master.dbo.sysprocesses sp ON sp.spid = s.session_id AND sp.ecid = 0
OUTER APPLY sys.dm_exec_sql_text(COALESCE(r.sql_handle, c.most_recent_sql_handle)) st
WHERE s.is_user_process = 1 AND s.session_id <> @@SPID`;

// Memory per database (buffer pool). It scans every cached page, so it only runs when the user asks for it.
const BP_COLS = ["db", "mb"];
const BP_QUERY = `
SELECT ISNULL(d.name, CASE WHEN b.database_id = 32767 THEN 'ResourceDB' ELSE 'DB ' + CAST(b.database_id AS VARCHAR(10)) END) AS db,
    CAST(b.mb AS VARCHAR(30)) AS mb
FROM (SELECT database_id, COUNT_BIG(*) * 8 / 1024 AS mb FROM sys.dm_os_buffer_descriptors GROUP BY database_id) b
LEFT JOIN sys.databases d ON d.database_id = b.database_id`;

const settle = async <T>(p: Promise<T>): Promise<{ ok: true; v: T } | { ok: false; e: any }> => {
    try { return { ok: true, v: await p }; } catch (e: any) { return { ok: false, e }; }
};

interface Monitor { panel: vscode.WebviewPanel; replace(next: ActivitySource): void }
const panels = new Map<string, Monitor>();

// Switches the panel of "fromKey" to another connection (used by "Change Connection").
// If the new profile already has its own panel, that one is shown instead.
export function replaceActivitySource(fromKey: string, next: ActivitySource): boolean {
    const m = panels.get(fromKey);
    if (!m) { return false; }
    if (next.key !== fromKey) {
        const other = panels.get(next.key);
        if (other) { other.panel.reveal(); return true; }
    }
    m.replace(next);
    return true;
}

// One panel per connection profile: asking for a profile that is already open takes you to its tab.
export function showActivityPanel(initial: ActivitySource) {
    const existing = panels.get(initial.key);
    if (existing) { existing.panel.reveal(); closeBottomPanel(); return; }
    let source = initial;
    const panel = vscode.window.createWebviewPanel(
        "sqlScriptToolkit.activity",
        `Activity & Performance - ${source.label}`,
        vscode.ViewColumn.Active,
        { enableScripts: true, retainContextWhenHidden: true }
    );
    closeBottomPanel();
    panel.iconPath = panelIcon("activity");
    const entry: Monitor = { panel, replace: () => { /* set below */ } };
    panels.set(source.key, entry);
    panel.onDidDispose(() => { panels.delete(source.key); });
    panel.webview.html = getHtml(source.label, source.color?.() ?? "", randomBytes(16).toString("hex"));

    const post = (m: any) => {
        try { void panel.webview.postMessage(m); } catch { /* panel already closed */ }
    };

    // A color changed in the settings applies right away.
    const colorSub = vscode.workspace.onDidChangeConfiguration(e => {
        if (e.affectsConfiguration("sqlScriptToolkit.connectionColors") || e.affectsConfiguration("sqlScriptToolkit.defaultConnectionColor")) {
            post({ type: "color", color: source.color?.() ?? "" });
        }
    });
    panel.onDidDispose(() => colorSub.dispose());

    let busy = false;
    const loadAll = async (auto: boolean) => {
        // Auto-refresh does nothing while the tab is hidden or a load is still running.
        if (auto && (busy || !panel.visible)) { return; }
        while (busy) { await delay(200); }
        busy = true;
        const src = source;
        post({ type: "color", color: src.color?.() ?? "" });
        post({ type: "loading", on: true, auto });
        try {
            const [cpu, counters, dbs, procs] = await Promise.all([
                settle(src.queryRows("master", CPU_QUERY, CPU_COLS, "t.ts DESC")),
                settle(src.queryRows("master", COUNTER_QUERY, COUNTER_COLS)),
                settle(src.queryRows("master", DB_QUERY, DB_COLS)),
                settle(src.queryRows("master", PROC_QUERY, PROC_COLS)),
            ]);
            if (src === source) {
                const failed = [cpu, counters, dbs, procs].filter(r => !r.ok) as { ok: false; e: any }[];
                if (failed.length === 4) {
                    post({ type: "error", message: errorText(failed[0].e) });
                } else {
                    const c: Record<string, number> = {};
                    if (counters.ok) { counters.v.forEach(r => { c[r.counter] = num(r.value); }); }
                    post({
                        type: "metrics",
                        auto,
                        warning: failed.length ? errorText(failed[0].e) : "",
                        // Oldest first, to draw left to right.
                        cpu: cpu.ok ? cpu.v.slice().reverse().map(r => ({ sql: num(r.sql_cpu), other: Math.max(0, 100 - num(r.idle) - num(r.sql_cpu)), ts: num(r.ts) })) : null,
                        counters: counters.ok ? {
                            ple: c["Page life expectancy"] ?? 0,
                            batch: c["Batch Requests/sec"] ?? 0,
                            conns: c["User Connections"] ?? 0,
                            totalKb: c["Total Server Memory (KB)"] ?? 0,
                            targetKb: c["Target Server Memory (KB)"] ?? 0,
                            ms: c["ms_ticks"] ?? 0,
                        } : null,
                        dbs: dbs.ok ? dbs.v : null,
                        procs: procs.ok ? procs.v : null,
                    });
                }
            }
        } finally {
            busy = false;
            post({ type: "loading", on: false, auto });
        }
        // The connection was changed while this load was running: load again with the new one.
        if (src !== source) { await loadAll(false); }
    };

    entry.replace = (next: ActivitySource) => {
        panels.delete(source.key);
        source = next;
        panels.set(source.key, entry);
        panel.title = `Activity & Performance - ${next.label}`;
        post({ type: "connection", label: next.label, color: next.color?.() });
        void loadAll(false);
    };

    // Full text of what a session is running (or ran last). Requested only when a row is selected.
    const loadSql = async (spid: number) => {
        const src = source;
        try {
            const text = await src.queryText(
                "master",
                `SELECT st.text AS definition
FROM sys.dm_exec_sessions s
LEFT JOIN sys.dm_exec_requests r ON r.session_id = s.session_id
LEFT JOIN sys.dm_exec_connections c ON c.session_id = s.session_id
CROSS APPLY sys.dm_exec_sql_text(COALESCE(r.sql_handle, c.most_recent_sql_handle)) st
WHERE s.session_id = ${spid}`
            );
            if (src === source) { post({ type: "sqltext", spid: String(spid), text }); }
        } catch (error: any) {
            if (src === source) { post({ type: "sqltext", spid: String(spid), text: "-- " + errorText(error) }); }
        }
    };

    const loadBufferPool = async () => {
        const src = source;
        post({ type: "bufferpool", state: "loading" });
        try {
            const rows = await src.queryRows("master", BP_QUERY, BP_COLS);
            if (src === source) { post({ type: "bufferpool", state: "ready", rows }); }
        } catch (error: any) {
            if (src === source) { post({ type: "bufferpool", state: "error", message: errorText(error) }); }
        }
    };

    const killSession = async (m: any) => {
        const spid = parseInt(String(m.spid), 10);
        if (!Number.isInteger(spid) || spid <= 50) {
            vscode.window.showWarningMessage("System sessions cannot be killed.");
            return;
        }
        try {
            // Looked up again right now: the row on screen may be a few seconds old.
            const rows = await source.queryRows(
                "master",
                `SELECT s.session_id AS spid, ISNULL(s.login_name, '') AS [login], ISNULL(s.host_name, '') AS host,
    ISNULL(s.program_name, '') AS program, ISNULL(DB_NAME(r.database_id), '') AS db, CAST(s.is_user_process AS VARCHAR(1)) AS is_user
FROM sys.dm_exec_sessions s
LEFT JOIN sys.dm_exec_requests r ON r.session_id = s.session_id
WHERE s.session_id = ${spid}`,
                ["login", "host", "program", "db", "is_user"]
            );
            if (!rows.length) {
                vscode.window.showInformationMessage(`Session ${spid} no longer exists.`);
                post({ type: "closeDetail", spid: String(spid) });
                await loadAll(false);
                return;
            }
            const s = rows[0];
            if (s.is_user !== "1") {
                vscode.window.showWarningMessage("System sessions cannot be killed.");
                return;
            }
            const detail = [
                `Login: ${s.login}`,
                `Host: ${s.host || "-"}`,
                `Program: ${s.program || "-"}`,
                `Database: ${s.db || "-"}`,
                "",
                "Its open transaction (if any) will be rolled back. The rollback can take as long as the work already done.",
            ].join("\n");
            const choice = await vscode.window.showWarningMessage(
                `Kill session ${spid} on ${source.label}?`,
                { modal: true, detail },
                "Kill session"
            );
            if (choice !== "Kill session") { return; }

            post({ type: "loading", on: true, auto: false });
            await source.exec("master", `KILL ${spid}`);
            vscode.window.showInformationMessage(`Session ${spid}: kill sent. If it was in a transaction, it may show as KILLED/ROLLBACK for a while.`);
            post({ type: "closeDetail", spid: String(spid) });
            await delay(1000);
        } catch (error: any) {
            post({ type: "loading", on: false, auto: false });
            vscode.window.showErrorMessage(`Kill session failed: ${errorText(error)}`);
            return;
        }
        await loadAll(false);
    };

    panel.webview.onDidReceiveMessage(async (m: any) => {
        switch (m?.type) {
            case "ready": {
                const seconds = vscode.workspace.getConfiguration("sqlScriptToolkit").get<number>("activityRefreshSeconds", 60);
                post({ type: "init", interval: seconds });
                await loadAll(false);
                break;
            }
            case "refresh":
                await loadAll(!!m.auto);
                break;
            case "sql": {
                const spid = parseInt(String(m.spid), 10);
                if (Number.isInteger(spid)) { await loadSql(spid); }
                break;
            }
            case "bufferpool":
                await loadBufferPool();
                break;
            case "kill":
                await killSession(m);
                break;
            case "openSql": {
                const doc = await vscode.workspace.openTextDocument({ content: String(m.text ?? ""), language: "sql" });
                await vscode.window.showTextDocument(doc);
                break;
            }
            case "copy":
                await vscode.env.clipboard.writeText(String(m.text ?? ""));
                copiedNotice("SQL copied");
                break;
            case "changeConnection":
                await source.changeConnection();
                break;
        }
    });
}

// ---------------------------------------------------------------------------
// Webview (HTML + CSS + JS). Colors come from the VS Code theme variables.
// NOTE: the CSS/JS below are plain strings: no backticks, no dollar-brace and no backslashes inside them.
// NOTE: the CSP blocks style="" attributes in the HTML: use classes (or SVG attributes) there. Setting element.style from JS is fine.
// ---------------------------------------------------------------------------

const BODY = `
<div class="header">
  <h1>Activity &amp; Performance</h1>
  <div class="conn" id="sub"></div>
</div>
<div class="toolbar">
  <button id="refresh" class="btn-refresh">
    <svg id="ricon" width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8a5.5 5.5 0 1 1-1.7-4"/><path d="M13.5 2.5v3h-3"/></svg>
    <span>Refresh</span>
  </button>
  <button id="change" class="btn-refresh" title="Use another connection">
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5.5h10.5"/><path d="M10 3l2.5 2.5L10 8"/><path d="M14 10.5H3.5"/><path d="M6 8l-2.5 2.5L6 13"/></svg>
    <span>Change Connection</span>
  </button>
  <div class="autowrap">
    <span class="spinner sm" id="autospin"></span>
    <label class="auto"><input type="checkbox" id="auto" checked> Auto-Refresh</label>
    <select id="interval">
      <option value="15">15 s</option>
      <option value="30">30 s</option>
      <option value="45">45 s</option>
      <option value="60" selected>60 s</option>
      <option value="90">90 s</option>
      <option value="120">120 s</option>
    </select>
  </div>
</div>
<div id="msg" class="msg"></div>
<div class="cards" id="cards"></div>
<div class="charts" id="charts"></div>
<div class="pies" id="pies"></div>

<h2 class="sec2">Databases <span class="hint" id="dbhint"></span></h2>
<div class="toolrow"><input id="dbq" class="searchbox" type="text" placeholder="Filter Databases..."></div>
<div class="card scroll" id="dbwrap"></div>

<h2 class="sec2" id="procs">Processes <span class="hint" id="prochint"></span></h2>
<div class="toolrow">
  <input id="pq" class="searchbox" type="text" placeholder="Filter by login, host, database, program or SQL text...">
  <div class="chips" id="pchips"></div>
</div>
<div class="card scroll" id="procwrap"></div>
<div id="procdetail"></div>
<div id="modal"><div class="mbox" id="mbox"></div></div>`;

const CSS = `
body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); background: var(--vscode-editor-background); margin: 0; padding: 28px 32px 56px; }
h1 { font-size: 1.9em; font-weight: 600; letter-spacing: -0.01em; margin: 0 0 4px; }
.sub, .hint { color: var(--vscode-descriptionForeground); }
.conn { display: inline-flex; align-items: center; gap: 8px; margin-top: 4px; padding: 6px 14px; font-weight: 500; border-radius: 8px; color: var(--vscode-foreground); background: color-mix(in srgb, var(--pill, #8b7cf6) 20%, transparent); border: 1px solid color-mix(in srgb, var(--pill, #8b7cf6) 55%, transparent); }
.conn::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--pill, #8b7cf6); }
.toolbar { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; margin: 18px 0 16px; }
.btn-refresh { display: flex; align-items: center; gap: 8px; padding: 8px 12px; font-size: 1em; font-weight: 600; color: var(--vscode-foreground); background: none; border: none; border-radius: 6px; cursor: pointer; }
.btn-refresh:hover:enabled { background: var(--vscode-toolbar-hoverBackground, var(--vscode-list-hoverBackground)); }
.btn-refresh:disabled { opacity: 0.7; cursor: default; }
svg.spin { animation: spin 0.9s linear infinite; }
.autowrap { margin-left: auto; display: flex; align-items: center; gap: 10px; color: var(--vscode-descriptionForeground); }
.autowrap .spinner { visibility: hidden; }
.autowrap .spinner.show { visibility: visible; }
.auto { display: flex; align-items: center; gap: 6px; cursor: pointer; }
select { color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border, var(--vscode-panel-border)); border-radius: 4px; padding: 4px 6px; }
.spinner { width: 34px; height: 34px; box-sizing: border-box; border-radius: 50%; border: 3px solid color-mix(in srgb, var(--vscode-foreground) 15%, transparent); border-top-color: var(--vscode-progressBar-background, var(--vscode-focusBorder)); animation: spin 0.8s linear infinite; }
.spinner.sm { width: 14px; height: 14px; border-width: 2px; display: inline-block; vertical-align: middle; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }
.msg { margin-bottom: 10px; }
.msg.err, .msg.warn { padding: 10px 14px; border-radius: 8px; }
.msg.err { color: var(--vscode-errorForeground, #f14c4c); background: color-mix(in srgb, var(--vscode-errorForeground, #f14c4c) 10%, transparent); }
.msg.warn { color: var(--vscode-charts-yellow, #cca700); background: color-mix(in srgb, var(--vscode-charts-yellow, #cca700) 10%, transparent); }

.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 14px; }
.kpi { padding: 12px 14px; border: 1px solid var(--vscode-panel-border); border-radius: 10px; background: color-mix(in srgb, var(--vscode-editor-foreground) 2%, var(--vscode-editor-background)); }
.kpi .k { font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; color: var(--vscode-descriptionForeground); }
.kpi .big { font-size: 1.9em; font-weight: 600; margin: 2px 0; font-variant-numeric: tabular-nums; }
.kpi .subk { font-size: 0.85em; color: var(--vscode-descriptionForeground); min-height: 1.2em; }
.kpi.go { cursor: pointer; }
.kpi.go:hover { background: var(--vscode-list-hoverBackground); }
.kpi.bad { border-color: color-mix(in srgb, var(--vscode-charts-red, #f14c4c) 55%, transparent); background: color-mix(in srgb, var(--vscode-charts-red, #f14c4c) 9%, transparent); }
.kpi.bad .big { color: var(--vscode-charts-red, #f14c4c); }

.charts, .pies { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px; margin-bottom: 10px; }
.chart { padding: 10px 14px 8px; border: 1px solid var(--vscode-panel-border); border-radius: 10px; background: color-mix(in srgb, var(--vscode-editor-foreground) 2%, var(--vscode-editor-background)); }
.chead { display: flex; justify-content: space-between; gap: 8px; margin-bottom: 4px; color: var(--vscode-descriptionForeground); font-size: 0.9em; }
.chead .cr { color: var(--vscode-foreground); font-variant-numeric: tabular-nums; }
.c-blue { --c: var(--vscode-charts-blue, #3794ff); }
.c-green { --c: var(--vscode-charts-green, #73c991); }
.c-orange { --c: var(--vscode-charts-orange, #d18616); }
svg.spark { display: block; width: 100%; height: 64px; }
svg.spark polyline { fill: none; stroke: var(--c); stroke-width: 2; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
svg.spark polygon { fill: var(--c); fill-opacity: 0.12; }
.nodata { min-height: 64px; display: flex; align-items: center; color: var(--vscode-descriptionForeground); font-size: 0.9em; }

.pc0 { --c: var(--vscode-charts-blue, #3794ff); }
.pc1 { --c: var(--vscode-charts-green, #73c991); }
.pc2 { --c: var(--vscode-charts-orange, #d18616); }
.pc3 { --c: var(--vscode-charts-purple, #b180d7); }
.pc4 { --c: var(--vscode-charts-red, #f14c4c); }
.pc5 { --c: var(--vscode-charts-yellow, #cca700); }
.pc6 { --c: var(--vscode-descriptionForeground, #8a8a8a); }
.piebody { display: flex; align-items: center; gap: 16px; min-height: 120px; }
svg.pie { flex: 0 0 120px; width: 120px; height: 120px; }
svg.pie path, svg.pie circle { fill: var(--c); stroke: var(--vscode-editor-background); stroke-width: 0.6; }
.leg { flex: 1; min-width: 0; font-size: 0.9em; }
.legrow { display: flex; align-items: center; gap: 8px; padding: 2px 0; }
.legrow .sw { flex: 0 0 10px; height: 10px; border-radius: 2px; background: var(--c); }
.legrow .ln { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.legrow .lv { font-variant-numeric: tabular-nums; color: var(--vscode-descriptionForeground); }
.piebtn { padding: 6px 12px; color: var(--vscode-foreground); background: none; border: 1px solid var(--vscode-panel-border); border-radius: 6px; cursor: pointer; }
.piebtn:hover { background: var(--vscode-list-hoverBackground); }
.pienote { margin-top: 6px; font-size: 0.85em; color: var(--vscode-descriptionForeground); }

.chart.clickable { cursor: pointer; }
.chart.clickable:hover { border-color: var(--vscode-focusBorder); }
#modal { display: none; position: fixed; inset: 0; z-index: 30; align-items: center; justify-content: center; background: rgba(0, 0, 0, 0.55); }
#modal.show { display: flex; animation: mfade 0.18s ease-out; }
#modal.show .mbox { animation: mzoom 0.2s cubic-bezier(0.16, 1, 0.3, 1); }
@keyframes mfade { from { opacity: 0; } to { opacity: 1; } }
@keyframes mzoom { from { opacity: 0; transform: scale(0.92); } to { opacity: 1; transform: scale(1); } }
@media (prefers-reduced-motion: reduce) { #modal.show, #modal.show .mbox { animation: none; } }
.mbox { width: min(940px, 92vw); max-height: 86vh; overflow: auto; box-sizing: border-box; padding: 20px 26px 24px; border: 1px solid var(--vscode-focusBorder); border-radius: 12px; background: var(--vscode-editor-background); box-shadow: 0 10px 40px rgba(0, 0, 0, 0.5); }
.mhead { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.mhead h3 { margin: 0; font-size: 1.25em; font-weight: 600; }
.mstats { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; margin-bottom: 14px; }
.mstat { padding: 10px 12px; border: 1px solid var(--vscode-panel-border); border-radius: 8px; }
.mstat .k { font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; color: var(--vscode-descriptionForeground); }
.mstat .v { font-size: 1.4em; font-weight: 600; font-variant-numeric: tabular-nums; }
.mnote { margin-top: 10px; color: var(--vscode-descriptionForeground); font-size: 0.9em; }
.mpie { display: flex; gap: 24px; align-items: flex-start; flex-wrap: wrap; }
svg.pie.bigpie { flex: 0 0 220px; width: 220px; height: 220px; }
.mtable { flex: 1; min-width: 340px; max-height: 52vh; overflow: auto; border: 1px solid var(--vscode-panel-border); border-radius: 8px; }
.mtable table { width: 100%; }
.mtable th { position: sticky; top: 0; z-index: 1; text-align: left; padding: 9px 12px; font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; color: var(--vscode-descriptionForeground); background: var(--vscode-editor-background); }
.mtable th.num, .mtable td.num { text-align: right; font-variant-numeric: tabular-nums; }
.mtable td { padding: 7px 12px; border-top: 1px solid color-mix(in srgb, var(--vscode-panel-border) 70%, transparent); }
.mtable .sw { display: inline-block; width: 10px; height: 10px; margin-right: 8px; border-radius: 2px; background: var(--c); }
svg.big { display: block; width: 100%; height: auto; }
svg.big .gl { stroke: color-mix(in srgb, var(--vscode-foreground) 14%, transparent); stroke-width: 1; }
svg.big .gt { fill: var(--vscode-descriptionForeground); font-size: 11px; }
svg.big .ln { fill: none; stroke: var(--c); stroke-width: 2.4; stroke-linejoin: round; }
svg.big .ln2 { fill: none; stroke: var(--vscode-descriptionForeground); stroke-width: 1.6; stroke-dasharray: 4 3; stroke-linejoin: round; }
svg.big .ar { fill: var(--c); fill-opacity: 0.12; }
svg.big .hit { fill: transparent; }
svg.big .hit:hover { fill: var(--c); fill-opacity: 0.6; }
.sec2 { font-size: 1.15em; font-weight: 600; margin: 28px 0 10px; }
.sec2 .hint { font-size: 0.75em; font-weight: normal; margin-left: 8px; }
.toolrow { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-bottom: 10px; }
.searchbox { flex: 0 1 380px; min-width: 220px; box-sizing: border-box; padding: 8px 12px; font-size: 1em; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); border-radius: 6px; }
.searchbox:focus { outline: 1px solid var(--vscode-focusBorder); }
.chips { display: flex; gap: 8px; flex-wrap: wrap; }
.chip { padding: 4px 14px; font-size: 0.92em; color: var(--vscode-descriptionForeground); background: none; border: 1px solid var(--vscode-panel-border); border-radius: 999px; cursor: pointer; }
.chip b { margin-left: 4px; color: var(--vscode-foreground); font-weight: 600; }
.chip:hover { background: var(--vscode-list-hoverBackground); }
.chip.on { color: var(--vscode-foreground); background: color-mix(in srgb, var(--vscode-focusBorder) 22%, transparent); border-color: var(--vscode-focusBorder); }

.card { border: 1px solid var(--vscode-panel-border); border-radius: 10px; background: color-mix(in srgb, var(--vscode-editor-foreground) 2%, var(--vscode-editor-background)); }
.card.scroll { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; }
table.grid.fx { table-layout: fixed; }
table.grid thead th { position: relative; text-align: left; padding: 11px 12px; font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--vscode-descriptionForeground); user-select: none; }
table.grid thead th.num { text-align: right; }
table.grid thead th.sortable { cursor: pointer; }
table.grid thead th.sortable:hover { color: var(--vscode-foreground); }
table.grid td { padding: 9px 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-top: 1px solid color-mix(in srgb, var(--vscode-panel-border) 70%, transparent); }
td.num { text-align: right; font-variant-numeric: tabular-nums; }
.rz { position: absolute; top: 0; right: 0; bottom: 0; width: 7px; cursor: col-resize; }
.rz:hover { background: var(--vscode-focusBorder); }
td.prev { max-width: 340px; font-family: var(--vscode-editor-font-family); font-size: 0.9em; color: var(--vscode-descriptionForeground); }
tr.pr { cursor: pointer; }
tr.pr:hover { background: var(--vscode-list-hoverBackground); }
tr.pr.sel { background: color-mix(in srgb, var(--vscode-focusBorder) 14%, transparent); }
tr.pr.is-head td:first-child { box-shadow: inset 3px 0 0 var(--vscode-charts-red, #f14c4c); }
tr.pr.is-head { background: color-mix(in srgb, var(--vscode-charts-red, #f14c4c) 9%, transparent); }
tr.pr.is-blocked td:first-child { box-shadow: inset 3px 0 0 var(--vscode-charts-yellow, #cca700); }
td.d1 { padding-left: 28px; }
td.d2 { padding-left: 44px; }
td.d3 { padding-left: 60px; }
td.d4 { padding-left: 76px; }
.tx { padding: 1px 7px; font-size: 0.85em; border-radius: 999px; color: var(--vscode-charts-yellow, #cca700); background: color-mix(in srgb, var(--vscode-charts-yellow, #cca700) 14%, transparent); }
.pill { display: inline-flex; align-items: center; gap: 6px; padding: 2px 11px; font-size: 0.86em; font-weight: 500; color: var(--c); background: color-mix(in srgb, var(--c) 14%, transparent); border-radius: 999px; }
.pill::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--c); }
.st-running { --c: var(--vscode-charts-blue, #3794ff); }
.st-running::before { animation: pulse 1.4s ease-in-out infinite; }
.st-suspended { --c: var(--vscode-charts-yellow, #cca700); }
.st-sleeping, .st-ended { --c: var(--vscode-descriptionForeground, #8a8a8a); }
svg.bar { display: block; width: 90px; height: 6px; border-radius: 3px; background: color-mix(in srgb, var(--vscode-foreground) 12%, transparent); }
svg.bar rect { fill: var(--vscode-charts-blue, #3794ff); }
.empty { padding: 14px; color: var(--vscode-descriptionForeground); }
button.link { padding: 0; color: var(--vscode-textLink-foreground); background: none; border: none; cursor: pointer; }
button.link:hover { text-decoration: underline; }
.more-row { padding: 10px 14px; border-top: 1px solid var(--vscode-panel-border); }
.pager { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 10px 14px; border-top: 1px solid var(--vscode-panel-border); }
.pager button { min-width: 30px; padding: 4px 9px; color: var(--vscode-foreground); background: none; border: 1px solid var(--vscode-panel-border); border-radius: 6px; cursor: pointer; }
.pager button:hover:enabled { background: var(--vscode-list-hoverBackground); }
.pager button.on { background: color-mix(in srgb, var(--vscode-focusBorder) 22%, transparent); border-color: var(--vscode-focusBorder); }
.pager button:disabled { opacity: 0.4; cursor: default; }
.pager .gap { color: var(--vscode-descriptionForeground); padding: 0 2px; }
.pager .info { color: var(--vscode-descriptionForeground); font-size: 0.9em; }
.pager .top { margin-left: auto; display: flex; align-items: center; gap: 8px; color: var(--vscode-descriptionForeground); font-size: 0.9em; }
.pager input.topin { width: 74px; box-sizing: border-box; padding: 4px 8px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); border-radius: 6px; }
.pager input.topin:focus { outline: 1px solid var(--vscode-focusBorder); }

.detail { margin-top: 12px; padding: 14px 16px; scroll-margin-top: 12px; border: 1px solid var(--vscode-panel-border); border-radius: 10px; background: color-mix(in srgb, var(--vscode-editor-foreground) 3%, var(--vscode-editor-background)); }
.detail.ended { border-style: dashed; }
.dhead { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; margin-bottom: 10px; }
.dhead .who { color: var(--vscode-descriptionForeground); }
.dbtns { margin-left: auto; display: flex; gap: 8px; flex-wrap: wrap; }
.btn-ghost { padding: 6px 12px; color: var(--vscode-foreground); background: none; border: 1px solid var(--vscode-panel-border); border-radius: 6px; cursor: pointer; }
.btn-ghost:hover:enabled { background: var(--vscode-list-hoverBackground); }
.btn-danger { padding: 6px 12px; font-weight: 600; color: var(--vscode-charts-red, #f14c4c); background: none; border: 1px solid var(--vscode-charts-red, #f14c4c); border-radius: 6px; cursor: pointer; }
.btn-danger:hover:enabled { background: color-mix(in srgb, var(--vscode-charts-red, #f14c4c) 14%, transparent); }
.btn-ghost:disabled, .btn-danger:disabled { opacity: 0.4; cursor: not-allowed; }
.endnote { margin-bottom: 10px; color: var(--vscode-descriptionForeground); font-size: 0.92em; }
pre.sqlbox { margin: 0; max-height: 320px; overflow: auto; padding: 12px; white-space: pre-wrap; word-break: break-word; font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size); background: var(--vscode-textCodeBlock-background, var(--vscode-editor-background)); border-radius: 6px; }
`;

const SCRIPT = `
(function () {
  var vscode = acquireVsCodeApi();
  var label = document.body.getAttribute('data-label') || '';
  var cpu = [], cpuT = [], counters = null, dbs = [], procs = [];
  var hist = { mem: [], io: [], batch: [], memT: [], ioT: [] };
  var prev = null, rates = {}, ioNow = null, batchNow = null;
  var prevCpu = null, cpuByDb = null;
  var bp = { state: 'idle', rows: [], message: '' };
  var procFilter = 'active';
  var pg = { db: { page: 1, all: false, top: null }, proc: { page: 1, all: false, top: null } };
  var dbSort = { key: 'io', dir: -1 }, procSort = { key: '', dir: 1 };
  var selected = null, selRow = null, lastSel = null, sqlText = {}, detailKey = '';
  var colW = { db: null, proc: null }, resizing = null, justResized = false;
  var timer = null;
  var modal = null;
  function applyColor(c) { if (c) { document.documentElement.style.setProperty('--pill', c); } }
  applyColor(document.body.getAttribute('data-color'));
  var MAXPTS = 60, PAGE = 10;
  var NUMERIC = { spid: 1, secs: 1, cpu: 1, reads: 1, open_tran: 1, blocked_by: 1 };

  var TIPS = {
    cpu: 'Share of the processor used by SQL Server. Other is everything else running on the machine.',
    mem: 'RAM SQL Server is using now and the target it is trying to reach (max server memory).',
    ple: 'Seconds a data page stays in memory before it is pushed out. Low or falling values mean memory pressure.',
    batch: 'T-SQL batches received per second. A quick measure of how busy the server is.',
    conns: 'User connections open right now.',
    blocked: 'Sessions waiting for another session to release a lock.',
    io: 'Data read and written on the database files per second, with the average time each read and write takes. High latency means slow disks.',
    memchart: 'RAM SQL Server has taken, sampled on each refresh while this panel is open.',
    wait: 'What the request is waiting for right now (for example LCK_M_X is a lock, PAGEIOLATCH is the disk). Empty means it is not waiting.',
    cpums: 'Processor time used by the current request, in milliseconds.',
    reads: 'Logical reads of the current request (8 KB pages read from memory). Very high values often point to a heavy query.',
    tran: 'Open transactions in the session. An idle session with an open transaction can hold locks and block others.',
    time: 'How long the request has been running, or how long the session has been idle if it is sleeping.',
    blockedby: 'The session this one is waiting for. Empty means it is not blocked.',
    lat: 'Average time of each read / write on the database files, in milliseconds.'
  };

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function num(v) { var n = Number(v); return isNaN(n) ? 0 : n; }
  function fmtDur(sec) {
    var s = parseInt(sec, 10);
    if (isNaN(s) || s < 0) { s = 0; }
    return pad(Math.floor(s / 3600)) + ':' + pad(Math.floor((s % 3600) / 60)) + ':' + pad(s % 60);
  }
  function fmt1(n) { return n >= 100 ? String(Math.round(n)) : (Math.round(n * 10) / 10).toFixed(1); }
  function fmtSize(mb) { return mb >= 1024 ? (mb / 1024).toFixed(1) + ' GB' : Math.round(mb) + ' MB'; }
  function stamp(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
  function push(arr, v) { arr.push(v); if (arr.length > MAXPTS) { arr.shift(); } }
  function isActive(p) { return p.status !== 'sleeping'; }
  function blockedBy(p) { return num(p.blocked_by); }
  function tipAttr(t) { return t ? ' title="' + esc(t) + '"' : ''; }

  // ---- samples: counters are cumulative, so rates are calculated between two refreshes ----
  function sample() {
    if (!counters || !dbs) { return; }
    var ms = num(counters.ms);
    var cur = { ms: ms, batch: num(counters.batch), dbs: {} };
    dbs.forEach(function (r) {
      cur.dbs[r.db] = { rb: num(r.bytes_read), wb: num(r.bytes_written), rd: num(r.reads), wr: num(r.writes), sr: num(r.stall_read), sw: num(r.stall_write) };
    });
    push(hist.mem, num(counters.totalKb) / 1048576);
    push(hist.memT, Date.now());
    if (prev && ms > prev.ms) {
      var sec = (ms - prev.ms) / 1000;
      var t = { rb: 0, wb: 0, rd: 0, wr: 0, sr: 0, sw: 0 };
      var out = {};
      Object.keys(cur.dbs).forEach(function (name) {
        var c = cur.dbs[name], p = prev.dbs[name];
        if (!p) { return; }
        var d = { rb: c.rb - p.rb, wb: c.wb - p.wb, rd: c.rd - p.rd, wr: c.wr - p.wr, sr: c.sr - p.sr, sw: c.sw - p.sw };
        if (d.rb < 0 || d.wb < 0 || d.rd < 0 || d.wr < 0) { return; }
        out[name] = { rmb: d.rb / 1048576 / sec, wmb: d.wb / 1048576 / sec, rlat: d.rd > 0 ? d.sr / d.rd : null, wlat: d.wr > 0 ? d.sw / d.wr : null };
        Object.keys(t).forEach(function (k) { t[k] += d[k]; });
      });
      rates = out;
      var mbs = (t.rb + t.wb) / 1048576 / sec;
      ioNow = { mbs: mbs, rlat: t.rd > 0 ? t.sr / t.rd : null, wlat: t.wr > 0 ? t.sw / t.wr : null };
      push(hist.io, mbs);
      push(hist.ioT, Date.now());
      batchNow = Math.max(0, (cur.batch - prev.batch) / sec);
      push(hist.batch, batchNow);
    }
    prev = cur;
  }

  // CPU by database: how much the CPU time of each session grew since the last refresh, added up by database.
  function cpuSample() {
    var cur = {};
    procs.forEach(function (p) { cur[p.spid] = num(p.scpu); });
    if (prevCpu) {
      var by = {};
      procs.forEach(function (p) {
        var before = prevCpu[p.spid];
        if (before === undefined) { return; }
        var d = num(p.scpu) - before;
        if (d <= 0) { return; }
        var db = p.db || '(no database)';
        by[db] = (by[db] || 0) + d;
      });
      cpuByDb = by;
    }
    prevCpu = cur;
  }

  // ---- cards and charts ----
  function kpi(k, big, sub, cls, go, tip) {
    return '<div class="kpi ' + (cls || '') + (go ? ' go' : '') + '"' + (go ? ' data-go="' + go + '"' : '') + tipAttr(tip) + '><div class="k">' + k + '</div><div class="big">' + big + '</div><div class="subk">' + (sub || '') + '</div></div>';
  }

  function renderCards() {
    var h = '';
    var last = cpu.length ? cpu[cpu.length - 1] : null;
    h += kpi('CPU (SQL Server)', last ? last.sql + '%' : '—', last ? 'other processes ' + last.other + '%' : '', '', '', TIPS.cpu);
    if (counters) {
      var used = num(counters.totalKb) / 1048576, target = num(counters.targetKb) / 1048576;
      h += kpi('Memory', fmt1(used) + ' GB', 'target ' + fmt1(target) + ' GB', '', '', TIPS.mem);
      h += kpi('Page life expectancy', Math.round(num(counters.ple)).toLocaleString() + ' s', '', '', '', TIPS.ple);
      h += kpi('Batch requests/sec', batchNow == null ? '—' : Math.round(batchNow).toLocaleString(), batchNow == null ? 'next refresh' : '', '', '', TIPS.batch);
      h += kpi('Connections', Math.round(num(counters.conns)).toLocaleString(), '', '', '', TIPS.conns);
    }
    var blocked = procs.filter(function (p) { return blockedBy(p) > 0; });
    var heads = {};
    blocked.forEach(function (p) { heads[blockedBy(p)] = true; });
    var nHeads = Object.keys(heads).length;
    h += kpi('Blocked sessions', String(blocked.length), blocked.length ? nHeads + (nHeads === 1 ? ' head blocker' : ' head blockers') + ' · click to see' : 'all clear', blocked.length ? 'bad' : '', blocked.length ? 'blocked' : '', TIPS.blocked);
    el('cards').innerHTML = h;
  }

  function spark(arr, cls, fixedMax) {
    if (!arr || arr.length < 2) { return '<div class="nodata">Collecting data...</div>'; }
    var mx = fixedMax || Math.max.apply(null, arr) * 1.15;
    if (!mx || mx <= 0) { mx = 1; }
    var n = arr.length, pts = [];
    arr.forEach(function (v, i) { pts.push(Math.round(i * 200 / (n - 1)) + ',' + Math.round(58 - (Math.min(v, mx) / mx) * 54)); });
    var line = pts.join(' ');
    return '<svg class="spark ' + cls + '" viewBox="0 0 200 60" preserveAspectRatio="none"><polygon points="0,60 ' + line + ' 200,60"/><polyline points="' + line + '"/></svg>';
  }
  function chart(title, right, body, tip, id) {
    return '<div class="chart clickable" data-chart="' + id + '"' + tipAttr(tip + ' Click to see more.') + '><div class="chead"><span>' + title + '</span><span class="cr">' + right + '</span></div>' + body + '</div>';
  }

  function renderCharts() {
    var cpuVals = cpu.map(function (c) { return c.sql; });
    var last = cpu.length ? cpu[cpu.length - 1].sql + '%' : '';
    var h = chart('CPU % · last ' + cpu.length + ' min', last, spark(cpuVals, 'c-blue', 100), TIPS.cpu, 'cpu');
    h += chart('Memory Used (GB) · this session', hist.mem.length ? fmt1(hist.mem[hist.mem.length - 1]) + ' GB' : '', spark(hist.mem, 'c-green', 0), TIPS.memchart, 'mem');
    var io = ioNow ? fmt1(ioNow.mbs) + ' MB/s · read ' + (ioNow.rlat == null ? '—' : Math.round(ioNow.rlat)) + ' ms · write ' + (ioNow.wlat == null ? '—' : Math.round(ioNow.wlat)) + ' ms' : '';
    h += chart('Disk I/O · this session', io, spark(hist.io, 'c-orange', 0), TIPS.io, 'io');
    el('charts').innerHTML = h;
  }

  // ---- pie charts: top 6 databases and the rest as Others ----
  function slicePath(a0, a1) {
    var r = 17, c = 18;
    var x0 = c + r * Math.sin(a0), y0 = c - r * Math.cos(a0), x1 = c + r * Math.sin(a1), y1 = c - r * Math.cos(a1);
    return 'M' + c + ',' + c + ' L' + x0.toFixed(3) + ',' + y0.toFixed(3) + ' A' + r + ',' + r + ' 0 ' + ((a1 - a0) > Math.PI ? 1 : 0) + ' 1 ' + x1.toFixed(3) + ',' + y1.toFixed(3) + ' Z';
  }
  function pieCard(title, tip, slices, fmt, extra) {
    var list = slices.filter(function (s) { return s.value > 0; }).sort(function (a, b) { return b.value - a.value; });
    var total = 0;
    list.forEach(function (s) { total += s.value; });
    var body;
    if (!list.length || total <= 0) {
      body = '<div class="nodata">' + (extra && extra.empty ? extra.empty : 'Collecting data...') + '</div>';
    } else {
      var top = list.slice(0, 6), rest = list.slice(6);
      if (rest.length) {
        var o = 0;
        rest.forEach(function (s) { o += s.value; });
        top.push({ name: 'Others (' + rest.length + ')', value: o });
      }
      var angle = 0, shapes = '', leg = '';
      top.forEach(function (s, i) {
        var frac = s.value / total, a1 = angle + frac * Math.PI * 2;
        var ci = (rest.length && i === top.length - 1) ? 6 : i;
        var tip2 = '<title>' + esc(s.name) + ': ' + esc(fmt(s.value)) + '</title>';
        shapes += frac > 0.9999 ? '<circle class="pc' + ci + '" cx="18" cy="18" r="17">' + tip2 + '</circle>' : '<path class="pc' + ci + '" d="' + slicePath(angle, a1) + '">' + tip2 + '</path>';
        angle = a1;
        var pct = frac * 100;
        leg += '<div class="legrow pc' + ci + '"><span class="sw"></span><span class="ln" title="' + esc(s.name) + '">' + esc(s.name) + '</span><span class="lv">' + (pct >= 1 ? Math.round(pct) : '<1') + '%</span></div>';
      });
      body = '<div class="piebody"><svg class="pie" viewBox="0 0 36 36">' + shapes + '</svg><div class="leg">' + leg + '</div></div>';
    }
    return '<div class="chart clickable" data-chart="' + (extra && extra.id ? extra.id : '') + '"' + tipAttr(tip + ' Click to see more.') + '><div class="chead"><span>' + title + '</span><span class="cr">' + (extra && extra.right ? extra.right : '') + '</span></div>' + body + (extra && extra.foot ? extra.foot : '') + '</div>';
  }

  function renderPies() {
    var cpuSlices = cpuByDb ? Object.keys(cpuByDb).map(function (k) { return { name: k, value: cpuByDb[k] }; }) : [];
    var h = pieCard('CPU by Database · since last refresh', 'CPU time used by the sessions of each database since the previous refresh. It is an estimate: sessions that closed in between are not counted.', cpuSlices,
      function (v) { return Math.round(v) + ' ms'; }, { id: 'pcpu', empty: cpuByDb ? 'No CPU used since the last refresh.' : 'Collecting data...' });

    var memSlices = bp.state === 'ready' ? bp.rows.map(function (r) { return { name: r.db, value: num(r.mb) }; }) : [];
    var memExtra;
    if (bp.state === 'ready') {
      memExtra = { foot: '<div class="pienote"><button class="link" data-bp="1">Reload</button></div>' };
    } else if (bp.state === 'loading') {
      memExtra = { empty: 'Reading the buffer pool...' };
    } else if (bp.state === 'error') {
      memExtra = { empty: 'Could not read it: ' + esc(bp.message), foot: '<div class="pienote"><button class="link" data-bp="1">Try Again</button></div>' };
    } else {
      memExtra = { empty: '<div><button class="piebtn" data-bp="1">Load Memory by Database</button><div class="pienote">Scans every cached page, so it only runs when you ask. It can take a few seconds on big servers.</div></div>' };
    }
    memExtra.id = 'pmem';
    h += pieCard('Memory by Database · buffer pool', 'How much of the data cache (buffer pool) each database is using right now.', memSlices, function (v) { return fmtSize(v); }, memExtra);

    var ioSlices = dbs.map(function (r) { var rt = rates[r.db]; return { name: r.db, value: rt ? rt.rmb + rt.wmb : 0 }; });
    h += pieCard('Disk I/O by Database · MB/s', 'Read plus write throughput of each database files between the last two refreshes.', ioSlices,
      function (v) { return fmt1(v) + ' MB/s'; }, { id: 'pio', empty: Object.keys(rates).length ? 'No disk activity.' : 'Collecting data...' });
    el('pies').innerHTML = h;
  }

  // ---- sortable, resizable headers ----
  function th(tbl, key, text, o) {
    o = o || {};
    var st = tbl === 'db' ? dbSort : procSort;
    var arrow = st.key === key ? (st.dir === 1 ? ' ▲' : ' ▼') : '';
    return '<th class="' + (o.nosort ? '' : 'sortable ') + (o.num ? 'num' : '') + '" data-t="' + tbl + '"' + (o.nosort ? '' : ' data-sort="' + key + '"') + tipAttr(o.tip) + '>' + text + arrow + '<span class="rz"></span></th>';
  }

  function applyWidths(tbl) {
    if (!tbl) { return; }
    var w = colW[tbl.getAttribute('data-t')];
    if (!w) { return; }
    tbl.classList.add('fx');
    var heads = tbl.querySelectorAll('thead th'), total = 0, i;
    for (i = 0; i < heads.length && i < w.length; i++) { heads[i].style.width = w[i] + 'px'; total += w[i]; }
    tbl.style.width = total + 'px';
  }

  function compare(a, b, numeric) {
    var x = a, y = b;
    if (numeric) { x = num(a); y = num(b); } else { x = String(a == null ? '' : a).toLowerCase(); y = String(b == null ? '' : b).toLowerCase(); }
    return x < y ? -1 : (x > y ? 1 : 0);
  }

  // ---- pager shared by both grids: pages of 10, Show All, and a Top limit ----
  function limited(list, kind) {
    var top = pg[kind].top;
    return top ? list.slice(0, top) : list;
  }
  function pagerHtml(kind, total) {
    var st = pg[kind], pages = Math.max(1, Math.ceil(total / PAGE)), h = '<div class="pager" data-pk="' + kind + '">', i;
    if (st.page > pages) { st.page = pages; }
    if (st.all) {
      h += '<button data-pg="paged">Show ' + PAGE + ' per Page</button><span class="info">Showing all ' + total + '</span>';
    } else {
      var start = Math.max(1, Math.min(st.page - 3, pages - 6)), end = Math.min(pages, start + 6);
      h += '<button data-pg="prev"' + (st.page <= 1 ? ' disabled' : '') + '>‹</button>';
      if (start > 1) { h += '<button data-pg="1">1</button>' + (start > 2 ? '<span class="gap">…</span>' : ''); }
      for (i = start; i <= end; i++) { h += '<button data-pg="' + i + '"' + (i === st.page ? ' class="on"' : '') + '>' + i + '</button>'; }
      if (end < pages) { h += (end < pages - 1 ? '<span class="gap">…</span>' : '') + '<button data-pg="' + pages + '">' + pages + '</button>'; }
      h += '<button data-pg="next"' + (st.page >= pages ? ' disabled' : '') + '>›</button>';
      h += '<button data-pg="all">Show All (' + total + ')</button>';
      h += '<span class="info">' + (total ? ((st.page - 1) * PAGE + 1) : 0) + '–' + Math.min(total, st.page * PAGE) + ' of ' + total + '</span>';
    }
    h += '<span class="top">Top <input class="topin" type="number" min="1" step="1" data-pk="' + kind + '" placeholder="All" value="' + (st.top || '') + '" title="Show only the first N rows of the grid. Leave empty for all."></span></div>';
    return h;
  }
  // Re-drawing the grid must not take the focus away from the Top box while the user types in it.
  function keepTopFocus(draw) {
    var ae = document.activeElement, saved = null;
    if (ae && ae.classList && ae.classList.contains('topin')) { saved = { kind: ae.getAttribute('data-pk'), value: ae.value, pos: ae.selectionStart }; }
    draw();
    if (saved) {
      var box = document.querySelector('.topin[data-pk="' + saved.kind + '"]');
      if (box) { box.value = saved.value; box.focus(); try { box.setSelectionRange(saved.pos, saved.pos); } catch (err) { /* number inputs have no selection */ } }
    }
  }

  // ---- databases ----
  function renderDbs() {
    keepTopFocus(drawDbs);
  }
  function drawDbs() {
    var q = el('dbq').value.trim().toLowerCase();
    var rows = dbs.map(function (r) {
      var rt = rates[r.db];
      var active = procs.filter(function (p) { return p.db === r.db && isActive(p); }).length;
      var blocked = procs.filter(function (p) { return p.db === r.db && blockedBy(p) > 0; }).length;
      return { name: r.db, size: num(r.size_mb), rt: rt, rmb: rt ? rt.rmb : 0, wmb: rt ? rt.wmb : 0, io: rt ? rt.rmb + rt.wmb : 0, lat: rt && rt.rlat != null ? rt.rlat : -1, active: active, blocked: blocked };
    });
    var total = rows.length;
    if (q) { rows = rows.filter(function (r) { return r.name.toLowerCase().indexOf(q) >= 0; }); }
    var k = dbSort.key, d = dbSort.dir;
    rows.sort(function (a, b) {
      var c = compare(a[k], b[k], k !== 'name');
      return c * d || compare(a.name, b.name, false);
    });
    var mx = 0;
    rows.forEach(function (r) { if (r.io > mx) { mx = r.io; } });
    rows = limited(rows, 'db');
    el('dbhint').textContent = Object.keys(rates).length ? total + ' databases' : total + ' databases · I/O rates appear after the 2nd refresh';
    if (!rows.length) { el('dbwrap').innerHTML = '<div class="empty">No databases found.</div>'; return; }
    var st = pg.db, pages = Math.max(1, Math.ceil(rows.length / PAGE));
    if (st.page > pages) { st.page = pages; }
    var shown = st.all ? rows : rows.slice((st.page - 1) * PAGE, st.page * PAGE);
    var h = '<table class="grid" data-t="db"><thead><tr>' + th('db', 'name', 'Database') + th('db', 'size', 'Size', { num: 1 }) + th('db', 'rmb', 'Read MB/s', { num: 1 }) + th('db', 'wmb', 'Write MB/s', { num: 1 }) +
      th('db', 'io', 'I/O Load') + th('db', 'lat', 'Latency r / w', { num: 1, tip: TIPS.lat }) + th('db', 'active', 'Active', { num: 1 }) + th('db', 'blocked', 'Blocked', { num: 1 }) + '</tr></thead><tbody>';
    shown.forEach(function (r) {
      var rt = r.rt;
      var w = mx > 0 ? Math.max(r.io > 0 ? 3 : 0, Math.round(r.io / mx * 100)) : 0;
      h += '<tr><td>' + esc(r.name) + '</td><td class="num">' + fmtSize(r.size) + '</td>' +
        '<td class="num">' + (rt ? fmt1(rt.rmb) : '—') + '</td><td class="num">' + (rt ? fmt1(rt.wmb) : '—') + '</td>' +
        '<td><svg class="bar" viewBox="0 0 100 6" preserveAspectRatio="none"><rect x="0" y="0" width="' + w + '" height="6"/></svg></td>' +
        '<td class="num">' + (rt ? (rt.rlat == null ? '—' : Math.round(rt.rlat)) + ' / ' + (rt.wlat == null ? '—' : Math.round(rt.wlat)) + ' ms' : '—') + '</td>' +
        '<td class="num">' + (r.active || '—') + '</td><td class="num">' + (r.blocked || '—') + '</td></tr>';
    });
    h += '</tbody></table>' + pagerHtml('db', rows.length);
    el('dbwrap').innerHTML = h;
    applyWidths(el('dbwrap').querySelector('table'));
  }

  // ---- processes ----
  function chainSet(list) {
    var s = {};
    list.forEach(function (p) {
      var b = blockedBy(p);
      if (b > 0) { s[p.spid] = true; s[String(b)] = true; }
    });
    return s;
  }

  // Head blockers first with the sessions they block underneath (indented), then everything else.
  function ordered(list) {
    var byId = {}, kids = {}, seen = {}, out = [];
    list.forEach(function (p) { byId[p.spid] = p; });
    list.forEach(function (p) {
      var b = String(blockedBy(p));
      if (b !== '0' && byId[b]) { if (!kids[b]) { kids[b] = []; } kids[b].push(p); }
    });
    function add(p, depth) {
      if (seen[p.spid]) { return; }
      seen[p.spid] = true;
      out.push({ p: p, depth: depth, head: depth === 0 && !!kids[p.spid] });
      (kids[p.spid] || []).forEach(function (c) { add(c, depth + 1); });
    }
    var roots = list.filter(function (p) { var b = String(blockedBy(p)); return b === '0' || !byId[b]; });
    roots.filter(function (p) { return kids[p.spid]; }).forEach(function (p) { add(p, 0); });
    var rest = roots.filter(function (p) { return !kids[p.spid]; });
    rest.sort(function (a, b) { return (isActive(b) - isActive(a)) || (num(b.secs) - num(a.secs)); });
    rest.forEach(function (p) { add(p, 0); });
    list.forEach(function (p) { add(p, 0); });
    return out;
  }

  function pill(status) {
    var c = status === 'running' || status === 'runnable' ? 'st-running' : (status === 'suspended' ? 'st-suspended' : (status === 'ended' ? 'st-ended' : 'st-sleeping'));
    return '<span class="pill ' + c + '">' + esc(status) + '</span>';
  }

  function visibleProcs() {
    var q = el('pq').value.trim().toLowerCase();
    var chain = chainSet(procs);
    return procs.filter(function (p) {
      if (procFilter === 'blocked' && !chain[p.spid]) { return false; }
      if (procFilter === 'active' && !isActive(p) && !chain[p.spid]) { return false; }
      if (q) {
        var hay = (p.spid + ' ' + p.login + ' ' + p.host + ' ' + p.db + ' ' + p.program + ' ' + p.command + ' ' + p.preview).toLowerCase();
        if (hay.indexOf(q) < 0) { return false; }
      }
      return true;
    });
  }

  function procList() {
    var list = visibleProcs();
    if (!procSort.key) { return ordered(list); }
    var heads = {};
    procs.forEach(function (p) { var b = blockedBy(p); if (b > 0) { heads[b] = true; } });
    var k = procSort.key, d = procSort.dir;
    list = list.slice().sort(function (a, b) {
      return compare(a[k], b[k], !!NUMERIC[k]) * d || (num(a.spid) - num(b.spid));
    });
    return list.map(function (p) { return { p: p, depth: 0, head: !!heads[p.spid] && blockedBy(p) === 0 }; });
  }

  function renderChips() {
    var chain = chainSet(procs);
    var nActive = procs.filter(function (p) { return isActive(p) || chain[p.spid]; }).length;
    var nBlocked = Object.keys(chain).length;
    function chip(k, text, n) { return '<button class="chip' + (procFilter === k ? ' on' : '') + '" data-filter="' + k + '">' + text + ' <b>' + n + '</b></button>'; }
    el('pchips').innerHTML = chip('active', 'Active', nActive) + chip('blocked', 'Blocking Chains', nBlocked) + chip('all', 'All', procs.length);
  }

  function procRow(o) {
    var p = o.p, blocked = blockedBy(p) > 0;
    var rc = 'pr' + (o.head ? ' is-head' : '') + (blocked ? ' is-blocked' : '') + (selected === p.spid ? ' sel' : '');
    var mark = o.head ? '⚠ ' : (o.depth > 0 ? '↳ ' : '');
    var h = '<tr class="' + rc + '" data-spid="' + esc(p.spid) + '">';
    h += '<td class="d' + Math.min(o.depth, 4) + '">' + mark + esc(p.spid) + '</td>';
    h += '<td>' + esc(p.login) + '</td><td>' + esc(p.host) + '</td><td>' + esc(p.db) + '</td>';
    h += '<td>' + pill(p.status) + '</td><td>' + esc(p.command) + '</td><td>' + esc(p.wait) + '</td>';
    h += '<td class="num">' + fmtDur(p.secs) + '</td>';
    h += '<td class="num">' + (num(p.cpu) ? Math.round(num(p.cpu)).toLocaleString() : '—') + '</td>';
    h += '<td class="num">' + (num(p.reads) ? Math.round(num(p.reads)).toLocaleString() : '—') + '</td>';
    h += '<td class="num">' + (num(p.open_tran) > 0 ? '<span class="tx">' + esc(p.open_tran) + '</span>' : '—') + '</td>';
    h += '<td class="num">' + (blocked ? esc(p.blocked_by) : '—') + '</td>';
    h += '<td class="prev" title="' + esc(p.preview) + '">' + esc(p.preview) + '</td></tr>';
    return h;
  }

  function renderProcs() {
    keepTopFocus(drawProcs);
  }
  function drawProcs() {
    renderChips();
    var list = limited(procList(), 'proc');
    el('prochint').textContent = procs.length + ' user sessions';
    if (!list.length) { el('procwrap').innerHTML = '<div class="empty">' + (procs.length ? 'No sessions match the filters.' : 'No user sessions.') + '</div>'; return; }
    var st = pg.proc, pages = Math.max(1, Math.ceil(list.length / PAGE));
    if (st.page > pages) { st.page = pages; }
    var shown = st.all ? list : list.slice((st.page - 1) * PAGE, st.page * PAGE);
    var h = '<table class="grid" data-t="proc"><thead><tr>' + th('proc', 'spid', 'SPID') + th('proc', 'login', 'Login') + th('proc', 'host', 'Host') + th('proc', 'db', 'Database') + th('proc', 'status', 'Status') +
      th('proc', 'command', 'Command') + th('proc', 'wait', 'Wait', { tip: TIPS.wait }) + th('proc', 'secs', 'Time', { num: 1, tip: TIPS.time }) + th('proc', 'cpu', 'CPU ms', { num: 1, tip: TIPS.cpums }) +
      th('proc', 'reads', 'Reads', { num: 1, tip: TIPS.reads }) + th('proc', 'open_tran', 'Tran', { num: 1, tip: TIPS.tran }) + th('proc', 'blocked_by', 'Blocked by', { num: 1, tip: TIPS.blockedby }) +
      th('proc', 'preview', 'SQL', { nosort: 1 }) + '</tr></thead><tbody>';
    shown.forEach(function (o) { h += procRow(o); });
    h += '</tbody></table>' + pagerHtml('proc', list.length);
    el('procwrap').innerHTML = h;
    applyWidths(el('procwrap').querySelector('table'));
  }

  function renderDetail(force) {
    var live = selected ? procs.filter(function (x) { return x.spid === selected; })[0] : null;
    if (live) { selRow = live; }
    var ended = !!selected && !live;
    var key = selected + '|' + (ended ? 'ended' : (live ? live.status + live.blocked_by : '')) + '|' + (sqlText[selected] === undefined ? 'L' : sqlText[selected].length);
    if (!force && key === detailKey) { return; }
    detailKey = key;
    if (!selected) { el('procdetail').innerHTML = ''; return; }
    var p = live || selRow;
    var txt = sqlText[selected];
    var body = txt === undefined ? (ended ? '-- The SQL text of this session was not loaded.' : 'Loading SQL...') : (txt === '' ? '-- No SQL text available for this session.' : txt);
    var who = p ? esc(p.login) + (p.host ? ' @ ' + esc(p.host) : '') + (p.db ? ' · ' + esc(p.db) : '') + (p.program ? ' · ' + esc(p.program) : '') : '';
    var h = '<div class="detail' + (ended ? ' ended' : '') + '"><div class="dhead"><b>SPID ' + esc(selected) + '</b>' + pill(ended ? 'ended' : (p ? p.status : '')) + '<span class="who">' + who + '</span>' +
      '<div class="dbtns"><button class="btn-ghost" data-act="copy">Copy SQL</button><button class="btn-ghost" data-act="open">Open in Editor</button>' +
      '<button class="btn-ghost" data-act="reload"' + (ended ? ' disabled' : '') + '>Reload</button>' +
      '<button class="btn-danger" data-act="kill"' + (ended ? ' disabled' : '') + '>Kill Session</button>' +
      '<button class="btn-ghost" data-act="close" title="Close">✕ Close</button></div></div>' +
      (ended ? '<div class="endnote">This session is no longer on the server. You can still read, copy or open its last SQL.</div>' : '') +
      '<pre class="sqlbox">' + esc(body) + '</pre></div>';
    el('procdetail').innerHTML = h;
  }

  function select(spid) {
    selected = spid;
    lastSel = spid;
    selRow = null;
    delete sqlText[spid];
    vscode.postMessage({ type: 'sql', spid: spid });
    renderProcs();
    renderDetail(true);
    // The panel opens below the grid: take the user there.
    setTimeout(function () { el('procdetail').scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 30);
  }

  function closeDetail() {
    var spid = selected || lastSel;
    selected = null;
    selRow = null;
    renderProcs();
    renderDetail(true);
    // Back to the row the user was looking at, if it is still on screen.
    var row = spid ? document.querySelector('tr.pr[data-spid="' + spid + '"]') : null;
    if (row) { row.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  }

  // ---- details of a chart: click a chart to see it big, with every database and more data ----
  function stats(a) {
    var mn = Infinity, mx = -Infinity, sum = 0;
    a.forEach(function (v) { if (v < mn) { mn = v; } if (v > mx) { mx = v; } sum += v; });
    return { min: mn, max: mx, avg: sum / a.length, last: a[a.length - 1] };
  }
  function bigChart(arr, arr2, fixedMax, unit, cls, times) {
    if (!arr || arr.length < 2) { return '<div class="nodata">Collecting data...</div>'; }
    var W = 760, H = 250, L = 64, R = 12, T = 12, B = 30;
    var mx = fixedMax || Math.max.apply(null, arr.concat(arr2 || [])) * 1.15;
    if (!mx || mx <= 0) { mx = 1; }
    function pts(a) {
      return a.map(function (v, i) { return (L + i * (W - L - R) / (a.length - 1)).toFixed(1) + ',' + (T + (H - T - B) * (1 - Math.min(v, mx) / mx)).toFixed(1); });
    }
    var p1 = pts(arr), line = p1.join(' '), grid = '';
    [0, 0.25, 0.5, 0.75, 1].forEach(function (fr) {
      var y = T + (H - T - B) * (1 - fr);
      grid += '<line class="gl" x1="' + L + '" x2="' + (W - R) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"/><text class="gt" x="' + (L - 8) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end">' + fmt1(mx * fr) + unit + '</text>';
    });
    if (times && times.length === arr.length) {
      var nl = Math.min(6, arr.length);
      for (var k = 0; k < nl; k++) {
        var ix = Math.round(k * (arr.length - 1) / (nl - 1));
        var gx = L + ix * (W - L - R) / (arr.length - 1);
        grid += '<text class="gt" x="' + gx.toFixed(1) + '" y="' + (H - 8) + '" text-anchor="' + (k === 0 ? 'start' : (k === nl - 1 ? 'end' : 'middle')) + '">' + stamp(new Date(times[ix])) + '</text>';
      }
    }
    var s = '<svg class="big ' + cls + '" viewBox="0 0 ' + W + ' ' + H + '">' + grid + '<polygon class="ar" points="' + L + ',' + (H - B) + ' ' + line + ' ' + (W - R) + ',' + (H - B) + '"/><polyline class="ln" points="' + line + '"/>';
    if (arr2) { s += '<polyline class="ln2" points="' + pts(arr2).join(' ') + '"/>'; }
    arr.forEach(function (v, i) {
      var xy = p1[i].split(',');
      s += '<circle class="hit" cx="' + xy[0] + '" cy="' + xy[1] + '" r="7"><title>' + (times && times[i] ? stamp(new Date(times[i])) + ' · ' : '') + fmt1(v) + unit + '</title></circle>';
    });
    return s + '</svg>';
  }
  function mstat(k, v) { return '<div class="mstat"><div class="k">' + k + '</div><div class="v">' + v + '</div></div>'; }

  function lineDetail(kind) {
    var arr, arr2 = null, times = null, unit, fixed = 0, cls, note, extra = '', title;
    if (kind === 'cpu') {
      times = cpuT;
      arr = cpu.map(function (c) { return c.sql; }); arr2 = cpu.map(function (c) { return c.other; }); unit = '%'; fixed = 100; cls = 'c-blue';
      title = 'CPU % · last ' + cpu.length + ' min';
      note = 'One sample per minute (the scheduler monitor of SQL Server). The blue line is SQL Server, the dashed grey line is everything else on the machine.';
    } else if (kind === 'mem') {
      times = hist.memT;
      arr = hist.mem; unit = ' GB'; cls = 'c-green'; title = 'Memory Used (GB) · this session';
      if (counters) { extra = mstat('Target', fmt1(num(counters.targetKb) / 1048576) + ' GB') + mstat('Page life expectancy', Math.round(num(counters.ple)).toLocaleString() + ' s'); }
      note = 'One sample per refresh while this panel is open.';
    } else {
      times = hist.ioT;
      arr = hist.io; unit = ' MB/s'; cls = 'c-orange'; title = 'Disk I/O · this session';
      if (ioNow) { extra = mstat('Read latency', ioNow.rlat == null ? '—' : Math.round(ioNow.rlat) + ' ms') + mstat('Write latency', ioNow.wlat == null ? '—' : Math.round(ioNow.wlat) + ' ms'); }
      note = 'Total read plus write throughput of all the databases, one sample per refresh while this panel is open.';
    }
    var h = '<div class="mhead"><h3>' + title + '</h3><button class="btn-ghost" data-mclose="1">✕ Close</button></div>';
    if (!arr || arr.length < 2) { return h + '<div class="nodata">Collecting data...</div>'; }
    var st = stats(arr);
    h += '<div class="mstats">' + mstat('Current', fmt1(st.last) + unit) + mstat('Minimum', fmt1(st.min) + unit) + mstat('Average', fmt1(st.avg) + unit) + mstat('Maximum', fmt1(st.max) + unit) + extra + '</div>';
    return h + bigChart(arr, arr2, fixed, unit, cls, times) + '<div class="mnote">' + note + ' ' + arr.length + ' samples.</div>';
  }

  // Every database of a pie chart (not only the top 6), with the numbers behind it.
  function pieRows(kind) {
    var rows = [], heads, title, note = '';
    if (kind === 'pcpu') {
      title = 'CPU by Database · since last refresh';
      heads = ['Database', 'CPU Time', 'Share', 'Sessions'];
      Object.keys(cpuByDb || {}).forEach(function (k) {
        var n = procs.filter(function (p) { return (p.db || '(no database)') === k; }).length;
        rows.push({ name: k, value: cpuByDb[k], cells: [Math.round(cpuByDb[k]).toLocaleString() + ' ms'], extra: [String(n)] });
      });
      note = 'An estimate: how much the CPU time of each session grew since the previous refresh. Sessions that closed in between are not counted.';
    } else if (kind === 'pmem') {
      title = 'Memory by Database · buffer pool';
      heads = ['Database', 'Memory', 'Share', 'Size on Disk'];
      if (bp.state === 'ready') {
        bp.rows.forEach(function (r) {
          var d = dbs.filter(function (x) { return x.db === r.db; })[0];
          rows.push({ name: r.db, value: num(r.mb), cells: [fmtSize(num(r.mb))], extra: [d ? fmtSize(num(d.size_mb)) : '—'] });
        });
      }
      note = 'How much of the data cache (buffer pool) each database is using at the moment it was loaded.';
    } else {
      title = 'Disk I/O by Database · MB/s';
      heads = ['Database', 'Read MB/s', 'Write MB/s', 'Total', 'Share'];
      dbs.forEach(function (r) {
        var rt = rates[r.db];
        if (rt && rt.rmb + rt.wmb > 0) { rows.push({ name: r.db, value: rt.rmb + rt.wmb, cells: [fmt1(rt.rmb), fmt1(rt.wmb)], total: fmt1(rt.rmb + rt.wmb) + ' MB/s' }); }
      });
      note = 'Read plus write throughput of the files of each database between the last two refreshes.';
    }
    rows.sort(function (a, b) { return b.value - a.value; });
    return { rows: rows, heads: heads, title: title, note: note, kind: kind };
  }

  function pieDetail(kind) {
    var m = pieRows(kind), q = (modal.q || '').toLowerCase(), total = 0;
    m.rows.forEach(function (r) { total += r.value; });
    var h = '';
    if (!m.rows.length || total <= 0) {
      h = kind === 'pmem' && bp.state !== 'ready'
        ? '<div class="nodata"><div><button class="piebtn" data-bp="1">Load Memory by Database</button><div class="pienote">' + (bp.state === 'loading' ? 'Reading the buffer pool...' : 'Scans every cached page, so it only runs when you ask.') + '</div></div></div>'
        : '<div class="nodata">Collecting data...</div>';
      return h;
    }
    // Donut: top 6 and the rest together, like the small chart.
    var top = m.rows.slice(0, 6), rest = m.rows.slice(6), angle = 0, shapes = '';
    if (rest.length) { var o = 0; rest.forEach(function (r) { o += r.value; }); top.push({ name: 'Others', value: o }); }
    top.forEach(function (s, i) {
      var frac = s.value / total, a1 = angle + frac * Math.PI * 2, ci = (rest.length && i === top.length - 1) ? 6 : i;
      shapes += frac > 0.9999 ? '<circle class="pc' + ci + '" cx="18" cy="18" r="17"><title>' + esc(s.name) + '</title></circle>' : '<path class="pc' + ci + '" d="' + slicePath(angle, a1) + '"><title>' + esc(s.name) + '</title></path>';
      angle = a1;
    });
    var head = '<tr>' + m.heads.map(function (t, i) { return '<th class="' + (i ? 'num' : '') + '">' + t + '</th>'; }).join('') + '</tr>';
    var body = '';
    m.rows.forEach(function (r, i) {
      if (q && r.name.toLowerCase().indexOf(q) < 0) { return; }
      var ci = i < 6 ? i : 6, pct = r.value / total * 100;
      var cells = r.cells.map(function (c) { return '<td class="num">' + c + '</td>'; }).join('');
      if (kind === 'pio') { cells += '<td class="num">' + r.total + '</td>'; }
      cells += '<td class="num">' + (pct >= 0.1 ? pct.toFixed(1) : '<0.1') + '%</td>';
      if (kind !== 'pio') { cells += r.extra.map(function (c) { return '<td class="num">' + c + '</td>'; }).join(''); }
      body += '<tr><td><span class="sw pc' + ci + '"></span>' + esc(r.name) + '</td>' + cells + '</tr>';
    });
    // The columns of the table follow m.heads: for the I/O chart the order is read, write, total, share.
    return '<div class="mpie"><svg class="pie bigpie" viewBox="0 0 36 36">' + shapes + '</svg><div class="mtable"><table><thead>' + head + '</thead><tbody>' + (body || '<tr><td colspan="9" class="empty">No database matches.</td></tr>') + '</tbody></table></div></div>' +
      '<div class="mnote">' + m.rows.length + ' databases · ' + esc(m.note) + '</div>';
  }

  function openModal(kind) {
    modal = { kind: kind, q: '' };
    var isPie = kind.charAt(0) === 'p';
    el('mbox').innerHTML = '<div id="mtop"></div>' + (isPie ? '<div class="toolrow"><input id="mq" class="searchbox" type="text" placeholder="Filter Databases..."></div>' : '') + '<div id="mbody"></div>';
    el('modal').classList.add('show');
    renderModal();
  }
  function closeModal() { modal = null; el('modal').classList.remove('show'); el('mbox').innerHTML = ''; }
  function renderModal() {
    if (!modal || !el('mbody')) { return; }
    var isPie = modal.kind.charAt(0) === 'p';
    if (isPie) {
      var m = pieRows(modal.kind);
      el('mtop').innerHTML = '<div class="mhead"><h3>' + m.title + '</h3><button class="btn-ghost" data-mclose="1">✕ Close</button></div>';
      el('mbody').innerHTML = pieDetail(modal.kind);
    } else {
      el('mtop').innerHTML = '';
      el('mbody').innerHTML = lineDetail(modal.kind);
    }
  }

  function renderAll() {
    renderCards();
    renderCharts();
    renderPies();
    renderDbs();
    renderProcs();
    renderDetail(false);
    renderModal();
  }

  function setTimer() {
    if (timer) { clearInterval(timer); timer = null; }
    if (el('auto').checked) {
      var s = parseInt(el('interval').value, 10);
      timer = setInterval(function () { vscode.postMessage({ type: 'refresh', auto: true }); }, s * 1000);
    }
  }

  // ---- column resizing ----
  document.addEventListener('mousedown', function (e) {
    var rz = e.target.closest ? e.target.closest('.rz') : null;
    if (!rz) { return; }
    e.preventDefault();
    e.stopPropagation();
    var head = rz.parentNode, tbl = head.closest('table'), key = tbl.getAttribute('data-t');
    if (!colW[key]) {
      colW[key] = Array.prototype.map.call(tbl.querySelectorAll('thead th'), function (x) { return x.offsetWidth; });
      applyWidths(tbl);
    }
    var idx = Array.prototype.indexOf.call(head.parentNode.children, head);
    resizing = { tbl: tbl, key: key, idx: idx, x: e.clientX, w: colW[key][idx] };
  });
  document.addEventListener('mousemove', function (e) {
    if (!resizing) { return; }
    colW[resizing.key][resizing.idx] = Math.max(50, resizing.w + e.clientX - resizing.x);
    applyWidths(resizing.tbl);
  });
  document.addEventListener('mouseup', function () {
    if (!resizing) { return; }
    resizing = null;
    justResized = true;
    setTimeout(function () { justResized = false; }, 0);
  });

  document.addEventListener('click', function (e) {
    var t = e.target;
    if (t.id === 'modal' || (t.closest && t.closest('[data-mclose]'))) { closeModal(); return; }
    if (justResized || t.closest('.rz')) { return; }

    var head = t.closest('th.sortable');
    if (head) {
      var tb = head.getAttribute('data-t'), k = head.getAttribute('data-sort');
      if (tb === 'db') {
        if (dbSort.key === k) { dbSort.dir = -dbSort.dir; } else { dbSort = { key: k, dir: k === 'name' ? 1 : -1 }; }
        pg.db.page = 1;
        renderDbs();
      } else {
        // Three states: ascending, descending, and back to the blocking tree order.
        if (procSort.key !== k) { procSort = { key: k, dir: 1 }; }
        else if (procSort.dir === 1) { procSort.dir = -1; }
        else { procSort = { key: '', dir: 1 }; }
        pg.proc.page = 1;
        renderProcs();
      }
      return;
    }

    var pgBtn = t.closest('[data-pg]');
    if (pgBtn) {
      var kind = pgBtn.closest('.pager').getAttribute('data-pk'), st = pg[kind], v = pgBtn.getAttribute('data-pg');
      if (v === 'all') { st.all = true; }
      else if (v === 'paged') { st.all = false; st.page = 1; }
      else if (v === 'prev') { st.page = Math.max(1, st.page - 1); }
      else if (v === 'next') { st.page = st.page + 1; }
      else { st.page = parseInt(v, 10) || 1; }
      if (kind === 'db') { renderDbs(); } else { renderProcs(); }
      return;
    }

    if (t.closest('[data-bp]')) { vscode.postMessage({ type: 'bufferpool' }); return; }
    var chartEl = t.closest('.chart[data-chart]');
    if (chartEl && chartEl.getAttribute('data-chart')) { openModal(chartEl.getAttribute('data-chart')); return; }
    var chip = t.closest('.chip');
    if (chip) { procFilter = chip.getAttribute('data-filter'); pg.proc.page = 1; renderProcs(); return; }
    var go = t.closest('.kpi.go');
    if (go) {
      procFilter = go.getAttribute('data-go');
      pg.proc.page = 1;
      renderProcs();
      el('procs').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    var act = t.closest('[data-act]');
    if (act && selected) {
      var a = act.getAttribute('data-act');
      var txt = sqlText[selected] || '';
      if (a === 'copy') { vscode.postMessage({ type: 'copy', text: txt }); }
      else if (a === 'open') { vscode.postMessage({ type: 'openSql', text: txt }); }
      else if (a === 'reload') { delete sqlText[selected]; vscode.postMessage({ type: 'sql', spid: selected }); renderDetail(true); }
      else if (a === 'kill') { vscode.postMessage({ type: 'kill', spid: selected }); }
      else if (a === 'close') { closeDetail(); }
      return;
    }
    var row = t.closest('tr.pr');
    if (row) { select(row.getAttribute('data-spid')); }
  });

  window.addEventListener('message', function (e) {
    var m = e.data;
    if (m.type === 'init') {
      el('interval').value = String(m.interval);
      if (el('interval').value !== String(m.interval)) { el('interval').value = '60'; }
      setTimer();
    } else if (m.type === 'metrics') {
      if (m.cpu) {
        cpu = m.cpu;
        var nowMs = Date.now();
        var tk = m.counters ? num(m.counters.ms) : (counters ? num(counters.ms) : 0);
        cpuT = cpu.map(function (c, i) { return tk && c.ts ? nowMs - (tk - c.ts) : nowMs - (cpu.length - 1 - i) * 60000; });
      }
      if (m.counters) { counters = m.counters; }
      if (m.dbs) { dbs = m.dbs; }
      if (m.procs) { procs = m.procs; cpuSample(); }
      if (m.counters && m.dbs) { sample(); }
      el('msg').className = m.warning ? 'msg warn' : 'msg';
      el('msg').textContent = m.warning ? 'Some data could not be read: ' + m.warning : '';
      el('sub').textContent = label + ' · Updated ' + stamp(new Date());
      renderAll();
    } else if (m.type === 'sqltext') {
      sqlText[m.spid] = m.text;
      if (selected === m.spid) { renderDetail(false); }
    } else if (m.type === 'bufferpool') {
      bp = { state: m.state, rows: m.rows || [], message: m.message || '' };
      renderPies();
      renderModal();
    } else if (m.type === 'closeDetail') {
      if (selected === m.spid) { selected = null; selRow = null; renderDetail(true); }
    } else if (m.type === 'error') {
      el('msg').className = 'msg err';
      el('msg').textContent = m.message;
    } else if (m.type === 'color') {
      applyColor(m.color);
    } else if (m.type === 'connection') {
      label = m.label;
      cpu = []; cpuT = []; counters = null; dbs = []; procs = [];
      hist = { mem: [], io: [], batch: [], memT: [], ioT: [] };
      prev = null; rates = {}; ioNow = null; batchNow = null; prevCpu = null; cpuByDb = null;
      bp = { state: 'idle', rows: [], message: '' };
      selected = null; selRow = null; sqlText = {}; detailKey = '';
      closeModal();
      pg = { db: { page: 1, all: false, top: null }, proc: { page: 1, all: false, top: null } };
      applyColor(m.color);
      el('sub').textContent = label;
      renderAll();
    } else if (m.type === 'loading') {
      var manual = m.on && !m.auto;
      el('autospin').className = 'spinner sm' + (m.on ? ' show' : '');
      el('refresh').disabled = manual;
      el('ricon').setAttribute('class', manual ? 'spin' : '');
    }
  });

  el('refresh').addEventListener('click', function () { vscode.postMessage({ type: 'refresh', auto: false }); });
  el('change').addEventListener('click', function () { vscode.postMessage({ type: 'changeConnection' }); });
  el('auto').addEventListener('change', setTimer);
  el('interval').addEventListener('change', setTimer);
  el('dbq').addEventListener('input', function () { pg.db.page = 1; renderDbs(); });
  el('pq').addEventListener('input', function () { pg.proc.page = 1; renderProcs(); });
  // The Top box: a positive number limits the grid to its first rows; empty (or anything else) removes the limit.
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && modal) { closeModal(); } });
  document.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'mq' && modal) { modal.q = e.target.value; el('mbody').innerHTML = pieDetail(modal.kind); }
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (!t.classList || !t.classList.contains('topin')) { return; }
    var kind = t.getAttribute('data-pk'), n = parseInt(t.value, 10);
    pg[kind].top = (isNaN(n) || n < 1) ? null : n;
    pg[kind].page = 1;
    if (kind === 'db') { renderDbs(); } else { renderProcs(); }
  });

  el('sub').textContent = label;
  renderAll();
  vscode.postMessage({ type: 'ready' });
})();
`;

function getHtml(label: string, color: string, nonce: string): string {
    const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
    const safeLabel = label.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style nonce="${nonce}">${CSS}</style>
</head>
<body data-label="${safeLabel}" data-color="${color.replace(/"/g, "")}">${BODY}
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}
