import * as vscode from "vscode";
import { randomBytes } from "crypto";
import { openJobEditor } from "./jobEditor";
import { panelIcon, closeBottomPanel } from "./panelIcons";

// What the panel needs from the extension (keeps this file independent from extension.ts).
export interface JobsSource {
    label: string;
    key: string;      // identifies the connection profile: one monitor per profile
    color?: () => string;   // color of the connection pill (read again on every refresh)
    changeConnection(): void | Promise<void>;
    queryRows(database: string, inner: string, cols: string[], orderBy?: string): Promise<Record<string, string>[]>;
    queryText(database: string, query: string): Promise<string>;
    exec(database: string, query: string): Promise<void>;
    batchSeparator(): string;
    integrated?: boolean;
}

const GUID = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;
const HISTORY_LIMIT = 400;

// msdb stores dates/times as integers (yyyymmdd / hhmmss): format them as 'yyyy-mm-dd hh:mm:ss' (24h).
const sqlDT = (d: string, t: string): string =>
    `ISNULL(CASE WHEN ${d} = 0 THEN '' ELSE STUFF(STUFF(CAST(${d} AS VARCHAR(8)), 7, 0, '-'), 5, 0, '-') + ' ' + ` +
    `STUFF(STUFF(RIGHT('000000' + CAST(${t} AS VARCHAR(6)), 6), 5, 0, ':'), 3, 0, ':') END, '')`;

// run_duration is hhmmss as an integer: convert to seconds.
const sqlSecs = (e: string): string => `(${e} / 10000 * 3600 + (${e} / 100 % 100) * 60 + ${e} % 100)`;

// The last run of each job comes from msdb.dbo.sysjobservers (one row per job, kept by SQL Server Agent)
// instead of searching sysjobhistory for every job, which is very slow when the history is big.
const JOBS_COLS = ["job_id", "name", "enabled", "status", "last_run", "last_duration", "next_run", "elapsed"];
const JOBS_QUERY = `
SELECT
    CONVERT(VARCHAR(36), j.job_id) AS job_id,
    j.name AS name,
    CASE WHEN j.enabled = 1 THEN 'Yes' ELSE 'No' END AS enabled,
    CASE
        WHEN act.start_execution_date IS NOT NULL AND act.stop_execution_date IS NULL THEN 'Running'
        WHEN lh.last_run_date IS NULL OR lh.last_run_date = 0 THEN 'Never run'
        WHEN lh.last_run_outcome = 0 THEN 'Failed'
        WHEN lh.last_run_outcome = 1 THEN 'Succeeded'
        WHEN lh.last_run_outcome = 2 THEN 'Retry'
        WHEN lh.last_run_outcome = 3 THEN 'Canceled'
        ELSE 'Never run'
    END AS status,
    ${sqlDT("lh.last_run_date", "lh.last_run_time")} AS last_run,
    CAST(ISNULL(${sqlSecs("lh.last_run_duration")}, 0) AS VARCHAR(12)) AS last_duration,
    ISNULL(CONVERT(VARCHAR(19), act.next_scheduled_run_date, 120), '') AS next_run,
    CASE WHEN act.start_execution_date IS NOT NULL AND act.stop_execution_date IS NULL
        THEN CAST(CASE WHEN DATEDIFF(SECOND, act.start_execution_date, GETDATE()) < 0 THEN 0
                       ELSE DATEDIFF(SECOND, act.start_execution_date, GETDATE()) END AS VARCHAR(12))
        ELSE '' END AS elapsed
FROM msdb.dbo.sysjobs j
OUTER APPLY (
    SELECT TOP 1 sv.last_run_outcome, sv.last_run_date, sv.last_run_time, sv.last_run_duration
    FROM msdb.dbo.sysjobservers sv
    WHERE sv.job_id = j.job_id
    ORDER BY sv.last_run_date DESC, sv.last_run_time DESC
) lh
OUTER APPLY (
    SELECT TOP 1 a.start_execution_date, a.stop_execution_date, a.next_scheduled_run_date
    FROM msdb.dbo.sysjobactivity a
    WHERE a.job_id = j.job_id
      AND a.session_id = (SELECT MAX(s.session_id) FROM msdb.dbo.syssessions s)
) act`;

// General information of one job (owner, category, description, dates).
const INFO_COLS = ["owner", "category", "description", "created", "modified"];
function infoQuery(jobId: string): string {
    return `SELECT ISNULL(SUSER_SNAME(j.owner_sid), '') AS owner, ISNULL(c.name, '') AS category,
    ISNULL(j.description, '') AS description,
    CONVERT(VARCHAR(19), j.date_created, 120) AS created, CONVERT(VARCHAR(19), j.date_modified, 120) AS modified
FROM msdb.dbo.sysjobs j
LEFT JOIN msdb.dbo.syscategories c ON c.category_id = j.category_id
WHERE j.job_id = '${jobId}'`;
}

const STEP_COLS = ["step_id", "step_name", "subsystem", "db", "last_outcome"];
function stepsQuery(jobId: string): string {
    return `SELECT CAST(s.step_id AS VARCHAR(10)) AS step_id, s.step_id AS sid, s.step_name AS step_name,
    s.subsystem AS subsystem, ISNULL(s.database_name, '') AS db,
    CASE WHEN ISNULL(s.last_run_date, 0) = 0 THEN 'Never run' WHEN s.last_run_outcome = 0 THEN 'Failed' WHEN s.last_run_outcome = 1 THEN 'Succeeded' WHEN s.last_run_outcome = 2 THEN 'Retry' WHEN s.last_run_outcome = 3 THEN 'Canceled' ELSE '' END AS last_outcome
FROM msdb.dbo.sysjobsteps s
WHERE s.job_id = '${jobId}'`;
}

