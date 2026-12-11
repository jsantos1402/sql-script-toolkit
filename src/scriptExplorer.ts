import * as vscode from "vscode";
import { randomBytes, createHash } from "crypto";
import * as fs from "fs/promises";
import * as path from "path";
import * as os from "os";
import { panelIcon, closeBottomPanel } from "./panelIcons";
import { BODY, CSS, SCRIPT } from "./explorerView";

// ---------------------------------------------------------------------------
// What the panel needs from the extension (keeps this file independent from extension.ts).
// ---------------------------------------------------------------------------

export interface ExplorerObject { name: string; type: string }   // name is "schema.name" (just "name" for assemblies and database triggers)

// One connection (the source of the panel, or the target of a comparison).
export interface ExplorerConn {
    label: string;
    key: string;                       // identifies the connection profile
    endpointKey?: string;              // normalized host:port to detect same-server/same-database across profiles
    color?: () => string;
    defaultDatabase?: string;
    databases(): Promise<string[]>;
    objects(database: string): Promise<ExplorerObject[]>;
    definition(database: string, obj: ExplorerObject): Promise<string>;   // "" when the object does not exist
    queryRows(database: string, inner: string, cols: string[], orderBy?: string, signal?: AbortSignal): Promise<Record<string, string>[]>;
    exec(database: string, query: string): Promise<void>;
    execSession?(database: string, fn: (exec: (query: string) => Promise<void>) => Promise<void>, signal?: AbortSignal): Promise<void>;
}

export interface ExplorerSource extends ExplorerConn {
    changeConnection(): void | Promise<void>;
    pickTarget(): Promise<ExplorerConn | undefined>;
    connectByTarget?(targetLabel: string, targetKey?: string): Promise<ExplorerConn | undefined>;
    openJobStep(jobId: string, stepId?: number): Promise<void>;
    openDiff(title: string, leftName: string, left: string, rightName: string, right: string): void;
    batchSeparator(): string;
    defaults(): { includeDatabase: boolean; useAlter: boolean };
    toAlter(script: string): string;
    localHistoryBase?: () => string;
    historyDays?: () => number;
    setHistoryDays?: (days: number) => Promise<void>;
}

const GUID = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;
const PREVIEW_MAX = 25;          // objects shown together in the preview of Browse
const SEARCH_MAX = 300;          // objects whose text is read by one search
const TABS_CONFIRM = 10;         // opening more tabs than this asks first

const APPLY_ALTER = new Set(["PROCEDURE", "FUNCTION", "VIEW", "TRIGGER", "SYNONYM"]);
const APPLY_DROP = new Set(["PROCEDURE", "FUNCTION", "VIEW", "TRIGGER", "SYNONYM", "SEQUENCE", "TYPE"]);
const BACKUP_TYPES = new Set(["PROCEDURE", "FUNCTION", "VIEW", "SYNONYM"]);
const CREATE_ORDER = ["TYPE", "SEQUENCE", "SYNONYM", "TABLE", "FUNCTION", "VIEW", "PROCEDURE", "TRIGGER", "ASSEMBLY"];

const TYPE_FOLDER: Record<string, string> = {
    TABLE: "tables", VIEW: "views", PROCEDURE: "procedures", FUNCTION: "functions",
    TRIGGER: "triggers", SYNONYM: "synonyms", SEQUENCE: "sequences", TYPE: "types", ASSEMBLY: "assemblies",
};
const FOLDER_TYPE: Record<string, string> = Object.fromEntries(Object.entries(TYPE_FOLDER).map(([k, v]) => [v, k]));
const STATUS_FOLDER: Record<string, string> = { src: "only_in_source", diff: "different", tgt: "only_in_target" };

const pad2 = (n: number) => String(n).padStart(2, "0");
function fmtDate(d: Date, kind: "day" | "compact" | "readable" | "file"): string {
    const Y = d.getFullYear(), M = pad2(d.getMonth() + 1), D = pad2(d.getDate());
    const H = pad2(d.getHours()), m = pad2(d.getMinutes()), s = pad2(d.getSeconds());
    if (kind === "day") { return `${Y}${M}${D}`; }
    if (kind === "compact") { return `${Y}${M}${D}${H}${m}${s}`; }
    if (kind === "file") { return `${Y}${M}${D}_${H}${m}${s}`; }
    return `${Y}-${M}-${D} ${H}:${m}:${s}`;
}

function formatBackupSuffix(template: string, d: Date): string {
    const raw = (template || "BK[YYYYMMDDHHMM]").trim();
    const Y = String(d.getFullYear()), YY = Y.slice(-2), M = pad2(d.getMonth() + 1), D = pad2(d.getDate());
    const H = pad2(d.getHours()), m = pad2(d.getMinutes()), s = pad2(d.getSeconds());
    let seenHour = false;
    const replaceTokens = (txt: string) => txt.replace(/YYYY|YY|DD|HH|MI|mm|SS|ss|MM/gi, tok => {
        const up = tok.toUpperCase();
        if (up === "YYYY") { return Y; }
        if (up === "YY") { return YY; }
        if (up === "DD") { return D; }
        if (up === "HH") { seenHour = true; return H; }
        if (up === "MI" || tok === "mm") { return m; }
        if (up === "SS") { return s; }
        if (up === "MM") { return seenHour ? m : M; }
        return tok;
    });
    const out = (raw.includes("[")
        ? raw.replace(/\[([^\]]*)\]/g, (_m, inner: string) => replaceTokens(inner))
        : replaceTokens(raw)
    ).replace(/[[\]]/g, "").trim();
    return out || `BK${Y}${M}${D}${H}${m}`;
}

function backupSuffixRegex(template: string): RegExp {
    const raw = (template || "BK[YYYYMMDDHHMM]").trim() || "BK[YYYYMMDDHHMM]";
    const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const tokensToRegex = (txt: string) => {
        let out = "";
        const re = /YYYY|YY|DD|HH|MI|mm|SS|ss|MM/gi;
        let last = 0, m: RegExpExecArray | null;
        while ((m = re.exec(txt)) !== null) {
            out += escRe(txt.slice(last, m.index));
            out += m[0].length === 4 ? "\\d{4}" : "\\d{2}";
            last = m.index + m[0].length;
        }
        return out + escRe(txt.slice(last));
    };
    let pat = "";
    if (raw.includes("[")) {
        let last = 0, m: RegExpExecArray | null;
        const br = /\[([^\]]*)\]/g;
        while ((m = br.exec(raw)) !== null) {
            pat += escRe(raw.slice(last, m.index));
            pat += tokensToRegex(m[1]);
            last = m.index + m[0].length;
        }
        pat += escRe(raw.slice(last));
    } else {
        pat = tokensToRegex(raw);
    }
    pat = pat.trim();
    if (!pat) { pat = "BK\\d{12}"; }
    return new RegExp(`_${pat}(?:_\\d+)?$`, "i");
}

function localChangelogRoot(defaultBase?: string): string {
    const cfg = vscode.workspace.getConfiguration("sqlScriptToolkit");
    const custom = (cfg.get<string>("compareLocalHistoryPath", "") || "").trim();
    const base = custom || (process.platform === "win32"
        ? (process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"))
        : (defaultBase || os.homedir()));
    return path.join(base, "SQL Script Toolkit", "Script Explorer", "Compare", "Changelog");
}

function renameCreateHeader(script: string, backupName: string): string {
    const bq = qname(backupName);
    return script.replace(
        /^((?:\s|--[^\r\n]*|\/\*[\s\S]*?\*\/)*CREATE\s+(?:OR\s+ALTER\s+)?(?:PROCEDURE|PROC|FUNCTION|VIEW|TRIGGER|SYNONYM)\s+)(?:(?:\[[^\]]+\]|[^\s.\[(]+)\s*\.\s*)?(?:\[[^\]]+\]|[^\s(]+)/i,
        (_m, head: string) => head + bq
    );
}

const bareObjectName = (fullName: string) => {
    const dot = fullName.indexOf(".");
    return dot < 0 ? fullName : fullName.slice(dot + 1);
};
const shortHash = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 6);
const buildPairDir = (sourceLabel: string, sdb: string, targetLabel: string, tdb: string) => {
    const clip = (s: string, n: number) => safeFile(s).slice(0, n);
    const hash = shortHash(`${sourceLabel}|${sdb}|${targetLabel}|${tdb}`);
    return `${clip(sourceLabel, 14)}_${clip(sdb, 14)}_to_${clip(targetLabel, 14)}_${clip(tdb, 14)}_${hash}`;
};
const buildHistFileBase = (objName: string, stampStr: string) => {
    const clean = safeFile(objName);
    const base = clean.length > 48 ? `${clean.slice(0, 40)}_${shortHash(objName)}` : clean;
    return `${base}_${stampStr}`;
};

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const oneLine = (s: unknown) => String(s ?? "").replace(/[\r\n]+/g, " ");

function copiedNotice(text: string) {
    void vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: text }, () => delay(1000));
}

function errorText(error: any): string {
    const msg = String(error?.message ?? error);
    if (/request failed to complete/i.test(msg)) {
        return msg + " (another session may be locking this object, or you can increase sqlScriptToolkit.requestTimeout in the settings)";
    }
    return msg;
}