const HISTORY_COLS = ["seq", "step_id", "step_name", "status", "run_at", "duration", "message"];
function historyQuery(jobId: string): string {
    return `SELECT TOP ${HISTORY_LIMIT} h.instance_id AS seq, CAST(h.step_id AS VARCHAR(10)) AS step_id, ISNULL(h.step_name, '') AS step_name,
    CASE h.run_status WHEN 0 THEN 'Failed' WHEN 1 THEN 'Succeeded' WHEN 2 THEN 'Retry' WHEN 3 THEN 'Canceled' WHEN 4 THEN 'In progress' ELSE '' END AS status,
    ${sqlDT("h.run_date", "h.run_time")} AS run_at,
    CAST(${sqlSecs("h.run_duration")} AS VARCHAR(12)) AS duration,
    LEFT(ISNULL(h.message, ''), 1000) AS message
FROM msdb.dbo.sysjobhistory h
WHERE h.job_id = '${jobId}'
ORDER BY h.instance_id DESC`;
}

const SCHEDULE_COLS = [
    "name", "enabled", "freq_type", "freq_interval", "freq_subday_type", "freq_subday_interval",
    "freq_relative_interval", "freq_recurrence_factor", "active_start_date", "active_start_time", "active_end_time", "next_run",
];
function schedulesQuery(jobId: string): string {
    return `SELECT s.name AS name, CASE WHEN s.enabled = 1 THEN 'Yes' ELSE 'No' END AS enabled,
    CAST(s.freq_type AS VARCHAR(10)) AS freq_type, CAST(s.freq_interval AS VARCHAR(10)) AS freq_interval,
    CAST(s.freq_subday_type AS VARCHAR(10)) AS freq_subday_type, CAST(s.freq_subday_interval AS VARCHAR(10)) AS freq_subday_interval,
    CAST(s.freq_relative_interval AS VARCHAR(10)) AS freq_relative_interval, CAST(s.freq_recurrence_factor AS VARCHAR(10)) AS freq_recurrence_factor,
    CAST(s.active_start_date AS VARCHAR(10)) AS active_start_date, CAST(s.active_start_time AS VARCHAR(10)) AS active_start_time,
    CAST(s.active_end_time AS VARCHAR(10)) AS active_end_time,
    ${sqlDT("js.next_run_date", "js.next_run_time")} AS next_run
FROM msdb.dbo.sysjobschedules js
INNER JOIN msdb.dbo.sysschedules s ON s.schedule_id = js.schedule_id
WHERE js.job_id = '${jobId}'`;
}

// Actions that change the server. Every one of them asks for confirmation first.
const ACTIONS: { [key: string]: { button: string; done: string; sql: (id: string) => string } } = {
    start: { button: "Start Job", done: "started", sql: id => `EXEC msdb.dbo.sp_start_job @job_id = '${id}'` },
    stop: { button: "Stop Job", done: "stop requested", sql: id => `EXEC msdb.dbo.sp_stop_job @job_id = '${id}'` },
    enable: { button: "Enable Job", done: "enabled", sql: id => `EXEC msdb.dbo.sp_update_job @job_id = '${id}', @enabled = 1` },
    disable: { button: "Disable Job", done: "disabled", sql: id => `EXEC msdb.dbo.sp_update_job @job_id = '${id}', @enabled = 0` },
    delete: { button: "Delete Job", done: "deleted", sql: id => `EXEC msdb.dbo.sp_delete_job @job_id = '${id}'` },
};

const escapeHtml = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const oneLine = (s: unknown) => String(s ?? "").replace(/[\r\n]+/g, " ");
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

// Short notice (about one second) that something was copied.
function copiedNotice(text: string) {
    void vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: text }, () => new Promise<void>(resolve => setTimeout(resolve, 1000)));
}

function errorText(error: any): string {
    const msg = String(error?.message ?? error);
    if (/request failed to complete/i.test(msg)) {
        return msg + " (you can increase sqlScriptToolkit.requestTimeout in the settings)";
    }
    return /permission|denied/i.test(msg)
        ? msg + " (the login needs access to msdb, for example the SQLAgentReaderRole role; to start, stop or enable jobs it needs SQLAgentOperatorRole)"
        : msg;
}

interface Monitor { panel: vscode.WebviewPanel; replace(next: JobsSource): void }
const monitors = new Map<string, Monitor>();

// Switches the monitor of "fromKey" to another connection (used by "Change Connection").
// If the new profile already has its own monitor, that one is shown instead.
export function replaceJobsSource(fromKey: string, next: JobsSource): boolean {
    const m = monitors.get(fromKey);
    if (!m) { return false; }
    if (next.key !== fromKey) {
        const other = monitors.get(next.key);
        if (other) { other.panel.reveal(); return true; }
    }
    m.replace(next);
    return true;
}

// One monitor per connection profile: asking for a profile that is already open takes you to its tab.
export function showJobsPanel(initial: JobsSource) {
    const existing = monitors.get(initial.key);
    if (existing) { existing.panel.reveal(); closeBottomPanel(); return; }
    let source = initial;
    const panel = vscode.window.createWebviewPanel(
        "sqlScriptToolkit.jobs",
        `Job Activity Monitor - ${source.label}`,
        vscode.ViewColumn.Active,
        { enableScripts: true, retainContextWhenHidden: true }
    );
    closeBottomPanel();
    panel.iconPath = panelIcon("jobs");
    const entry: Monitor = { panel, replace: () => { /* set below */ } };
    monitors.set(source.key, entry);
    panel.onDidDispose(() => { monitors.delete(source.key); });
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
    const loadJobs = async (auto: boolean) => {
        // Auto-refresh does nothing while the tab is hidden or a load is still running.
        if (auto && (busy || !panel.visible)) { return; }
        // A manual load waits for the one in progress instead of being lost.
        while (busy) { await delay(200); }
        busy = true;
        const src = source;
        post({ type: "color", color: src.color?.() ?? "" });
        post({ type: "loading", on: true, auto });
        try {
            const rows = await src.queryRows("msdb", JOBS_QUERY, JOBS_COLS);
            if (src === source) { post({ type: "jobs", rows, auto }); }
        } catch (error: any) {
            if (src === source) { post({ type: "error", message: errorText(error) }); }
        } finally {
            busy = false;
            post({ type: "loading", on: false, auto });
        }
        // The connection was changed while this load was running: load again with the new one.
        if (src !== source) { await loadJobs(false); }
    };

    entry.replace = (next: JobsSource) => {
        monitors.delete(source.key);
        source = next;
        monitors.set(source.key, entry);
        panel.title = `Job Activity Monitor - ${next.label}`;
        post({ type: "connection", label: next.label, color: next.color?.() });
        void loadJobs(false);
    };

    // Only requested when a job is opened (never with the list), so the list loads faster.
    const loadDetail = async (jobId: string) => {
        if (!GUID.test(jobId)) { return; }
        const src = source;
        try {
            const [info, steps, history, schedules] = await Promise.all([
                src.queryRows("msdb", infoQuery(jobId), INFO_COLS),
                src.queryRows("msdb", stepsQuery(jobId), STEP_COLS, "t.sid"),
                src.queryRows("msdb", historyQuery(jobId), HISTORY_COLS, "t.seq DESC"),
                src.queryRows("msdb", schedulesQuery(jobId), SCHEDULE_COLS, "t.name"),
            ]);
            if (src !== source) { return; }
            post({ type: "detail", jobId, info: info[0] ?? null, steps, history, schedules, capped: history.length >= HISTORY_LIMIT });
        } catch (error: any) {
            if (src === source) { post({ type: "detail", jobId, error: errorText(error) }); }
        }
    };

    // "Go to Step": the Job Editor opens on that step.
    const editStep = async (m: any) => {
        const jobId = String(m.jobId);
        const stepId = parseInt(String(m.stepId), 10);
        if (!GUID.test(jobId) || isNaN(stepId)) { return; }
        try {
            await openJobEditor(source, jobId, () => { void loadJobs(false); }, stepId);
        } catch (error: any) {
            vscode.window.showErrorMessage(`Error opening the Job Editor: ${errorText(error)}`);
        }
    };

    const runAction = async (m: any) => {
        const def = ACTIONS[String(m.action)];
        const jobId = String(m.jobId);
        if (!def || !GUID.test(jobId)) { return; }
        const name = oneLine(m.jobName);
        const choice = await vscode.window.showWarningMessage(
            `${def.button}: "${name}" on ${source.label}?`,
            { modal: true, detail: m.action === "delete" ? "This cannot be undone. Its steps, schedules and history are deleted too." : undefined },
            def.button
        );
        if (choice !== def.button) { return; }

        // Shows the loading animation (and scrolls to the top) right away.
        post({ type: "loading", on: true, auto: false });
        try {
            await source.exec("msdb", def.sql(jobId));
            vscode.window.showInformationMessage(`Job "${name}": ${def.done}.`);
            if (m.action === "start" || m.action === "stop") { await delay(1500); }
        } catch (error: any) {
            post({ type: "loading", on: false, auto: false });
            vscode.window.showErrorMessage(`${def.button} failed: ${errorText(error)}`);
            return;
        }
        await loadJobs(false);
    };

    panel.webview.onDidReceiveMessage(async (m: any) => {
        switch (m?.type) {
            case "ready":
            case "refresh":
                await loadJobs(!!m.auto);
                break;
            case "detail":
                await loadDetail(String(m.jobId));
                break;
            case "action":
                await runAction(m);
                break;
            case "editJobForm":
                await openJobEditor(source, String(m.jobId), () => { void loadJobs(false); });
                break;
            case "duplicateJobForm":
                await openJobEditor(source, null, () => { void loadJobs(false); }, undefined, String(m.jobId));
                break;
            case "newJob":
                await openJobEditor(source, null, () => { void loadJobs(false); });
                break;
            case "editStep":
                await editStep(m);
                break;
            case "changeConnection":
                await source.changeConnection();
                break;
            case "copy":
                await vscode.env.clipboard.writeText(String(m.text ?? ""));
                copiedNotice("Copied");
                break;
        }
    });
}

// ---------------------------------------------------------------------------
// Webview (HTML + CSS + JS). Colors come from the VS Code theme variables.
// NOTE: the CSS/JS below are plain strings: no backticks, no dollar-brace and no backslashes inside them.
// ---------------------------------------------------------------------------

const BODY = `
<div class="header">
  <h1>Job Activity Monitor</h1>
  <div class="conn" id="sub"></div>
</div>
<div class="toolbar">
  <div class="search">
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="6.5" cy="6.5" r="4.5"/><path d="M10 10l4 4" stroke-linecap="round"/></svg>
    <input id="q" class="searchbox" type="text" placeholder="Search jobs by name...">
  </div>
  <button id="refresh" class="btn-refresh">
    <svg id="ricon" width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8a5.5 5.5 0 1 1-1.7-4"/><path d="M13.5 2.5v3h-3"/></svg>
    <span>Refresh</span>
  </button>
  <button id="newjob" class="btn-refresh" title="Create a new job">
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v10"/><path d="M3 8h10"/></svg>
    <span>New Job</span>
  </button>
  <button id="change" class="btn-refresh" title="Use another connection">
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5.5h10.5"/><path d="M10 3l2.5 2.5L10 8"/><path d="M14 10.5H3.5"/><path d="M6 8l-2.5 2.5L6 13"/></svg>
    <span>Change Connection</span>
  </button>
  <div class="autowrap">
    <span class="spinner sm" id="autospin"></span>
    <label class="auto"><input type="checkbox" id="auto"> Auto-Refresh</label>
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
<div class="chips" id="chips"></div>
<div id="msg" class="msg"></div>
<div class="stage">
  <div class="card" id="gridwrap"></div>
  <div id="overlay" class="show"><div class="spinner"></div><div>Loading jobs...</div></div>
</div>
<div id="menu"></div>`;