// Runs fn over the list with at most "limit" calls at the same time. The results keep the order of the list.
async function mapLimit<T, R>(list: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
    const out: R[] = new Array(list.length);
    let next = 0;
    const worker = async () => {
        while (next < list.length) {
            const i = next++;
            out[i] = await fn(list[i], i);
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
    return out;
}

const cleanItems = (v: any): ExplorerObject[] =>
    (Array.isArray(v) ? v : []).filter(o => o && typeof o.name === "string" && typeof o.type === "string")
        .map(o => ({ name: String(o.name), type: String(o.type) }));

const normalize = (s: string) => s.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim();
const hashDef = (s: string) => s ? createHash("sha256").update(normalize(s), "utf8").digest("hex") : "";
const qid = (s: string) => `[${s.replace(/]/g, "]]")}]`;
const qname = (full: string) => {
    const i = full.indexOf(".");
    return i < 0 ? qid(full) : `${qid(full.slice(0, i))}.${qid(full.slice(i + 1))}`;
};
const safeFile = (s: string) => s.replace(/[\\/:*?"<>|]/g, "_");

function dropSql(o: ExplorerObject): string {
    const q = qname(o.name);
    switch (o.type) {
        case "PROCEDURE": return `DROP PROCEDURE ${q}`;
        case "FUNCTION": return `DROP FUNCTION ${q}`;
        case "VIEW": return `DROP VIEW ${q}`;
        case "SYNONYM": return `DROP SYNONYM ${q}`;
        case "SEQUENCE": return `DROP SEQUENCE ${q}`;
        case "TYPE": return `DROP TYPE ${q}`;
        case "TRIGGER": return o.name.includes(".") ? `DROP TRIGGER ${q}` : `DROP TRIGGER ${q} ON DATABASE`;
        default: return "";
    }
}

function splitBatches(sql: string, sep: string): string[] {
    const out: string[] = [];
    let cur: string[] = [];
    const flush = () => { const b = cur.join("\n").trim(); if (b) { out.push(b); } cur = []; };
    for (const line of sql.split(/\r?\n/)) {
        if (line.trim().toUpperCase() === sep.trim().toUpperCase()) { flush(); } else { cur.push(line); }
    }
    flush();
    return out;
}

const sqlLit = (s: string) => `N'${s.replace(/'/g, "''")}'`;
// Parses '%' wildcards while honoring '\%' as a literal '%'.
function parseSearchTokens(q: string): { parts: string[]; hasWildcard: boolean; hasLiteral: boolean } {
    const parts: string[] = [];
    let cur = "", hasWildcard = false;
    for (let i = 0; i < q.length; i++) {
        const ch = q.charAt(i);
        if (ch === "\\" && q.charAt(i + 1) === "%") { cur += "%"; i++; }
        else if (ch === "%") { parts.push(cur); cur = ""; hasWildcard = true; }
        else { cur += ch; }
    }
    parts.push(cur);
    const hasLiteral = parts.join("").trim().length > 0;
    return { parts, hasWildcard, hasLiteral };
}
// LIKE pattern: supports SQL '%' wildcard when the user includes unescaped '%'; '\%' matches a literal '%'.
function likePattern(q: string): string {
    const escLike = (s: string) => s.replace(/[\\%_[]/g, c => "\\" + c);
    const { parts } = parseSearchTokens(q);
    return sqlLit("%" + parts.map(escLike).join("%") + "%");
}

function searchRegex(q: string, matchCase: boolean, wholeWord: boolean): RegExp {
    const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
    const { parts, hasWildcard } = parseSearchTokens(q);
    let e: string;
    if (hasWildcard) {
        const escParts = parts.map(escRe);
        if (escParts.length === 2 && escParts[0] && !escParts[1]) {
            e = `(?<![A-Za-z0-9_@#$])${escParts[0]}[A-Za-z0-9_@#$]*`;
        } else if (escParts.length === 2 && !escParts[0] && escParts[1]) {
            e = `[A-Za-z0-9_@#$]*${escParts[1]}(?![A-Za-z0-9_@#$])`;
        } else {
            e = escParts.join("[^\\r\\n]*?");
        }
    } else {
        e = escRe(parts[0]);
    }
    if (wholeWord) { e = `(?<![A-Za-z0-9_@#$])${e}(?![A-Za-z0-9_@#$])`; }
    return new RegExp(e, matchCase ? "g" : "gi");
}

// msdb stores dates/times as integers (yyyymmdd / hhmmss): 'yyyy-mm-dd hh:mm:ss'.
const sqlDT = (d: string, t: string): string =>
    `ISNULL(CASE WHEN ${d} = 0 THEN '' ELSE STUFF(STUFF(CAST(${d} AS VARCHAR(8)), 7, 0, '-'), 5, 0, '-') + ' ' + ` +
    `STUFF(STUFF(RIGHT('000000' + CAST(${t} AS VARCHAR(6)), 6), 5, 0, ':'), 3, 0, ':') END, '')`;

const JOB_INFO_COLS = ["owner", "category", "description", "created", "modified", "enabled", "status", "last_run", "next_run"];
const jobInfoQuery = (id: string) => `SELECT ISNULL(SUSER_SNAME(j.owner_sid), '') AS owner, ISNULL(c.name, '') AS category, ISNULL(j.description, '') AS description,
    CONVERT(VARCHAR(19), j.date_created, 120) AS created, CONVERT(VARCHAR(19), j.date_modified, 120) AS modified,
    CASE WHEN j.enabled = 1 THEN 'Yes' ELSE 'No' END AS enabled,
    CASE
        WHEN act.start_execution_date IS NOT NULL AND act.stop_execution_date IS NULL THEN 'Running'
        WHEN sv.last_run_date IS NULL OR sv.last_run_date = 0 THEN 'Never run'
        WHEN sv.last_run_outcome = 0 THEN 'Failed'
        WHEN sv.last_run_outcome = 1 THEN 'Succeeded'
        WHEN sv.last_run_outcome = 2 THEN 'Retry'
        WHEN sv.last_run_outcome = 3 THEN 'Canceled'
        ELSE 'Never run'
    END AS status,
    ${sqlDT("sv.last_run_date", "sv.last_run_time")} AS last_run,
    ISNULL(CONVERT(VARCHAR(19), act.next_scheduled_run_date, 120), '') AS next_run
FROM msdb.dbo.sysjobs j
LEFT JOIN msdb.dbo.syscategories c ON c.category_id = j.category_id
OUTER APPLY (
    SELECT TOP 1 x.last_run_outcome, x.last_run_date, x.last_run_time
    FROM msdb.dbo.sysjobservers x WHERE x.job_id = j.job_id
    ORDER BY x.last_run_date DESC, x.last_run_time DESC
) sv
OUTER APPLY (
    SELECT TOP 1 a.start_execution_date, a.stop_execution_date, a.next_scheduled_run_date
    FROM msdb.dbo.sysjobactivity a
    WHERE a.job_id = j.job_id AND a.session_id = (SELECT MAX(s.session_id) FROM msdb.dbo.syssessions s)
) act
WHERE j.job_id = '${id}'`;

const JOB_STEP_COLS = ["step_id", "step_name", "subsystem", "db", "command"];
const jobStepsQuery = (id: string) => `SELECT CAST(s.step_id AS VARCHAR(10)) AS step_id, s.step_id AS sid, s.step_name AS step_name,
    s.subsystem AS subsystem, ISNULL(s.database_name, '') AS db, ISNULL(s.command, '') AS command
FROM msdb.dbo.sysjobsteps s WHERE s.job_id = '${id}'`;

const JOB_SCHED_COLS = ["name", "enabled", "next_run"];
const jobSchedQuery = (id: string) => `SELECT s.name AS name, CASE WHEN s.enabled = 1 THEN 'Yes' ELSE 'No' END AS enabled,
    ${sqlDT("js.next_run_date", "js.next_run_time")} AS next_run
FROM msdb.dbo.sysjobschedules js
INNER JOIN msdb.dbo.sysschedules s ON s.schedule_id = js.schedule_id
WHERE js.job_id = '${id}'`;

// ---------------------------------------------------------------------------
// Panels: one per connection profile
// ---------------------------------------------------------------------------

interface Explorer { panel: vscode.WebviewPanel; replace(next: ExplorerSource): void }
const panels = new Map<string, Explorer>();

// Switches the panel of "fromKey" to another connection (used by "Change Connection").
// If the new profile already has its own panel, that one is shown instead.
export function replaceExplorerSource(fromKey: string, next: ExplorerSource): boolean {
    const m = panels.get(fromKey);
    if (!m) { return false; }
    if (next.key !== fromKey) {
        const other = panels.get(next.key);
        if (other) { other.panel.reveal(); return true; }
    }
    m.replace(next);
    return true;
}

export function showExplorerPanel(initial: ExplorerSource) {
    const existing = panels.get(initial.key);
    if (existing) { existing.panel.reveal(); closeBottomPanel(); return; }
    let source = initial;
    let target: ExplorerConn = initial;
    const panel = vscode.window.createWebviewPanel(
        "sqlScriptToolkit.explorer",
        `Script Explorer - ${source.label}`,
        vscode.ViewColumn.Active,
        { enableScripts: true, retainContextWhenHidden: true }
    );
    closeBottomPanel();
    panel.iconPath = panelIcon("explorer");
    const entry: Explorer = { panel, replace: () => { /* set below */ } };
    panels.set(source.key, entry);
    panel.onDidDispose(() => { panels.delete(source.key); });
    panel.webview.html = getHtml(source.label, randomBytes(16).toString("hex"));

    const post = (m: any) => {
        try { void panel.webview.postMessage(m); } catch { /* panel already closed */ }
    };
    const dbBackupEnabled = () => vscode.workspace.getConfiguration("sqlScriptToolkit").get<boolean>("compareDbBackupEnabled", false);
    const colorSub = vscode.workspace.onDidChangeConfiguration(e => {
        if (e.affectsConfiguration("sqlScriptToolkit.connectionColors") || e.affectsConfiguration("sqlScriptToolkit.defaultConnectionColor")) {
            post({ type: "color", color: source.color?.() ?? "" });
        }
        if (e.affectsConfiguration("sqlScriptToolkit.compareDbBackupEnabled")) {
            post({ type: "config", dbBackupEnabled: dbBackupEnabled() });
        }
    });
    panel.onDidDispose(() => colorSub.dispose());

    const busy = async <T>(text: string, fn: () => Promise<T>): Promise<T> => {
        post({ type: "busy", on: true, text });
        try { return await fn(); } finally { post({ type: "busy", on: false }); }
    };
    const fail = (error: any) => post({ type: "error", message: errorText(error) });

    // Definitions already read (cleared when objects are listed again).
    const cache = new Map<string, string>();
    const getDef = async (c: ExplorerConn, db: string, o: ExplorerObject): Promise<string> => {
        const k = `${c.key}|${db}|${o.type}|${o.name}`;
        const hit = cache.get(k);
        if (hit !== undefined) { return hit; }
        const text = await c.definition(db, o);
        if (cache.size >= 300) { cache.delete(cache.keys().next().value as string); }
        cache.set(k, text);
        return text;
    };

    const sep = () => source.batchSeparator();
    const scriptOf = (text: string, o: ExplorerObject, alter: boolean): string => {
        if (!text) { return `-- ${o.name} was not found`; }
        const t = text + "\n" + sep();
        return alter ? source.toAlter(t) : t;
    };
    const withUse = (db: string, body: string, useDb: boolean) => useDb ? `USE ${qid(db)}\n${sep()}\n${body}` : body;
    const openSql = async (content: string) => {
        const doc = await vscode.workspace.openTextDocument({ content, language: "sql" });
        await vscode.window.showTextDocument(doc, { preview: false });
        return doc;
    };

    // ------------------------------------------------------------------ Browse
    const build = async (m: any) => {
        const db = String(m.db ?? "");
        const its = cleanItems(m.items);
        const useDb = !!m.useDb, alter = !!m.alter, single = !!m.single;
        const action = String(m.action);
        if (!db || !its.length) { return; }
        const read = (list: ExplorerObject[]) => mapLimit(list, 4, async o => {
            try { return scriptOf(await getDef(source, db, o), o, alter); }
            catch (error: any) { return `-- Error getting ${o.name}: ${errorText(error)}`; }
        });

        if (action === "preview") {
            const shown = its.slice(0, PREVIEW_MAX);
            const parts = await read(shown);
            post({ type: "preview", req: m.req, text: withUse(db, parts.join("\n\n"), useDb), shown: shown.length, total: its.length });
            return;
        }
        if (action === "open" && !single && its.length > TABS_CONFIRM) {
            const ok = await vscode.window.showWarningMessage(`Open ${its.length} tabs?`, { modal: true }, "Open");
            if (ok !== "Open") { return; }
        }
        let folder: vscode.Uri | undefined;
        if (action === "save") {
            const pick = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: "Save here" });
            if (!pick) { return; }
            folder = pick[0];
        }
        const parts = await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: `Getting ${its.length} script${its.length === 1 ? "" : "s"}...` },
            () => read(its)
        );
        if (action === "copy") {
            await vscode.env.clipboard.writeText(withUse(db, parts.join("\n\n"), useDb));
            copiedNotice(its.length === 1 ? "SQL copied" : `${its.length} scripts copied`);
        } else if (action === "open") {
            if (single || its.length === 1) { await openSql(withUse(db, parts.join("\n\n"), useDb)); }
            else { for (const p of parts) { await openSql(withUse(db, p, useDb)); } }
        } else if (action === "save" && folder) {
            if (single || its.length === 1) {
                const fileName = (its.length === 1 ? safeFile(its[0].name) : `${safeFile(db)}_${fmtDate(new Date(), "file")}`) + ".sql";
                const file = vscode.Uri.joinPath(folder, fileName);
                await vscode.workspace.fs.writeFile(file, Buffer.from(withUse(db, parts.join("\n\n"), useDb) + "\n", "utf8"));
                vscode.window.showInformationMessage(`1 file (${fileName}) saved in ${folder.fsPath}.`);
            } else {
                for (let i = 0; i < its.length; i++) {
                    const file = vscode.Uri.joinPath(folder, safeFile(its[i].name) + ".sql");
                    await vscode.workspace.fs.writeFile(file, Buffer.from(withUse(db, parts[i], useDb) + "\n", "utf8"));
                }
                vscode.window.showInformationMessage(`${its.length} files saved in ${folder.fsPath}.`);
            }
        }
    };

    // ------------------------------------------------------------------ Compare
    let cancelRun = false;
    let runToken = 0;
    let cancelCmpWait: (() => void) | null = null;
    const cmpSnapshots = new Map<string, { sh: string; th: string }>();
    let cmpSnapCtx = { sdb: "", tdb: "", srcKey: "", tgtKey: "" };

    const cmpLoad = async (m: any) => {
        const sdb = String(m.sdb ?? ""), tdb = String(m.tdb ?? "");
        if (!sdb || !tdb) { return; }
        cache.clear();
        cmpSnapshots.clear();
        const [a, b] = await busy("Loading the objects of both databases...", () =>
            Promise.all([source.objects(sdb), target.objects(tdb)]));
        const cfg = vscode.workspace.getConfiguration("sqlScriptToolkit");
        const hideBk = cfg.get<boolean>("compareHideBackupObjects", false);
        const bkRe = hideBk ? backupSuffixRegex(cfg.get<string>("compareBackupSuffix", "BK[YYYYMMDDHHMM]")) : null;
        const map = new Map<string, { name: string; type: string; s: boolean; t: boolean }>();
        for (const o of a) { map.set(`${o.type}|${o.name.toLowerCase()}`, { name: o.name, type: o.type, s: true, t: false }); }
        for (const o of b) {
            const k = `${o.type}|${o.name.toLowerCase()}`;
            const hit = map.get(k);
            if (hit) { hit.t = true; } else { map.set(k, { name: o.name, type: o.type, s: false, t: true }); }
        }
        let rows = [...map.values()].sort((x, y) => x.name.toLowerCase().localeCompare(y.name.toLowerCase()));
        let hiddenBackups = 0;
        if (bkRe) {
            const kept: typeof rows = [];
            for (const r of rows) {
                if (APPLY_ALTER.has(r.type) && bkRe.test(bareObjectName(r.name))) { hiddenBackups++; }
                else { kept.push(r); }
            }
            rows = kept;
        }
        post({ type: "cmpObjects", sdb, tdb, rows, hiddenBackups });
    };

    const cmpRun = async (m: any) => {
        const sdb = String(m.sdb ?? ""), tdb = String(m.tdb ?? "");
        const list: { name: string; type: string; s: boolean; t: boolean }[] =
            (Array.isArray(m.items) ? m.items : []).filter((o: any) => o && typeof o.name === "string" && typeof o.type === "string")
                .map((o: any) => ({ name: String(o.name), type: String(o.type), s: !!o.s, t: !!o.t }));
        if (!sdb || !tdb || !list.length) { return; }
        const my = ++runToken;
        cancelRun = false;
        const cancelledPromise = new Promise<void>(resolve => { cancelCmpWait = resolve; });
        cache.clear();
        cmpSnapshots.clear();
        cmpSnapCtx = { sdb, tdb, srcKey: source.key, tgtKey: target.key };
        const rows: any[] = [];
        let done = 0, errors = 0, firstError = "";
        const work = mapLimit(list, 4, async (o, i) => {
            if (cancelRun || my !== runToken) { return; }
            try {
                const [a, b] = await Promise.all([
                    o.s ? source.definition(sdb, o) : Promise.resolve(""),
                    o.t ? target.definition(tdb, o) : Promise.resolve(""),
                ]);
                if (cancelRun || my !== runToken) { return; }
                cmpSnapshots.set(`${o.type}|${o.name}`, { sh: o.s ? hashDef(a) : "", th: o.t ? hashDef(b) : "" });
                const status = o.s && !o.t ? "src" : (!o.s && o.t ? "tgt" : (normalize(a) === normalize(b) ? "same" : "diff"));
                rows.push({ i, name: o.name, type: o.type, status, sl: a.length, tl: b.length });
            } catch (error: any) {
                if (cancelRun || my !== runToken) { return; }
                errors++;
                firstError = firstError || errorText(error);
            }
            done++;
            if (!cancelRun && my === runToken) { post({ type: "cmpProgress", done, total: list.length }); }
        });
        await Promise.race([work, cancelledPromise]);
        cancelCmpWait = null;
        if (my !== runToken) { return; }
        rows.sort((x, y) => x.i - y.i);
        post({ type: "cmpDone", rows, cancelled: cancelRun });
        if (errors && !cancelRun) { post({ type: "error", message: `${errors} object(s) could not be compared. First error: ${firstError}` }); }
    };

    const cmpOpen = async (m: any, diff: boolean) => {
        const sdb = String(m.sdb ?? ""), tdb = String(m.tdb ?? "");
        const o: ExplorerObject = { name: String(m.name ?? ""), type: String(m.otype ?? "") };
        const status = String(m.status ?? "");
        const useDb = source.defaults().includeDatabase;
        if (!o.name || !o.type) { return; }
        if (diff) {
            const [a, b] = await Promise.all([source.definition(sdb, o), target.definition(tdb, o)]);
            source.openDiff(`Comparison: ${o.name}`, `${o.name}-DB1.sql`, withUse(sdb, scriptOf(a, o, false), useDb), `${o.name}-DB2.sql`, withUse(tdb, scriptOf(b, o, false), useDb));
            return;
        }
        const fromTarget = status === "tgt";
        const text = await (fromTarget ? target : source).definition(fromTarget ? tdb : sdb, o);
        await openSql(withUse(fromTarget ? tdb : sdb, scriptOf(text, o, false), useDb));
    };

    interface Step { o: ExplorerObject; kind: "create" | "alter" | "drop"; status: string; sql: string; srcRaw?: string; wantBackup?: boolean; prevSql?: string; bkSql?: string; bkName?: string }
    const stepWord = { create: "CREATE", alter: "ALTER", drop: "DROP" };
    let applyBusy = false;
    let cancelApply = false;
    let applyToken = 0;
    let applyAbort: AbortController | null = null;

    const prepareApply = async (m: any, checkSameDb: boolean, wantLocal: boolean, checkConcurrency: boolean, isCancelled?: () => boolean, onProg?: (done: number, total: number, cur: string) => void) => {
        const sdb = String(m.sdb ?? ""), tdb = String(m.tdb ?? "");
        const its: { name: string; type: string; status: string; backup: boolean }[] = (Array.isArray(m.items) ? m.items : [])
            .filter((o: any) => o && typeof o.name === "string" && typeof o.type === "string")
            .map((o: any) => ({ name: String(o.name), type: String(o.type), status: String(o.status), backup: !!o.backup }));
        if (!sdb || !tdb || !its.length) { return null; }
        if (checkSameDb) {
            const sameServer = target.endpointKey && source.endpointKey
                ? target.endpointKey === source.endpointKey
                : target.key === source.key;
            if (sameServer && sdb.toLowerCase() === tdb.toLowerCase()) {
                vscode.window.showWarningMessage("The source and the target are the same database.");
                return null;
            }
        }
        const sameSnapCtx = checkConcurrency
            && cmpSnapCtx.sdb === sdb && cmpSnapCtx.tdb === tdb
            && cmpSnapCtx.srcKey === source.key && cmpSnapCtx.tgtKey === target.key;
        const failed: { name: string; type: string; ok: boolean; error: string }[] = [];
        const conflicts: { name: string; type: string; reason: string }[] = [];
        const steps: Step[] = [];
        const readAll = async () => {
            let idx = 0;
            for (const it of its) {
                if (isCancelled?.()) { return; }
                idx++;
                onProg?.(idx - 1, its.length, it.name);
                const o = { name: it.name, type: it.type };
                const needPrev = wantLocal || it.backup;
                const snap = sameSnapCtx ? cmpSnapshots.get(`${it.type}|${it.name}`) : undefined;
                const checkThis = !!(checkConcurrency && snap);
                try {
                    const needSrc = it.status === "src" || it.status === "diff" || checkThis;
                    const needTgt = checkThis || (it.status === "diff" && APPLY_ALTER.has(it.type) && needPrev) || (it.status === "tgt" && APPLY_DROP.has(it.type) && needPrev);
                    const [def, curTgt] = await Promise.all([
                        needSrc ? source.definition(sdb, o) : Promise.resolve(""),
                        needTgt ? target.definition(tdb, o) : Promise.resolve(""),
                    ]);
                    if (isCancelled?.()) { return; }
                    if (checkThis && snap) {
                        const reasons: string[] = [];
                        const curSh = hashDef(def), curTh = hashDef(curTgt);
                        if (it.status === "src") {
                            if (!def) { reasons.push("removed from Source"); }
                            else if (curSh !== snap.sh) { reasons.push("modified in Source"); }
                            if (curTgt) { reasons.push("already created in Target"); }
                        } else if (it.status === "diff") {
                            if (!def) { reasons.push("removed from Source"); }
                            else if (curSh !== snap.sh) { reasons.push("modified in Source"); }
                            if (!curTgt) { reasons.push("removed from Target"); }
                            else if (curTh !== snap.th) { reasons.push("modified in Target"); }
                        } else if (it.status === "tgt") {
                            if (def) { reasons.push("created in Source"); }
                            if (!curTgt) { reasons.push("already dropped from Target"); }
                            else if (curTh !== snap.th) { reasons.push("modified in Target"); }
                        }
                        if (reasons.length) {
                            conflicts.push({ name: it.name, type: it.type, reason: reasons.join(" & ") });
                            continue;
                        }
                    }
                    if (it.status === "src") {
                        if (!def) { throw new Error("it no longer exists in the source"); }
                        steps.push({ o, kind: "create", status: it.status, sql: def, srcRaw: def, wantBackup: false });
                    } else if (it.status === "diff" && APPLY_ALTER.has(it.type)) {
                        if (!def) { throw new Error("it no longer exists in the source"); }
                        const prevSql = needPrev ? curTgt : undefined;
                        if (it.type === "SYNONYM") {
                            steps.push({ o, kind: "alter", status: it.status, sql: `${dropSql(o)}\n${sep()}\n${def}`, srcRaw: def, wantBackup: it.backup, prevSql });
                        } else {
                            const alt = source.toAlter(def);
                            if (alt === def) { throw new Error("the CREATE of its header could not be converted into ALTER"); }
                            steps.push({ o, kind: "alter", status: it.status, sql: alt, srcRaw: def, wantBackup: it.backup, prevSql });
                        }
                    } else if (it.status === "tgt" && APPLY_DROP.has(it.type)) {
                        const prevSql = needPrev ? curTgt : undefined;
                        steps.push({ o, kind: "drop", status: it.status, sql: dropSql(o), wantBackup: it.backup, prevSql });
                    }
                } catch (error: any) {
                    failed.push({ name: it.name, type: it.type, ok: false, error: errorText(error) });
                }
            }
        };
        if (onProg) { await readAll(); } else { await busy("Reading the scripts to apply...", readAll); }
        if (isCancelled?.()) { return null; }
        if (conflicts.length) { return { sdb, tdb, steps: [] as Step[], failed, conflicts }; }
        const rank = (s: Step) => ({ create: 0, alter: 1, drop: 2 }[s.kind]);
        const order = (s: Step) => s.kind === "drop" ? -CREATE_ORDER.indexOf(s.o.type) : CREATE_ORDER.indexOf(s.o.type);
        steps.sort((x, y) => rank(x) - rank(y) || order(x) - order(y) || x.o.name.localeCompare(y.o.name));
        if (!steps.length) {
            vscode.window.showWarningMessage(failed.length ? `Nothing to apply: ${failed[0].name}: ${failed[0].error}` : "Nothing to apply.");
            return null;
        }
        return { sdb, tdb, steps, failed, conflicts };
    };
    const buildApplyScript = (tdb: string, steps: Step[]) => {
        const parts: string[] = [];
        for (const s of steps) {
            if (s.bkSql) { parts.push(`${s.bkSql}\n${sep()}`); }
            parts.push(`${s.sql}\n${sep()}`);
        }
        return withUse(tdb, parts.join("\n\n"), true);
    };
    const runDeploy = async (m: any, scriptOnly: boolean) => {
        if (applyBusy) { return; }
        applyBusy = true;
        cancelApply = false;
        const my = ++applyToken;
        applyAbort = new AbortController();
        const isCancelled = () => cancelApply || my !== applyToken;
        const mode = scriptOnly ? "script" : "apply";
        let finished = false;
        const finishState = () => { if (!finished) { finished = true; post({ type: "applyState", phase: "done" }); } };

        try {
            const cfg = vscode.workspace.getConfiguration("sqlScriptToolkit");
            const allowDbBackup = cfg.get<boolean>("compareDbBackupEnabled", false);
            const wantLocal = !scriptOnly && cfg.get<boolean>("compareLocalHistoryEnabled", true);
            const resolutions: Record<string, { action: string; name?: string }> | undefined = m.resolutions;
            const totalReq = Array.isArray(m.items) ? m.items.length : 0;
            post({ type: "applyState", phase: "prep", mode, text: scriptOnly ? "Reading scripts..." : "Checking and reading scripts...", done: 0, total: totalReq, current: "" });
            const prep = await prepareApply(m, !scriptOnly, wantLocal, !scriptOnly, isCancelled, (done, total, current) => {
                post({ type: "applyState", phase: "prep", mode, text: `Reading scripts (${done + 1} of ${total})...`, done, total, current });
            });
            if (!prep || isCancelled()) { finishState(); return; }
            if (prep.conflicts.length) {
                finishState();
                const previewList = prep.conflicts.slice(0, 12).map(c => `- ${c.name}: ${c.reason}`).join("\n")
                    + (prep.conflicts.length > 12 ? `\n... and ${prep.conflicts.length - 12} more` : "");
                const pick = await vscode.window.showWarningMessage(
                    "Cannot apply changes to the target because changes occurred after the comparison.",
                    { modal: true, detail: `Modified since comparison:\n\n${previewList}\n\nRe-compare to load the latest definitions before applying.` },
                    "Compare Again"
                );
                if (pick === "Compare Again") { post({ type: "cmpRecompare" }); }
                return;
            }
            const { sdb, tdb, steps: prepSteps, failed } = prep;
            const steps: Step[] = [];
            const stopOnError = cfg.get<boolean>("compareStopOnError", true);

            const bkSteps = allowDbBackup
                ? prepSteps.filter(s => s.wantBackup && (s.status === "diff" || s.status === "tgt") && BACKUP_TYPES.has(s.o.type) && s.prevSql)
                : [];
            if (bkSteps.length) {
                const suffix = String(m.suffix ?? "") || formatBackupSuffix(cfg.get<string>("compareBackupSuffix", "BK[YYYYMMDDHHMM]"), new Date());
                if (!resolutions) {
                    post({ type: "applyState", phase: "prep", mode, text: "Checking backup names in Target...", done: prepSteps.length, total: prepSteps.length, current: "" });
                    const existing = await target.objects(tdb);
                    if (isCancelled()) { finishState(); return; }
                    const taken = new Set(existing.map(o => `${o.type}|${o.name.toLowerCase()}`));
                    const conflicts: { key: string; name: string; type: string; bkName: string; newName: string }[] = [];
                    for (const s of bkSteps) {
                        const bkName = `${s.o.name}_${suffix}`;
                        if (taken.has(`${s.o.type}|${bkName.toLowerCase()}`)) {
                            let n = 1;
                            while (taken.has(`${s.o.type}|${bkName.toLowerCase()}_${n}`)) { n++; }
                            conflicts.push({ key: `${s.o.type}|${s.o.name}`, name: s.o.name, type: s.o.type, bkName, newName: `${bkName}_${n}` });
                        }
                    }
                    if (conflicts.length) {
                        finished = true;
                        post({ type: "cmpBkConflicts", conflicts, suffix, mode });
                        return;
                    }
                }
                for (const s of bkSteps) {
                    const k = `${s.o.type}|${s.o.name}`;
                    const res = resolutions?.[k];
                    const action = res?.action ?? "create";
                    if (action === "skip") { continue; }
                    const bkName = action === "new" && res?.name ? res.name : `${s.o.name}_${suffix}`;
                    if (bareObjectName(bkName).length > 128) {
                        s.bkName = "__ERR__";
                        failed.push({ name: s.o.name, type: s.o.type, ok: false, error: `Backup name "${bareObjectName(bkName)}" exceeds SQL Server's 128-character limit.` });
                        continue;
                    }
                    let sqlBk = renameCreateHeader(s.prevSql!, bkName);
                    if (sqlBk === s.prevSql!) {
                        s.bkName = "__ERR__";
                        failed.push({ name: s.o.name, type: s.o.type, ok: false, error: "Could not parse the CREATE header to generate a backup copy." });
                        continue;
                    }
                    if (action === "replace") {
                        if (s.o.type === "SYNONYM") { sqlBk = `${dropSql({ name: bkName, type: s.o.type })}\n${sep()}\n${sqlBk}`; }
                        else { sqlBk = source.toAlter(sqlBk); }
                    }
                    s.bkName = bkName;
                    s.bkSql = sqlBk;
                }
            }
            for (const s of prepSteps) {
                if (s.bkName !== "__ERR__") { steps.push(s); }
            }
            if (!steps.length) {
                if (scriptOnly) {
                    finishState();
                } else {
                    finished = true;
                    post({ type: "applyResult", results: failed, cancelled: false });
                }
                if (failed.length) {
                    vscode.window.showErrorMessage(`${scriptOnly ? "Script could not be built" : `0 applied, ${failed.length} failed`}. First error (${failed[0].name}): ${failed[0].error}`);
                }
                return;
            }
            if (isCancelled()) { finishState(); return; }

            if (scriptOnly) {
                finishState();
                await openSql(buildApplyScript(tdb, steps));
                if (failed.length) {
                    vscode.window.showWarningMessage(`${failed.length} object(s) could not be included (${failed[0].name}: ${failed[0].error}).`);
                }
                return;
            }

            const nC = steps.filter(s => s.kind === "create").length, nA = steps.filter(s => s.kind === "alter").length, nD = steps.filter(s => s.kind === "drop").length;
            const nBk = steps.filter(s => !!s.bkSql).length;
            const detail = [
                `Target: ${target.label} / ${tdb}`,
                `Creates: ${nC}   Alters: ${nA}   Drops: ${nD}` + (nBk ? `   DB Backups: ${nBk}` : ""),
                "",
                ...steps.slice(0, 15).map(s => `${stepWord[s.kind]}  ${s.o.name}` + (s.bkName ? `  (backup: ${s.bkName})` : "")),
                steps.length > 15 ? `... and ${steps.length - 15} more` : "",
                nD ? "\nDropped objects cannot be recovered from here." : "",
                "\nNote: There is no global transaction or object-level dependency ordering; apply in the order that suits you if objects depend on others.",
            ].filter((l, i, a) => l !== "" || (a[i - 1] !== "" && i > 0)).join("\n");
            post({ type: "applyState", phase: "prep", mode, text: "Waiting for confirmation...", done: steps.length, total: steps.length, current: "" });
            const choice = await vscode.window.showWarningMessage(
                `Apply ${steps.length} change${steps.length === 1 ? "" : "s"} to the target?`,
                { modal: true, detail },
                "Apply", "Open script first"
            );
            if (!choice || isCancelled()) { finishState(); return; }
            if (choice === "Open script first") {
                finishState();
                await openSql(buildApplyScript(tdb, steps));
                return;
            }
            const results = [...failed];
            const now = new Date();
            const dayDir = fmtDate(now, "day"), stampStr = fmtDate(now, "compact");
            const pairDir = buildPairDir(source.label, sdb, target.label, tdb);
            const rootDir = localChangelogRoot(source.localHistoryBase?.());
            let localErr = "";
            let wrotePairMeta = false;
            let stoppedOnError = false;

            const runLoop = async (runBatch: (q: string) => Promise<void>) => {
                let n = 0;
                for (const s of steps) {
                    if (isCancelled()) { break; }
                    n++;
                    post({ type: "applyState", phase: "exec", text: `Applying ${n} of ${steps.length}...`, done: n - 1, total: steps.length, current: s.o.name });
                    let snapPath = "", snapMetaPath = "", targetTouched = false;
                    if (wantLocal) {
                        try {
                            const pRoot = path.join(rootDir, dayDir, pairDir);
                            const dir = path.join(pRoot, STATUS_FOLDER[s.status] || s.status, TYPE_FOLDER[s.o.type] || "others");
                            await fs.mkdir(dir, { recursive: true });
                            if (!wrotePairMeta) {
                                await fs.writeFile(path.join(pRoot, "pair.json"), JSON.stringify({
                                    sourceLabel: source.label, sourceDb: sdb, targetLabel: target.label, targetDb: tdb, targetKey: target.key,
                                }, null, 2), "utf8");
                                wrotePairMeta = true;
                            }
                            const content = s.prevSql || s.sql;
                            const fileBase = buildHistFileBase(s.o.name, stampStr);
                            snapPath = path.join(dir, `${fileBase}.sql`);
                            snapMetaPath = snapPath + ".meta.json";
                            await fs.writeFile(snapPath, content + "\n", "utf8");
                            await fs.writeFile(snapMetaPath, JSON.stringify({ objName: s.o.name, objType: s.o.type, status: s.status }, null, 2), "utf8");
                        } catch (err: any) {
                            localErr = localErr || errorText(err);
                            snapPath = ""; snapMetaPath = "";
                        }
                    }
                    try {
                        if (s.bkSql) {
                            for (const batch of splitBatches(s.bkSql, sep())) {
                                if (isCancelled()) { throw new Error("Cancelled"); }
                                await runBatch(batch);
                                targetTouched = true;
                            }
                        }
                        for (const batch of splitBatches(s.sql, sep())) {
                            if (isCancelled()) { throw new Error("Cancelled"); }
                            await runBatch(batch);
                            targetTouched = true;
                        }
                        results.push({ name: s.o.name, type: s.o.type, ok: true, error: "" });
                        if (s.kind === "drop") { cmpSnapshots.set(`${s.o.type}|${s.o.name}`, { sh: "", th: "" }); }
                        else if (s.srcRaw) { const h = hashDef(s.srcRaw); cmpSnapshots.set(`${s.o.type}|${s.o.name}`, { sh: h, th: h }); }
                        post({ type: "applyState", phase: "exec", text: `Applied ${n} of ${steps.length}...`, done: n, total: steps.length, current: s.o.name });
                    } catch (error: any) {
                        if (!targetTouched && snapPath) {
                            await fs.unlink(snapPath).catch(() => { /* ignore */ });
                            if (snapMetaPath) { await fs.unlink(snapMetaPath).catch(() => { /* ignore */ }); }
                        }
                        if (isCancelled() || String(error?.message ?? "") === "Cancelled") { break; }
                        results.push({ name: s.o.name, type: s.o.type, ok: false, error: errorText(error) });
                        if (stopOnError) { stoppedOnError = true; break; }
                    }
                }
            };
            if (target.execSession) {
                await target.execSession(tdb, runLoop, applyAbort.signal);
            } else {
                await runLoop(batch => target.exec(tdb, batch));
            }

            finished = true;
            post({ type: "applyResult", results, cancelled: isCancelled() });
            if (localErr) { vscode.window.showWarningMessage(`Local changelog could not be written: ${localErr}`); }
            const okCount = results.filter(r => r.ok).length;
            const bad = results.filter(r => !r.ok);
            const skipped = Math.max(0, steps.length + failed.length - results.length);
            if (isCancelled()) {
                vscode.window.showWarningMessage(`Execution cancelled. ${okCount} change${okCount === 1 ? "" : "s"} applied before cancelling.`);
            } else if (stoppedOnError && bad.length) {
                const skipMsg = skipped ? `, ${skipped} skipped` : "";
                vscode.window.showErrorMessage(`${okCount} applied, stopped on error (${bad[0].name}${skipMsg}): ${bad[0].error}`);
            } else if (bad.length) {
                vscode.window.showErrorMessage(`${okCount} applied, ${bad.length} failed. First error (${bad[0].name}): ${bad[0].error}`);
            } else {
                vscode.window.showInformationMessage(`${results.length} change${results.length === 1 ? "" : "s"} applied to ${target.label} / ${tdb}.`);
            }
        } finally {
            finishState();
            if (my === applyToken) {
                applyBusy = false;
                applyAbort = null;
            }
        }
    };

    // ------------------------------------------------------------------ Compare History
    interface HistFile { name: string; objName: string; objType: string; path: string; time: string; stamp: string; revertedAt?: string; revertedTarget?: string }
    const listDirs = async (dir: string) => {
        try {
            const entries = await fs.readdir(dir, { withFileTypes: true });
            return entries.filter(e => e.isDirectory()).map(e => e.name);
        } catch { return []; }
    };
    const parseHistFile = (fname: string, typeDir: string): { objName: string; objType: string; time: string; stamp: string } => {
        const base = fname.replace(/\.sql$/i, "");
        const m = /^(.+)_(\d{8})(\d{2})(\d{2})(\d{2})$/.exec(base);
        const objName = m ? m[1] : base;
        const time = m ? `${m[3]}:${m[4]}:${m[5]}` : "";
        const stamp = m ? `${m[2]}${m[3]}${m[4]}${m[5]}` : "";
        return { objName, objType: FOLDER_TYPE[typeDir] || "PROCEDURE", time, stamp };
    };
    const splitHostDb = (part: string): [string, string] => {
        const idx = part.indexOf("_");
        return idx > 0 ? [part.slice(0, idx), part.slice(idx + 1)] : [part, ""];
    };
    const parsePairFolder = (folder: string) => {
        const idx = folder.indexOf("_to_");
        if (idx < 0) { return { sourceLabel: folder, sourceDb: "", targetLabel: "", targetDb: "", targetKey: "" }; }
        const [sourceLabel, sourceDb] = splitHostDb(folder.slice(0, idx));
        const [targetLabel, targetDb] = splitHostDb(folder.slice(idx + 4));
        return { sourceLabel, sourceDb, targetLabel, targetDb, targetKey: "" };
    };
    const insideHistoryRoot = async (filePath: string): Promise<string | null> => {
        if (!filePath || !/\.sql$/i.test(filePath)) { return null; }
        const root = path.resolve(localChangelogRoot(source.localHistoryBase?.()));
        const targetPath = path.resolve(filePath);
        const rel = path.relative(root, targetPath);
        if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) { return null; }
        try {
            const [realRoot, realTarget] = await Promise.all([fs.realpath(root), fs.realpath(targetPath)]);
            const realRel = path.relative(realRoot, realTarget);
            if (!realRel || realRel.startsWith("..") || path.isAbsolute(realRel)) { return null; }
        } catch { /* fallback to resolved path check if file or root cannot be realpath'd */ }
        return targetPath;
    };

    const historyLoad = async () => {
        const cfg = vscode.workspace.getConfiguration("sqlScriptToolkit");
        const retentionDays = Math.max(0, Math.trunc(cfg.get<number>("compareLocalHistoryRetentionDays", 60)));
        const daysFilter = source.historyDays ? source.historyDays() : 7;
        const root = localChangelogRoot(source.localHistoryBase?.());
        let dayNames = (await listDirs(root)).sort((a, b) => b.localeCompare(a));

        if (retentionDays > 0 && dayNames.length) {
            const pruneCutoff = fmtDate(new Date(Date.now() - retentionDays * 86400_000), "day");
            const stale = dayNames.filter(d => /^\d{8}$/.test(d) && d < pruneCutoff);
            if (stale.length) {
                await mapLimit(stale, 4, d => fs.rm(path.join(root, d), { recursive: true, force: true }).catch(() => { /* ignore */ }));
                dayNames = dayNames.filter(d => !stale.includes(d));
            }
        }
        if (daysFilter > 0 && dayNames.length) {
            const filterCutoff = fmtDate(new Date(Date.now() - (daysFilter - 1) * 86400_000), "day");
            dayNames = dayNames.filter(d => !/^\d{8}$/.test(d) || d >= filterCutoff);
        }

        const days = (await mapLimit(dayNames, 4, async day => {
            const dayPath = path.join(root, day);
            const pairNames = (await listDirs(dayPath)).sort((a, b) => a.localeCompare(b));
            const pairs = (await mapLimit(pairNames, 4, async pair => {
                const pairPath = path.join(dayPath, pair);
                let pairInfo = parsePairFolder(pair);
                try {
                    const pm = JSON.parse(await fs.readFile(path.join(pairPath, "pair.json"), "utf8"));
                    pairInfo = {
                        sourceLabel: String(pm.sourceLabel ?? pairInfo.sourceLabel),
                        sourceDb: String(pm.sourceDb ?? pairInfo.sourceDb),
                        targetLabel: String(pm.targetLabel ?? pairInfo.targetLabel),
                        targetDb: String(pm.targetDb ?? pairInfo.targetDb),
                        targetKey: String(pm.targetKey ?? ""),
                    };
                } catch { /* fallback to legacy folder name parser */ }
                const catNames = (await listDirs(pairPath)).sort();
                const cats = (await mapLimit(catNames, 4, async cat => {
                    const catPath = path.join(pairPath, cat);
                    const typeNames = (await listDirs(catPath)).sort();
                    const types = (await mapLimit(typeNames, 4, async tp => {
                        const tpPath = path.join(catPath, tp);
                        let entries: any[] = [];
                        try { entries = await fs.readdir(tpPath, { withFileTypes: true }); } catch { entries = []; }
                        const sqlEntries = entries.filter(e => e.isFile() && /\.sql$/i.test(e.name));
                        const files = await mapLimit(sqlEntries, 8, async e => {
                            const fp = path.join(tpPath, e.name);
                            const parsed = parseHistFile(e.name, tp);
                            let objName = parsed.objName, objType = parsed.objType;
                            let revertedAt = "", revertedTarget = "";
                            try {
                                const meta = JSON.parse(await fs.readFile(fp + ".meta.json", "utf8"));
                                if (typeof meta.objName === "string" && meta.objName) { objName = meta.objName; }
                                if (typeof meta.objType === "string" && meta.objType) { objType = meta.objType; }
                                revertedAt = String(meta.revertedAt ?? "");
                                revertedTarget = String(meta.revertedTarget ?? "");
                            } catch { /* no meta */ }
                            return { name: e.name, objName, objType, time: parsed.time, stamp: parsed.stamp, path: fp, revertedAt, revertedTarget } as HistFile;
                        });
                        files.sort((a, b) => b.stamp.localeCompare(a.stamp) || a.objName.localeCompare(b.objName));
                        return files.length ? { name: tp, otype: FOLDER_TYPE[tp] || "PROCEDURE", files } : null;
                    })).filter(Boolean);
                    return types.length ? { name: cat, types } : null;
                })).filter(Boolean);
                return cats.length ? { name: pair, ...pairInfo, cats } : null;
            })).filter(Boolean);
            return pairs.length ? { day, pairs } : null;
        })).filter(Boolean);
        post({ type: "historyData", root, days, daysFilter, retentionDays });
    };
    const resolveHistoryTarget = async (m: any): Promise<{ conn: ExplorerConn; db: string } | null> => {
        const targetLabel = String(m.targetLabel ?? "").trim();
        const targetKey = String(m.targetKey ?? "").trim();
        const targetDb = String(m.targetDb ?? "").trim();
        let conn: ExplorerConn | undefined;
        if (targetKey && target.key === targetKey) { conn = target; }
        else if (targetKey && source.key === targetKey) { conn = source; }
        else if (targetLabel && target.label.toLowerCase() === targetLabel.toLowerCase()) { conn = target; }
        else if (targetLabel && source.label.toLowerCase() === targetLabel.toLowerCase()) { conn = source; }
        else if ((targetLabel || targetKey) && source.connectByTarget) {
            conn = await source.connectByTarget(targetLabel, targetKey);
        }
        if (!conn) {
            vscode.window.showWarningMessage(`Could not find a saved connection profile for "${targetLabel || "Target"}". Pick the target connection manually.`);
            conn = await source.pickTarget();
            if (!conn) { return null; }
        }
        let db = targetDb;
        if (!db) {
            const dbs = await conn.databases();
            db = await vscode.window.showQuickPick(dbs, { placeHolder: `Select target database on ${conn.label}` }) || "";
            if (!db) { return null; }
        }
        return { conn, db };
    };
    const historyOpen = async (m: any) => {
        const fp = await insideHistoryRoot(String(m.path ?? ""));
        if (!fp) { throw new Error("Invalid history file path."); }
        const content = await fs.readFile(fp, "utf8");
        await openSql(content);
    };
    const historyDiff = async (m: any) => {
        const fp = await insideHistoryRoot(String(m.path ?? ""));
        const objName = String(m.objName ?? ""), objType = String(m.objType ?? "");
        if (!fp || !objName) { throw new Error("Invalid history file path."); }
        const resolved = await resolveHistoryTarget(m);
        if (!resolved) { return; }
        const { conn, db } = resolved;
        const saved = await fs.readFile(fp, "utf8");
        const cur = await conn.definition(db, { name: objName, type: objType });
        source.openDiff(`History: ${objName}`, `${objName} (Saved).sql`, saved, `${objName} (${conn.label} - ${db}).sql`, cur || `-- ${objName} does not exist in ${db}`);
    };
    const historyRevert = async (m: any) => {
        const fp = await insideHistoryRoot(String(m.path ?? ""));
        const objName = String(m.objName ?? ""), objType = String(m.objType ?? ""), cat = String(m.cat ?? "");
        if (!fp || !objName) { throw new Error("Invalid history file path."); }
        if (cat === "only_in_source" && !dropSql({ name: objName, type: objType })) {
            throw new Error(`${objType} objects created in Target cannot be dropped automatically; drop ${objName} manually.`);
        }
        const resolved = await resolveHistoryTarget(m);
        if (!resolved) { return; }
        const { conn, db } = resolved;
        const extraWarn = objType === "SEQUENCE"
            ? "\n\nNote: Reverting a SEQUENCE recreates/resets it from the saved script and does not preserve its current counter value."
            : (objType === "TYPE" ? "\n\nNote: Dropping or recreating a user-defined TYPE fails if tables, views, or routines still reference it." : "");
        const choice = await vscode.window.showWarningMessage(
            `Revert ${objName} on ${conn.label} / ${db}?`,
            { modal: true, detail: `This executes the saved SQL directly against the target database (no database backup copy will be created).${extraWarn}` },
            "Revert"
        );
        if (choice !== "Revert") { return; }
        const saved = await fs.readFile(fp, "utf8");
        const cfg = vscode.workspace.getConfiguration("sqlScriptToolkit");
        const wantLocal = cfg.get<boolean>("compareLocalHistoryEnabled", true);
        let localErr = "";
        await busy(`Reverting ${objName} on ${conn.label} / ${db}...`, async () => {
            const cur = await conn.definition(db, { name: objName, type: objType });
            let sqlToRun = saved;
            if (cat === "only_in_source") {
                const drop = dropSql({ name: objName, type: objType });
                if (!drop) { throw new Error(`${objType} objects cannot be reverted automatically; drop ${objName} manually.`); }
                sqlToRun = drop;
            } else if (APPLY_ALTER.has(objType) && cur) {
                if (objType === "SYNONYM") { sqlToRun = `${dropSql({ name: objName, type: objType })}\n${sep()}\n${saved}`; }
                else { sqlToRun = source.toAlter(saved); }
            }
            const now = new Date();
            let preSnapPath = "", preSnapMetaPath = "", targetTouched = false;
            if (wantLocal && cur) {
                try {
                    const sLabel = String(m.sourceLabel || conn.label), sDb = String(m.sourceDb || db);
                    const pairDir = String(m.pair ?? "") || buildPairDir(sLabel, sDb, conn.label, db);
                    const pRoot = path.join(localChangelogRoot(source.localHistoryBase?.()), fmtDate(now, "day"), pairDir);
                    const preRevertCat = cat === "only_in_source" ? "only_in_target" : (cat || "different");
                    const dir = path.join(pRoot, preRevertCat, TYPE_FOLDER[objType] || "others");
                    await fs.mkdir(dir, { recursive: true });
                    await fs.writeFile(path.join(pRoot, "pair.json"), JSON.stringify({
                        sourceLabel: sLabel,
                        sourceDb: sDb,
                        targetLabel: conn.label,
                        targetDb: db,
                        targetKey: conn.key,
                    }, null, 2), "utf8");
                    const fileBase = buildHistFileBase(objName, fmtDate(now, "compact"));
                    preSnapPath = path.join(dir, `${fileBase}.sql`);
                    preSnapMetaPath = preSnapPath + ".meta.json";
                    await fs.writeFile(preSnapPath, cur + "\n", "utf8");
                    await fs.writeFile(preSnapMetaPath, JSON.stringify({ objName, objType, status: preRevertCat === "only_in_target" ? "tgt" : (cat || "different") }, null, 2), "utf8");
                } catch (err: any) {
                    localErr = errorText(err);
                    preSnapPath = ""; preSnapMetaPath = "";
                }
            }
            try {
                for (const batch of splitBatches(sqlToRun, sep())) {
                    await conn.exec(db, batch);
                    targetTouched = true;
                }
            } catch (err) {
                if (!targetTouched && preSnapPath) {
                    await fs.unlink(preSnapPath).catch(() => { /* ignore */ });
                    if (preSnapMetaPath) { await fs.unlink(preSnapMetaPath).catch(() => { /* ignore */ }); }
                }
                throw err;
            }
            const revertedAt = fmtDate(now, "readable");
            let existingMeta: Record<string, any> = {};
            try { existingMeta = JSON.parse(await fs.readFile(fp + ".meta.json", "utf8")); } catch { /* ignore */ }
            await fs.writeFile(fp + ".meta.json", JSON.stringify({
                ...existingMeta, objName, objType, revertedAt, revertedTarget: `${conn.label} / ${db}`,
            }, null, 2), "utf8");
        });
        if (localErr) { vscode.window.showWarningMessage(`Pre-revert local backup could not be written: ${localErr}`); }
        vscode.window.showInformationMessage(`Reverted ${objName} on ${conn.label} / ${db}.`);
        await historyLoad();
    };

    // ------------------------------------------------------------------ Search Code
    let cancelSearch = false;
    let searchToken = 0;
    let searchAbort: AbortController | null = null;

    const search = async (m: any, my: number, signal?: AbortSignal) => {
        const isCancelled = () => cancelSearch || my !== searchToken || !!signal?.aborted;
        const q = String(m.q ?? "");
        const want = m.t ?? {};
        const needDb = !!(want.proc || want.view || want.func || want.trig);
        const db = needDb ? String(m.db ?? "") : "";
        const mc = !!m.mc, ww = !!m.ww;
        if (!q.trim()) { post({ type: "searchError", message: "Type the text to search." }); return; }
        if (!parseSearchTokens(q).hasLiteral) { post({ type: "searchError", message: "Include at least one character besides % wildcards (use \\% for a literal %)." }); return; }
        if (!needDb && !want.jobs) { post({ type: "searchError", message: "Select at least one object type to search." }); return; }
        if (needDb && !db) { post({ type: "searchError", message: "Select a database to search procedures, functions, views or triggers." }); return; }
        const re = searchRegex(q, mc, ww);
        const pat = likePattern(q);
        const coll = mc ? " COLLATE Latin1_General_CS_AS" : " COLLATE Latin1_General_CI_AS";
        const objects: any[] = [];
        const counts: Record<string, number> = { proc: 0, func: 0, view: 0, trig: 0, jobs: 0 };
        let searched = 0, jobsSearched = 0, capped = 0, warn = "";

        const conds: string[] = [];
        if (want.proc) { conds.push("o.type = 'P'"); }
        if (want.view) { conds.push("o.type = 'V'"); }
        if (want.func) { conds.push("o.type IN ('FN', 'IF', 'TF')"); }
        if (want.trig) { conds.push("o.type = 'TR'", "(o.object_id IS NULL AND tr.object_id IS NOT NULL)"); }
        if (conds.length) {
            const from = `FROM sys.sql_modules m
LEFT JOIN sys.objects o ON o.object_id = m.object_id
LEFT JOIN sys.triggers tr ON tr.object_id = m.object_id
WHERE (${conds.join(" OR ")})`;
            const nameExpr = "CASE WHEN o.object_id IS NULL THEN tr.name ELSE SCHEMA_NAME(o.schema_id) + '.' + o.name END";
            const typeExpr = "CASE WHEN o.type = 'P' THEN 'PROCEDURE' WHEN o.type = 'V' THEN 'VIEW' WHEN o.type IN ('FN', 'IF', 'TF') THEN 'FUNCTION' ELSE 'TRIGGER' END";
            const [cands, total] = await Promise.all([
                source.queryRows(db, `SELECT TOP ${SEARCH_MAX + 1} ${nameExpr} AS name, ${typeExpr} AS type ${from} AND m.definition${coll} LIKE ${pat} ESCAPE '\\'`, ["name", "type"], "t.name", signal),
                source.queryRows(db, `SELECT CAST(COUNT(*) AS VARCHAR(12)) AS n ${from}`, ["n"], undefined, signal),
            ]);
            if (isCancelled()) { return; }
            searched = parseInt(total[0]?.n ?? "0", 10) || 0;
            if (cands.length > SEARCH_MAX) { capped = SEARCH_MAX; }
            const list = cands.slice(0, SEARCH_MAX);
            const found = await mapLimit(list, 4, async c => {
                if (isCancelled()) { return null; }
                const o = { name: c.name, type: c.type };
                let text = "";
                try { text = await getDef(source, db, o); } catch { return null; }
                if (isCancelled()) { return null; }
                const matches: { line: number; text: string }[] = [];
                let totalMatches = 0;
                text.split(/\r?\n/).forEach((line, i) => {
                    re.lastIndex = 0;
                    if (re.test(line)) {
                        totalMatches++;
                        if (matches.length < 200) { matches.push({ line: i + 1, text: line.trim().slice(0, 220) }); }
                    }
                });
                return totalMatches ? { name: o.name, type: o.type, total: totalMatches, matches } : null;
            });
            if (isCancelled()) { return; }
            for (const f of found) {
                if (!f) { continue; }
                objects.push(f);
                const g = f.type === "PROCEDURE" ? "proc" : f.type === "FUNCTION" ? "func" : f.type === "VIEW" ? "view" : "trig";
                counts[g]++;
            }
        }

        if (want.jobs && !isCancelled()) {
            try {
                const likes = (expr: string) => `${expr}${coll} LIKE ${pat} ESCAPE '\\'`;
                const [jobs, steps, total] = await Promise.all([
                    source.queryRows("msdb", `SELECT CONVERT(VARCHAR(36), j.job_id) AS job_id, j.name AS name, CASE WHEN j.enabled = 1 THEN 'Yes' ELSE 'No' END AS enabled, ISNULL(j.description, '') AS description
FROM msdb.dbo.sysjobs j
WHERE ${likes("j.name")} OR ${likes("ISNULL(j.description, '')")}
   OR EXISTS (SELECT 1 FROM msdb.dbo.sysjobsteps s WHERE s.job_id = j.job_id AND (${likes("s.step_name")} OR ${likes("ISNULL(s.command, '')")}))`,
                        ["job_id", "name", "enabled", "description"], "t.name", signal),
                    source.queryRows("msdb", `SELECT CONVERT(VARCHAR(36), s.job_id) AS job_id, CAST(s.step_id AS VARCHAR(10)) AS step_id, s.step_name AS step_name,
    CASE WHEN ${likes("ISNULL(s.command, '')")} THEN '1' ELSE '0' END AS cmd_hit,
    ISNULL(s.command, '') AS command
FROM msdb.dbo.sysjobsteps s
WHERE ${likes("s.step_name")} OR ${likes("ISNULL(s.command, '')")}`,
                        ["job_id", "step_id", "step_name", "cmd_hit", "command"], "t.step_id", signal),
                    source.queryRows("msdb", "SELECT CAST(COUNT(*) AS VARCHAR(12)) AS n FROM msdb.dbo.sysjobs", ["n"], undefined, signal),
                ]);
                if (isCancelled()) { return; }
                jobsSearched = parseInt(total[0]?.n ?? "0", 10) || 0;
                for (const j of jobs) {
                    const matches: { where: string; text: string; step?: string }[] = [];
                    let totalMatches = 0;
                    const pushMatch = (entry: { where: string; text: string; step?: string }) => {
                        totalMatches++;
                        if (matches.length < 200) { matches.push(entry); }
                    };
                    re.lastIndex = 0;
                    if (re.test(j.name)) { pushMatch({ where: "Name", text: j.name }); }
                    re.lastIndex = 0;
                    const dm = re.exec(j.description);
                    if (dm) {
                        const from = Math.max(0, dm.index - 60);
                        pushMatch({ where: "Description", text: (from > 0 ? "..." : "") + j.description.slice(from, from + 220).trim() });
                    }
                    for (const s of steps.filter(x => x.job_id === j.job_id)) {
                        re.lastIndex = 0;
                        if (re.test(s.step_name)) { pushMatch({ where: `Step ${s.step_id}`, text: s.step_name, step: s.step_id }); }
                        const cmd = s.command ?? "";
                        if (cmd) {
                            const lines = cmd.split(/\r?\n/);
                            let foundLine = false;
                            for (let i = 0; i < lines.length; i++) {
                                re.lastIndex = 0;
                                if (re.test(lines[i])) {
                                    foundLine = true;
                                    pushMatch({ where: `Step ${s.step_id} · L${i + 1}`, text: lines[i].trim().slice(0, 220), step: s.step_id });
                                }
                            }
                            if (!foundLine) {
                                re.lastIndex = 0;
                                const cm = re.exec(cmd);
                                if (cm) {
                                    const from = Math.max(0, cm.index - 60);
                                    pushMatch({ where: `Step ${s.step_id} · Cmd`, text: (from > 0 ? "..." : "") + cmd.slice(from, from + 220).trim(), step: s.step_id });
                                } else if (s.cmd_hit === "1" && cmd.length >= 3500) {
                                    pushMatch({ where: `Step ${s.step_id} · Cmd`, text: "(Matched inside long step command — click Go to Step)", step: s.step_id });
                                }
                            }
                        }
                    }
                    if (!totalMatches) { continue; }
                    objects.push({
                        name: j.name, type: "JOB", total: totalMatches, matches, enabled: j.enabled, jobId: j.job_id,
                        firstStep: matches.find(x => x.step)?.step ?? "1",
                    });
                    counts.jobs++;
                }
            } catch (error: any) {
                if (!isCancelled()) { warn = `The jobs could not be searched: ${errorText(error)}`; }
            }
        }
        if (isCancelled()) { return; }
        post({ type: "searchResult", db, objects, counts, searched, jobsSearched, capped, warn });
    };

    const jobView = async (m: any) => {
        const jobId = String(m.jobId ?? "");
        if (!GUID.test(jobId)) { return; }
        try {
            const [info, steps, scheds] = await Promise.all([
                source.queryRows("msdb", jobInfoQuery(jobId), JOB_INFO_COLS),
                source.queryRows("msdb", jobStepsQuery(jobId), JOB_STEP_COLS, "t.sid"),
                source.queryRows("msdb", jobSchedQuery(jobId), JOB_SCHED_COLS, "t.name"),
            ]);
            post({ type: "jobView", jobId, info: info[0] ?? null, steps, scheds });
        } catch (error: any) {
            post({ type: "jobView", jobId, error: errorText(error), steps: [] });
        }
    };

    const openObject = async (m: any) => {
        const db = String(m.db ?? "");
        const o: ExplorerObject = { name: String(m.name ?? ""), type: String(m.otype ?? "") };
        const line = Math.max(1, parseInt(String(m.line), 10) || 1);
        const useDb = source.defaults().includeDatabase;
        const text = await getDef(source, db, o);
        const doc = await openSql(withUse(db, scriptOf(text, o, false), useDb));
        const at = new vscode.Position(Math.min(doc.lineCount - 1, line - 1 + (useDb ? 2 : 0)), 0);
        const editor = vscode.window.activeTextEditor;
        if (editor) {
            editor.selection = new vscode.Selection(at, at);
            editor.revealRange(new vscode.Range(at, at), vscode.TextEditorRevealType.InCenter);
        }
    };

    // ------------------------------------------------------------------ messages
    const guardRun = (fn: () => Promise<void>) => async () => {
        try { await fn(); } catch (error: any) { fail(error); }
    };
    const matchDb = (list: string[], name?: string) => (name ? list.find(d => d.toLowerCase() === name.toLowerCase()) ?? "" : "");

    panel.webview.onDidReceiveMessage(async (m: any) => {
        switch (m?.type) {
            case "ready":
                post({
                    type: "init",
                    defaults: { useDb: source.defaults().includeDatabase, alter: source.defaults().useAlter, dbBackup: dbBackupEnabled() },
                    color: source.color?.() ?? "",
                });
                break;
            case "databases":
                await guardRun(async () => {
                    const list = await busy("Loading databases...", () => source.databases());
                    post({ type: "databases", list, defaultDb: matchDb(list, source.defaultDatabase) });
                })();
                break;
            case "tdatabases":
                await guardRun(async () => {
                    const list = await target.databases();
                    post({ type: "tdatabases", list, defaultDb: matchDb(list, target.defaultDatabase) });
                })();
                break;
            case "pickTarget":
                await guardRun(async () => {
                    const t = await source.pickTarget();
                    if (!t) { return; }
                    cmpSnapshots.clear();
                    target = t;
                    const list = await busy("Loading databases...", () => t.databases());
                    post({ type: "target", label: t.label, color: t.color?.() ?? "", list, defaultDb: matchDb(list, t.defaultDatabase) });
                })();
                break;
            case "objects":
                await guardRun(async () => {
                    const db = String(m.db ?? "");
                    cache.clear();
                    const rows = await busy(`Loading the objects of ${db}...`, () => source.objects(db));
                    post({ type: "objects", db, rows });
                })();
                break;
            case "build": await guardRun(() => build(m))(); break;
            case "cmpLoad": await guardRun(() => cmpLoad(m))(); break;
            case "cmpRun": await guardRun(() => cmpRun(m))(); break;
            case "cmpCancel":
                cancelRun = true;
                cancelCmpWait?.();
                cancelCmpWait = null;
                break;
            case "cmpDiff": await guardRun(() => cmpOpen(m, true))(); break;
            case "cmpView": await guardRun(() => cmpOpen(m, false))(); break;
            case "cmpApply": await guardRun(() => runDeploy(m, false))(); break;
            case "cmpApplyCancel":
                cancelApply = true;
                applyAbort?.abort();
                break;
            case "cmpScript": await guardRun(() => runDeploy(m, true))(); break;
            case "historyLoad": await guardRun(() => historyLoad())(); break;
            case "historyDays":
                await guardRun(async () => {
                    const days = Math.max(0, Math.trunc(Number(m.days) || 0));
                    await source.setHistoryDays?.(days);
                    await historyLoad();
                })();
                break;
            case "historyOpen": await guardRun(() => historyOpen(m))(); break;
            case "historyDiff": await guardRun(() => historyDiff(m))(); break;
            case "historyRevert": await guardRun(() => historyRevert(m))(); break;
            case "search": {
                const my = ++searchToken;
                cancelSearch = false;
                searchAbort?.abort();
                const ac = new AbortController();
                searchAbort = ac;
                try {
                    await search(m, my, ac.signal);
                } catch (error: any) {
                    if (my === searchToken && !cancelSearch && !ac.signal.aborted && String(error?.message ?? "") !== "Cancelled") {
                        post({ type: "searchError", message: errorText(error) });
                    }
                } finally {
                    if (searchAbort === ac) { searchAbort = null; }
                }
                break;
            }
            case "searchCancel":
                cancelSearch = true;
                searchToken++;
                searchAbort?.abort();
                searchAbort = null;
                post({ type: "searchCancelled" });
                break;
            case "defView":
                try {
                    const text = await getDef(source, String(m.db ?? ""), { name: String(m.name ?? ""), type: String(m.otype ?? "") });
                    post({ type: "defView", name: m.name, otype: m.otype, text });
                } catch (error: any) {
                    post({ type: "defView", name: m.name, otype: m.otype, text: "-- " + errorText(error) });
                }
                break;
            case "jobView": await jobView(m); break;
            case "openObject": await guardRun(() => openObject(m))(); break;
            case "jobGeneral": {
                if (GUID.test(String(m.jobId))) {
                    try { await source.openJobStep(String(m.jobId)); }
                    catch (error: any) { vscode.window.showErrorMessage(`Error opening the Job Editor: ${errorText(error)}`); }
                }
                break;
            }
            case "jobStep": {
                const stepId = parseInt(String(m.stepId), 10);
                if (GUID.test(String(m.jobId)) && !isNaN(stepId)) {
                    try { await source.openJobStep(String(m.jobId), stepId); }
                    catch (error: any) { vscode.window.showErrorMessage(`Error opening the Job Editor: ${errorText(error)}`); }
                }
                break;
            }
            case "reloadPanel":
                cancelActive();
                cache.clear();
                cmpSnapshots.clear();
                target = source;
                post({ type: "reload" });
                break;
            case "changeConnection": await source.changeConnection(); break;
        }
    });

    const cancelActive = () => {
        cancelRun = true;
        cancelCmpWait?.();
        cancelCmpWait = null;
        cancelApply = true;
        applyAbort?.abort();
        cancelSearch = true;
        searchToken++;
        searchAbort?.abort();
        searchAbort = null;
    };

    panel.onDidDispose(() => {
        cancelActive();
    });

    entry.replace = (next: ExplorerSource) => {
        panels.delete(source.key);
        source = next;
        target = next;
        cache.clear();
        cmpSnapshots.clear();
        cancelActive();
        panels.set(source.key, entry);
        panel.title = `Script Explorer - ${next.label}`;
        post({ type: "connection", label: next.label, color: next.color?.() ?? "" });
    };
}

function getHtml(label: string, nonce: string): string {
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
<body data-label="${safeLabel}">${BODY}
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}