const CSS = `
body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); background: var(--vscode-editor-background); margin: 0; padding: 28px 32px 48px; }
h1 { font-size: 1.9em; font-weight: 600; letter-spacing: -0.01em; margin: 0 0 4px; }
.sub { color: var(--vscode-descriptionForeground); }
.conn { display: inline-flex; align-items: center; gap: 8px; margin-top: 4px; padding: 6px 14px; font-weight: 500; border-radius: 8px; color: var(--vscode-foreground); background: color-mix(in srgb, var(--pill, #8b7cf6) 20%, transparent); border: 1px solid color-mix(in srgb, var(--pill, #8b7cf6) 55%, transparent); }
.conn::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--pill, #8b7cf6); }
.btn-edit { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; font-size: 0.9em; color: var(--vscode-foreground); background: none; border: 1px solid var(--vscode-panel-border); border-radius: 6px; cursor: pointer; }
.mini tr.sched-off td { background: color-mix(in srgb, var(--vscode-errorForeground, #f14c4c) 10%, transparent); }
.btn-edit:hover { background: var(--vscode-list-hoverBackground); border-color: var(--vscode-focusBorder); }
.toolbar { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; margin: 22px 0 16px; }
.search { position: relative; flex: 0 1 440px; min-width: 240px; color: var(--vscode-descriptionForeground); }
.search svg { position: absolute; left: 13px; top: 50%; transform: translateY(-50%); }
.searchbox { width: 100%; box-sizing: border-box; padding: 10px 14px 10px 38px; font-size: 1em; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); border-radius: 6px; }
.searchbox:focus { outline: 1px solid var(--vscode-focusBorder); }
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
.chips { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 16px; }
.chip { padding: 4px 14px; font-size: 0.92em; color: var(--vscode-descriptionForeground); background: none; border: 1px solid var(--vscode-panel-border); border-radius: 999px; cursor: pointer; }
.chip b { margin-left: 4px; color: var(--vscode-foreground); font-weight: 600; }
.chip:hover { background: var(--vscode-list-hoverBackground); }
.chip.on { color: var(--vscode-foreground); background: color-mix(in srgb, var(--vscode-focusBorder) 22%, transparent); border-color: var(--vscode-focusBorder); }
.msg { margin-bottom: 10px; }
.msg.err { padding: 10px 14px; border-radius: 8px; color: var(--vscode-errorForeground, #f14c4c); background: color-mix(in srgb, var(--vscode-errorForeground, #f14c4c) 10%, transparent); }
.stage { position: relative; min-height: 260px; }
#gridwrap:empty { display: none; }
.card { border: 1px solid var(--vscode-panel-border); border-radius: 10px; overflow: hidden; background: color-mix(in srgb, var(--vscode-editor-foreground) 2%, var(--vscode-editor-background)); }
#overlay { display: none; position: absolute; inset: 0; z-index: 5; flex-direction: column; align-items: center; gap: 14px; padding-top: 90px; border-radius: 10px; color: var(--vscode-descriptionForeground); background: color-mix(in srgb, var(--vscode-editor-background) 72%, transparent); }
#overlay.show { display: flex; }
table { border-collapse: collapse; width: 100%; }
table.grid thead th { text-align: left; padding: 13px 16px; font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; white-space: nowrap; color: var(--vscode-descriptionForeground); }
th.sortable { cursor: pointer; user-select: none; }
th.sortable:hover { color: var(--vscode-foreground); }
tr.job td { padding: 13px 16px; white-space: nowrap; border-top: 1px solid color-mix(in srgb, var(--vscode-panel-border) 70%, transparent); }
tr.job { cursor: pointer; }
tr.job:hover { background: var(--vscode-list-hoverBackground); }
tr.job.open { background: color-mix(in srgb, var(--vscode-editor-foreground) 4%, transparent); }
tr.job.is-failed td:first-child { box-shadow: inset 3px 0 0 var(--vscode-charts-red, #f14c4c); }
tr.job.is-running td:first-child { box-shadow: inset 3px 0 0 var(--vscode-charts-blue, #3794ff); }
td.num, th.num { font-variant-numeric: tabular-nums; }
td.act, th.act { width: 70px; text-align: center; }
.more { padding: 0 10px; font-weight: bold; color: var(--vscode-foreground); background: none; border: none; border-radius: 4px; cursor: pointer; }
.more:hover { background: var(--vscode-toolbar-hoverBackground, var(--vscode-list-hoverBackground)); }
.badge { margin-left: 8px; padding: 1px 8px; font-size: 0.78em; color: var(--vscode-descriptionForeground); border: 1px solid var(--vscode-panel-border); border-radius: 999px; }
.badge.off { font-weight: 600; color: var(--vscode-errorForeground, #f14c4c); background: color-mix(in srgb, var(--vscode-errorForeground, #f14c4c) 10%, transparent); border-color: color-mix(in srgb, var(--vscode-errorForeground, #f14c4c) 45%, transparent); }
.pill { display: inline-flex; align-items: center; gap: 6px; padding: 2px 11px; font-size: 0.86em; font-weight: 500; color: var(--c); background: color-mix(in srgb, var(--c) 14%, transparent); border-radius: 999px; }
.pill::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--c); }
.st-failed { --c: var(--vscode-charts-red, #f14c4c); }
.st-succeeded { --c: var(--vscode-charts-green, #73c991); }
.st-running, .st-in-progress { --c: var(--vscode-charts-blue, #3794ff); }
.st-retry, .st-canceled { --c: var(--vscode-charts-yellow, #cca700); }
.st-never-run { --c: var(--vscode-descriptionForeground, #8a8a8a); }
.st-running::before, .st-in-progress::before { animation: pulse 1.4s ease-in-out infinite; }
tr.detail > td { padding: 4px 24px 22px 56px; white-space: normal; background: color-mix(in srgb, var(--vscode-editor-foreground) 3%, transparent); }
.info { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 14px 28px; margin: 16px 0 4px; }
.info > div { min-width: 0; }
.info .wide { grid-column: 1 / -1; }
.info .k { margin-bottom: 3px; font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; color: var(--vscode-descriptionForeground); }
.info .v { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.info .desc { max-width: 90ch; cursor: help; }
.sec { margin: 18px 0 8px; font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; color: var(--vscode-descriptionForeground); }
.mini th { text-align: left; padding: 6px 12px; font-size: 0.85em; font-weight: 600; color: var(--vscode-descriptionForeground); border-bottom: 1px solid var(--vscode-panel-border); }
.mini td { padding: 7px 12px; vertical-align: top; border-bottom: 1px solid color-mix(in srgb, var(--vscode-panel-border) 60%, transparent); }
.msgcell { white-space: pre-wrap; word-break: break-word; font-family: var(--vscode-editor-font-family); font-size: 0.9em; }
tr.run { cursor: pointer; }
tr.run:hover { background: var(--vscode-list-hoverBackground); }
td.car { width: 18px; color: var(--vscode-descriptionForeground); }
tr.runsteps > td { padding: 2px 0 10px 18px; background: none; }
table.inner { margin: 4px 0; }
button.link { padding: 0; color: var(--vscode-textLink-foreground); background: none; border: none; cursor: pointer; }
button.link:hover { text-decoration: underline; }
.empty, .loading { padding: 12px; color: var(--vscode-descriptionForeground); }
.err { color: var(--vscode-errorForeground, #f14c4c); }
#menu { position: fixed; display: none; z-index: 10; min-width: 170px; padding: 4px 0; border-radius: 6px; color: var(--vscode-menu-foreground, var(--vscode-foreground)); background: var(--vscode-menu-background, var(--vscode-editorWidget-background)); border: 1px solid var(--vscode-menu-border, var(--vscode-panel-border)); box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3); }
#menu div { padding: 6px 16px; cursor: pointer; }
#menu div:hover { background: var(--vscode-menu-selectionBackground, var(--vscode-list-hoverBackground)); }
#menu div.sep { padding: 0; margin: 4px 0; height: 1px; cursor: default; background: var(--vscode-menu-separatorBackground, var(--vscode-panel-border)); }
.infohead { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }
.editcard { margin: 16px 0 6px; padding: 16px; border: 1px solid var(--vscode-focusBorder); border-radius: 10px; background: color-mix(in srgb, var(--vscode-editor-foreground) 3%, var(--vscode-editor-background)); }
.editgrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px 20px; }
.editgrid label { display: flex; flex-direction: column; gap: 5px; font-size: 0.75em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; color: var(--vscode-descriptionForeground); }
.editgrid .wide { grid-column: 1 / -1; }
.editgrid input, .editgrid textarea { font: inherit; font-weight: normal; text-transform: none; letter-spacing: normal; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); border-radius: 6px; padding: 8px 10px; resize: vertical; }
.editgrid input:focus, .editgrid textarea:focus { outline: 1px solid var(--vscode-focusBorder); }
.editbar { display: flex; align-items: center; gap: 10px; margin-top: 14px; }
.edithint { margin-left: auto; font-size: 0.9em; color: var(--vscode-descriptionForeground); }
.btn-primary { padding: 7px 16px; font-weight: 600; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: none; border-radius: 6px; cursor: pointer; }
.btn-primary:hover { background: var(--vscode-button-hoverBackground); }
.btn-ghost { padding: 7px 14px; color: var(--vscode-foreground); background: none; border: 1px solid var(--vscode-panel-border); border-radius: 6px; cursor: pointer; }
.btn-ghost:hover { background: var(--vscode-list-hoverBackground); }
`;

const SCRIPT = `
(function () {
  var vscode = acquireVsCodeApi();
  var label = document.body.getAttribute('data-label') || '';
  function applyColor(c) { if (c) { document.documentElement.style.setProperty('--pill', c); } }
  applyColor(document.body.getAttribute('data-color'));
  var jobs = [];
  var loaded = false;
  var active = {};
  var sortKey = 'name';
  var sortDir = 1;
  var expanded = null;
  var details = {};
  var openRuns = {};
  var timer = null;
  var menuId = null;
  var ORDER = { 'Running': 0, 'Failed': 1, 'Retry': 2, 'Canceled': 3, 'Never run': 4, 'Succeeded': 5 };
  var FILTERS = [['failed', 'Failed'], ['running', 'Running'], ['succeeded', 'Succeeded'], ['enabled', 'Enabled'], ['disabled', 'Disabled']];
  var DAYS = [[1, 'Sun'], [2, 'Mon'], [4, 'Tue'], [8, 'Wed'], [16, 'Thu'], [32, 'Fri'], [64, 'Sat']];

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtDur(sec) {
    var s = parseInt(sec, 10);
    if (isNaN(s)) { return ''; }
    if (s < 0) { s = 0; }
    return pad(Math.floor(s / 3600)) + ':' + pad(Math.floor((s % 3600) / 60)) + ':' + pad(s % 60);
  }
  function stamp(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  function cls(status) { return 'st-' + String(status).replace(/ /g, '-').toLowerCase(); }
  function rank(s) { return ORDER[s] != null ? ORDER[s] : 9; }
  function pill(status) { return '<span class="pill ' + cls(status) + '">' + esc(status) + '</span>'; }
  function isRunning(id) {
    return jobs.some(function (j) { return j.job_id === id && j.status === 'Running'; });
  }

  function matches(j, key) {
    if (key === 'enabled') { return j.enabled === 'Yes'; }
    if (key === 'disabled') { return j.enabled === 'No'; }
    return j.status.toLowerCase() === key;
  }

  function visible() {
    var q = el('q').value.trim().toLowerCase();
    var keys = Object.keys(active).filter(function (k) { return active[k]; });
    return jobs.filter(function (j) {
      if (q && j.name.toLowerCase().indexOf(q) < 0) { return false; }
      return keys.every(function (k) { return matches(j, k); });
    });
  }

  function durSec(j) {
    if (j.status === 'Running') { return parseInt(j.elapsed, 10) || 0; }
    return j.last_run ? (parseInt(j.last_duration, 10) || 0) : -1;
  }

  function sorted(list) {
    return list.slice().sort(function (a, b) {
      var x, y;
      if (sortKey === 'status') { x = rank(a.status); y = rank(b.status); }
      else if (sortKey === 'duration') { x = durSec(a); y = durSec(b); }
      else { x = String(a[sortKey] || '').toLowerCase(); y = String(b[sortKey] || '').toLowerCase(); }
      var r = x < y ? -1 : (x > y ? 1 : 0);
      if (r !== 0) { return r * sortDir; }
      return a.name.localeCompare(b.name);
    });
  }

  function renderChips() {
    var none = !Object.keys(active).some(function (k) { return active[k]; });
    var h = '<button class="chip' + (none ? ' on' : '') + '" data-filter="all">All <b>' + jobs.length + '</b></button>';
    FILTERS.forEach(function (f) {
      var n = jobs.filter(function (j) { return matches(j, f[0]); }).length;
      h += '<button class="chip' + (active[f[0]] ? ' on' : '') + '" data-filter="' + f[0] + '">' + f[1] + ' <b>' + n + '</b></button>';
    });
    el('chips').innerHTML = h;
  }

  function th(key, text, extra) {
    var arrow = sortKey === key ? (sortDir === 1 ? ' ▲' : ' ▼') : '';
    return '<th class="sortable ' + (extra || '') + '" data-sort="' + key + '">' + text + arrow + '</th>';
  }

  // ---- general info (owner, category, dates, description with tooltip) ----
  function infoHtml(j, info) {
    if (!info) { return ''; }
    function item(k, v) {
      return '<div><div class="k">' + k + '</div><div class="v">' + esc(v || '—') + '</div></div>';
    }
    var desc = info.description || '';
    var pencil = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 13.5l.8-3.2 7.6-7.6 2.4 2.4-7.6 7.6z"/><path d="M9.6 3.9l2.4 2.4"/></svg>';
    var copyIcon = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="5.5" width="8" height="8" rx="1.2"/><path d="M10.5 5.5V3.7A1.2 1.2 0 0 0 9.3 2.5H3.7A1.2 1.2 0 0 0 2.5 3.7v5.6a1.2 1.2 0 0 0 1.2 1.2h1.8"/></svg>';
    return '<div class="infohead"><button class="btn-edit dupjob" data-id="' + esc(j.job_id) + '">' + copyIcon + 'Duplicate Job</button><button class="btn-edit editjob" data-id="' + esc(j.job_id) + '">' + pencil + 'Edit Job</button></div>' +
      '<div class="info">' + item('Owner', info.owner) + item('Category', info.category) + item('Created', info.created) + item('Last modified', info.modified) +
      '<div class="wide"><div class="k">Description</div><div class="v desc"' + (desc ? ' title="' + esc(desc) + '"' : '') + '>' + esc(desc || '—') + '</div></div></div>';
  }

  // ---- schedules ----
  function hms(v) {
    var s = String(parseInt(v, 10) || 0);
    while (s.length < 6) { s = '0' + s; }
    return s.substr(0, 2) + ':' + s.substr(2, 2) + ':' + s.substr(4, 2);
  }
  function dateFmt(v) {
    var s = String(v);
    return s.substr(0, 4) + '-' + s.substr(4, 2) + '-' + s.substr(6, 2);
  }
  function describe(s) {
    var ft = parseInt(s.freq_type, 10), fi = parseInt(s.freq_interval, 10), fr = parseInt(s.freq_recurrence_factor, 10);
    var rel = parseInt(s.freq_relative_interval, 10), sdt = parseInt(s.freq_subday_type, 10), sdi = parseInt(s.freq_subday_interval, 10);
    var when = '';
    if (ft === 1) { when = 'Once on ' + dateFmt(s.active_start_date); }
    else if (ft === 4) { when = fi <= 1 ? 'Every day' : 'Every ' + fi + ' days'; }
    else if (ft === 8) {
      var names = DAYS.filter(function (d) { return (fi & d[0]) !== 0; }).map(function (d) { return d[1]; }).join(', ');
      when = (fr <= 1 ? 'Every week' : 'Every ' + fr + ' weeks') + ' on ' + names;
    } else if (ft === 16) {
      when = 'Day ' + fi + ' of ' + (fr <= 1 ? 'every month' : 'every ' + fr + ' months');
    } else if (ft === 32) {
      var ord = { 1: 'first', 2: 'second', 4: 'third', 8: 'fourth', 16: 'last' }[rel] || '';
      var dn = { 1: 'Sunday', 2: 'Monday', 3: 'Tuesday', 4: 'Wednesday', 5: 'Thursday', 6: 'Friday', 7: 'Saturday', 8: 'day', 9: 'weekday', 10: 'weekend day' }[fi] || '';
      when = 'The ' + ord + ' ' + dn + ' of ' + (fr <= 1 ? 'every month' : 'every ' + fr + ' months');
    } else if (ft === 64) { return 'When SQL Server Agent starts'; }
    else if (ft === 128) { return 'When the computer is idle'; }
    var at;
    if (sdt === 2 || sdt === 4 || sdt === 8) {
      var unit = sdt === 2 ? 'second' : (sdt === 4 ? 'minute' : 'hour');
      at = 'every ' + sdi + ' ' + unit + (sdi > 1 ? 's' : '') + ', between ' + hms(s.active_start_time) + ' and ' + hms(s.active_end_time);
    } else {
      at = 'at ' + hms(s.active_start_time);
    }
    return when + ', ' + at;
  }

  function schedulesHtml(list) {
    if (!list.length) { return '<div class="empty">No schedules.</div>'; }
    var h = '<table class="mini"><thead><tr><th>Name</th><th>Enabled</th><th>Occurs</th><th>Next run</th></tr></thead><tbody>';
    list.forEach(function (s) {
      var off = s.enabled === 'No';
      h += '<tr class="' + (off ? 'sched-off' : '') + '"><td>' + esc(s.name) + (off ? '<span class="badge off">Disabled</span>' : '') + '</td><td>' + esc(s.enabled) + '</td><td>' + esc(describe(s)) + '</td><td>' + esc(s.next_run || '—') + '</td></tr>';
    });
    return h + '</tbody></table>';
  }

  // ---- steps ----
  function stepsHtml(j, steps) {
    var h = '<table class="mini"><thead><tr><th>#</th><th>Name</th><th>Type</th><th>Database</th><th>Last outcome</th><th></th></tr></thead><tbody>';
    steps.forEach(function (s) {
      h += '<tr><td>' + esc(s.step_id) + '</td><td>' + esc(s.step_name) + '</td><td>' + esc(s.subsystem) + '</td><td>' + esc(s.db) + '</td><td>' + (s.last_outcome ? pill(s.last_outcome) : '') + '</td>' +
        '<td><button class="link stepedit" data-job="' + esc(j.job_id) + '" data-step="' + esc(s.step_id) + '">Go to Step</button></td></tr>';
    });
    return h + '</tbody></table>';
  }

  // ---- history (grouped like SSMS: one row per run, steps inside) ----
  function groupHistory(rows, capped) {
    var asc = rows.slice().sort(function (a, b) { return Number(a.seq) - Number(b.seq); });
    var groups = [];
    var pending = [];
    asc.forEach(function (r) {
      if (r.step_id === '0') { groups.push({ outcome: r, steps: pending }); pending = []; }
      else { pending.push(r); }
    });
    if (pending.length) { groups.push({ outcome: null, steps: pending }); }
    if (capped && groups.length) { groups.shift(); }
    groups.reverse();
    return groups.slice(0, 25);
  }

  function historyHtml(j, d) {
    if (!d.groups.length) { return '<div class="empty">No history.</div>'; }
    var h = '<table class="mini hist"><thead><tr><th></th><th>Date</th><th>Result</th><th>Duration</th><th>Message</th></tr></thead><tbody>';
    d.groups.forEach(function (g) {
      var o = g.outcome;
      var key = j.job_id + ':' + (o ? o.seq : 'now');
      var open = !!openRuns[key];
      var status = o ? o.status : 'In progress';
      var when = o ? o.run_at : (g.steps.length ? g.steps[0].run_at : '');
      var dur = o ? fmtDur(o.duration) : '';
      var msg = o ? o.message : 'The job is running.';
      h += '<tr class="run" data-key="' + esc(key) + '"><td class="car">' + (g.steps.length ? (open ? '▾' : '▸') : '') + '</td><td>' + esc(when) + '</td><td>' + pill(status) + '</td><td>' + dur + '</td><td class="msgcell">' + esc(msg) + '</td></tr>';
      if (open && g.steps.length) {
        var steps = g.steps.slice().sort(function (a, b) { return Number(a.step_id) - Number(b.step_id); });
        h += '<tr class="runsteps"><td></td><td colspan="4"><table class="mini inner"><thead><tr><th>Step</th><th>Result</th><th>Duration</th><th>Message</th></tr></thead><tbody>';
        steps.forEach(function (s) {
          h += '<tr><td>' + esc(s.step_id + ' - ' + s.step_name) + '</td><td>' + pill(s.status) + '</td><td>' + fmtDur(s.duration) + '</td><td class="msgcell">' + esc(s.message) + '</td></tr>';
        });
        h += '</tbody></table></td></tr>';
      }
    });
    return h + '</tbody></table>';
  }

  function detailHtml(j) {
    var d = details[j.job_id];
    if (!d) { return '<div class="loading"><span class="spinner sm"></span> Loading details...</div>'; }
    if (d.error) { return '<div class="err">' + esc(d.error) + '</div>'; }
    return infoHtml(j, d.info) +
      '<div class="sec">Schedules</div>' + schedulesHtml(d.schedules) +
      '<div class="sec">Steps</div>' + stepsHtml(j, d.steps) +
      '<div class="sec">History</div>' + historyHtml(j, d);
  }

  function row(j) {
    var running = j.status === 'Running';
    var rc = 'job' + (expanded === j.job_id ? ' open' : '') + (j.status === 'Failed' ? ' is-failed' : '') + (running ? ' is-running' : '');
    var dur = running ? fmtDur(j.elapsed) : (j.last_run ? fmtDur(j.last_duration) : '');
    var h = '<tr class="' + rc + '" data-id="' + esc(j.job_id) + '">';
    h += '<td>' + esc(j.name) + (j.enabled === 'No' ? '<span class="badge off">Disabled</span>' : '') + '</td>';
    h += '<td>' + pill(j.status) + '</td>';
    h += '<td class="num">' + esc(j.last_run || '—') + '</td>';
    h += '<td class="num">' + (dur || '—') + '</td>';
    h += '<td class="num">' + esc(j.next_run || '—') + '</td>';
    h += '<td class="act"><button class="more" data-id="' + esc(j.job_id) + '">···</button></td></tr>';
    if (expanded === j.job_id) { h += '<tr class="detail"><td colspan="6">' + detailHtml(j) + '</td></tr>'; }
    return h;
  }

  function render() {
    renderChips();
    if (!loaded) { el('gridwrap').innerHTML = ''; return; }
    var list = sorted(visible());
    var h = '<table class="grid"><thead><tr>' + th('name', 'Name') + th('status', 'Status') + th('last_run', 'Last run') + th('duration', 'Duration') + th('next_run', 'Next run') + '<th class="act">Actions</th></tr></thead><tbody>';
    if (!list.length) {
      h += '<tr><td colspan="6" class="empty">' + (jobs.length ? 'No jobs match the filters.' : 'No jobs found.') + '</td></tr>';
    }
    list.forEach(function (j) { h += row(j); });
    el('gridwrap').innerHTML = h + '</tbody></table>';
  }

  function toggle(id) {
    if (expanded === id) { expanded = null; render(); return; }
    expanded = id;
    render();
    vscode.postMessage({ type: 'detail', jobId: id });
  }

  function openMenu(btn) {
    menuId = btn.getAttribute('data-id');
    var j = jobs.filter(function (x) { return x.job_id === menuId; })[0];
    if (!j) { return; }
    var items = [];
    items.push(j.status === 'Running' ? ['stop', 'Stop Job'] : ['start', 'Start Job']);
    items.push(j.enabled === 'Yes' ? ['disable', 'Disable Job'] : ['enable', 'Enable Job']);
    items.push(['edit', 'Edit Job...']);
    items.push(['duplicate', 'Duplicate Job...']);
    items.push(['sep', '']);
    items.push(['copy-name', 'Copy Job Name']);
    items.push(['copy-id', 'Copy Job ID']);
    items.push(['sep', '']);
    items.push(['delete', 'Delete Job']);
    var m = el('menu');
    m.innerHTML = items.map(function (i) {
      return i[0] === 'sep' ? '<div class="sep"></div>' : '<div data-action="' + i[0] + '">' + i[1] + '</div>';
    }).join('');
    m.style.display = 'block';
    var r = btn.getBoundingClientRect();
    // Near the bottom of the window the menu opens upwards, so it is never cut.
    var top = r.bottom + 2;
    if (top + m.offsetHeight > window.innerHeight - 8) { top = Math.max(8, r.top - m.offsetHeight - 2); }
    m.style.top = top + 'px';
    m.style.left = Math.max(8, r.right - m.offsetWidth) + 'px';
  }

  function menuAction(action) {
    var j = jobs.filter(function (x) { return x.job_id === menuId; })[0];
    if (!j) { return; }
    if (action === 'edit') {
      vscode.postMessage({ type: 'editJobForm', jobId: j.job_id });
    } else if (action === 'duplicate') {
      vscode.postMessage({ type: 'duplicateJobForm', jobId: j.job_id });
    } else if (action === 'copy-name' || action === 'copy-id') {
      vscode.postMessage({ type: 'copy', text: action === 'copy-id' ? j.job_id : j.name });
    } else {
      vscode.postMessage({ type: 'action', action: action, jobId: j.job_id, jobName: j.name });
    }
  }

  function setTimer() {
    if (timer) { clearInterval(timer); timer = null; }
    if (el('auto').checked) {
      var s = parseInt(el('interval').value, 10);
      timer = setInterval(function () { vscode.postMessage({ type: 'refresh', auto: true }); }, s * 1000);
    }
  }

  document.addEventListener('click', function (e) {
    var t = e.target;
    var menu = el('menu');
    if (!t.closest('#menu') && !t.closest('.more')) { menu.style.display = 'none'; }

    var item = t.closest('#menu div');
    if (item) {
      var a = item.getAttribute('data-action');
      if (a) { menuAction(a); menu.style.display = 'none'; }
      return;
    }

    var chip = t.closest('.chip');
    if (chip) {
      var f = chip.getAttribute('data-filter');
      if (f === 'all') { active = {}; } else { active[f] = !active[f]; }
      render();
      return;
    }

    var head = t.closest('th.sortable');
    if (head) {
      var k = head.getAttribute('data-sort');
      if (sortKey === k) { sortDir = -sortDir; } else { sortKey = k; sortDir = 1; }
      render();
      return;
    }

    var more = t.closest('.more');
    if (more) { openMenu(more); return; }

    var stepEdit = t.closest('.stepedit');
    if (stepEdit) {
      vscode.postMessage({ type: 'editStep', jobId: stepEdit.getAttribute('data-job'), stepId: stepEdit.getAttribute('data-step') });
      return;
    }
    var dupBtn = t.closest('.dupjob');
    if (dupBtn) { vscode.postMessage({ type: 'duplicateJobForm', jobId: dupBtn.getAttribute('data-id') }); return; }
    var editBtn = t.closest('.editjob');
    if (editBtn) { vscode.postMessage({ type: 'editJobForm', jobId: editBtn.getAttribute('data-id') }); return; }

    var run = t.closest('tr.run');
    if (run) {
      var key = run.getAttribute('data-key');
      openRuns[key] = !openRuns[key];
      render();
      return;
    }

    if (t.closest('tr.detail')) { return; }
    var tr = t.closest('tr.job');
    if (tr) { toggle(tr.getAttribute('data-id')); }
  });

  window.addEventListener('message', function (e) {
    var m = e.data;
    if (m.type === 'jobs') {
      jobs = m.rows;
      loaded = true;
      el('msg').className = 'msg';
      el('msg').textContent = '';
      el('sub').textContent = label + ' · Updated ' + stamp(new Date());
      render();
      // The open job is reloaded, except on auto-refresh unless it is running (keeps auto-refresh light).
      if (expanded && (!m.auto || isRunning(expanded))) { vscode.postMessage({ type: 'detail', jobId: expanded }); }
    } else if (m.type === 'error') {
      el('msg').className = 'msg err';
      el('msg').textContent = m.message;
    } else if (m.type === 'detail') {
      if (m.error) {
        details[m.jobId] = { error: m.error };
      } else {
        details[m.jobId] = { info: m.info, steps: m.steps, schedules: m.schedules, groups: groupHistory(m.history, m.capped) };
      }
      if (expanded === m.jobId) { render(); }
    } else if (m.type === 'color') {
      applyColor(m.color);
    } else if (m.type === 'connection') {
      label = m.label;
      applyColor(m.color);
      jobs = [];
      loaded = false;
      expanded = null;
      details = {};
      openRuns = {};
      el('sub').textContent = label;
      render();
    } else if (m.type === 'loading') {
      var manual = m.on && !m.auto;
      el('overlay').className = manual ? 'show' : '';
      el('autospin').className = 'spinner sm' + (m.on && m.auto ? ' show' : '');
      el('refresh').disabled = manual;
      el('ricon').setAttribute('class', manual ? 'spin' : '');
      // Go back to the top so the loading animation is always in sight.
      if (manual) { window.scrollTo({ top: 0, behavior: 'smooth' }); }
    }
  });

  el('refresh').addEventListener('click', function () { vscode.postMessage({ type: 'refresh', auto: false }); });
  el('change').addEventListener('click', function () { vscode.postMessage({ type: 'changeConnection' }); });
  el('newjob').addEventListener('click', function () { vscode.postMessage({ type: 'newJob' }); });
  el('auto').addEventListener('change', setTimer);
  el('interval').addEventListener('change', setTimer);
  el('q').addEventListener('input', render);

  el('sub').textContent = label;
  vscode.postMessage({ type: 'ready' });
})();
`;

function getHtml(label: string, color: string, nonce: string): string {
    const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style nonce="${nonce}">${CSS}</style>
</head>
<body data-label="${escapeHtml(label)}" data-color="${escapeHtml(color)}">${BODY}
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}