import * as vscode from "vscode";
import { randomBytes } from "crypto";
import type { JobsSource } from "./jobsPanel";
import { panelIcon, closeBottomPanel } from "./panelIcons";

// Job Editor: create, edit and delete SQL Server Agent jobs (general data, steps, schedules and notifications)
// in a form panel. Every save runs as ONE transaction with the msdb system procedures, like the scripts of SSMS:
// if something fails, nothing is changed.

const GUID = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;
// Windows limits the command line of a process (sqlcmd, used by Windows Authentication).
const SQLCMD_MAX_CHARS = 30000;

const lit = (s: string) => `N'${String(s).replace(/'/g, "''")}'`;
const oneLine = (s: unknown) => String(s ?? "").replace(/[\r\n]+/g, " ");
const int = (v: unknown, d = 0) => { const n = Math.trunc(Number(v)); return isNaN(n) ? d : n; };
const errText = (e: any) => String(e?.message ?? e);

// Short notice (about one second) that something was copied.
function copiedNotice(text: string) {
    void vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: text }, () => new Promise<void>(resolve => setTimeout(resolve, 1000)));
}

// ---------------------------------------------------------------------------
// Model (what the form edits)
// ---------------------------------------------------------------------------

interface JobModel {
    name: string; owner: string; category: string; enabled: boolean; description: string;
    startKey: string; emailLevel: number; emailOperator: string; eventLevel: number; deleteLevel: number;
}
interface StepExtra { out: string; user: string; flags: number; ok: number; proxy: string }
interface StepModel {
    id: number | null; key: string; name: string; subsystem: string; db: string; command: string;
    onSuccess: string; onSuccessTo: string; onFail: string; onFailTo: string; retries: number; retryMin: number;
    extra: StepExtra; // attributes the form does not show but must survive a save
}
interface SchedModel {
    id: number | null; name: string; enabled: boolean;
    kind: "recurring" | "once" | "agent" | "idle";
    freq: "daily" | "weekly" | "monthly";
    every: number; days: number;
    monthMode: "day" | "relative"; monthDay: number; relOrd: number; relDay: number;
    subMode: "once" | "every"; subUnit: "hours" | "minutes" | "seconds"; subEvery: number;
    atTime: string; startTime: string; endTime: string;
    startDate: string; hasEnd: boolean; endDate: string; onceDate: string; onceTime: string;
}
interface EditorData { job: JobModel; steps: StepModel[]; schedules: SchedModel[] }

const todayIso = () => {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const fromHms = (v: string | number) => {
    const s = String(parseInt(String(v), 10) || 0).padStart(6, "0");
    return `${s.slice(0, 2)}:${s.slice(2, 4)}:${s.slice(4, 6)}`;
};
const fromYmd = (v: string | number) => { const s = String(v); return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`; };
const hhmmss = (t: string): number => {
    const p = String(t || "00:00:00").split(":").map(x => parseInt(x, 10) || 0);
    return p[0] * 10000 + (p[1] || 0) * 100 + (p[2] || 0);
};
const ymd = (d: string): number => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d));
    if (!m) { throw new Error(`Invalid date "${d}".`); }
    return parseInt(m[1] + m[2] + m[3], 10);
};

function blankJob(): JobModel {
    return { name: "", owner: "", category: "[Uncategorized (Local)]", enabled: true, description: "", startKey: "", emailLevel: 0, emailOperator: "", eventLevel: 2, deleteLevel: 0 };
}
function blankSched(): SchedModel {
    const t = todayIso();
    return {
        id: null, name: "New schedule", enabled: true, kind: "recurring", freq: "daily", every: 1, days: 2,
        monthMode: "day", monthDay: 1, relOrd: 1, relDay: 1, subMode: "once", subUnit: "hours", subEvery: 1,
        atTime: "00:00:00", startTime: "00:00:00", endTime: "23:59:59", startDate: t, hasEnd: false, endDate: t, onceDate: t, onceTime: "00:00:00",
    };
}

function schedFromRow(r: Record<string, string>): SchedModel {
    const ft = int(r.freq_type), fi = int(r.freq_interval), sdt = int(r.freq_subday_type), sdi = int(r.freq_subday_interval);
    const rel = int(r.freq_relative_interval), rf = int(r.freq_recurrence_factor);
    const s = blankSched();
    s.id = int(r.schedule_id);
    s.name = r.name;
    s.enabled = r.enabled === "1";
    const st = fromHms(r.active_start_time), et = fromHms(r.active_end_time);
    s.startDate = fromYmd(r.active_start_date);
    const endDate = int(r.active_end_date);
    s.hasEnd = endDate !== 99991231 && endDate !== 0;
    s.endDate = s.hasEnd ? fromYmd(endDate) : s.startDate;
    if (ft === 1) { s.kind = "once"; s.onceDate = s.startDate; s.onceTime = st; return s; }
    if (ft === 64) { s.kind = "agent"; return s; }
    if (ft === 128) { s.kind = "idle"; return s; }
    s.kind = "recurring";
    if (ft === 8) { s.freq = "weekly"; s.every = Math.max(1, rf); s.days = fi; }
    else if (ft === 16) { s.freq = "monthly"; s.monthMode = "day"; s.monthDay = fi; s.every = Math.max(1, rf); }
    else if (ft === 32) { s.freq = "monthly"; s.monthMode = "relative"; s.relDay = fi; s.relOrd = rel; s.every = Math.max(1, rf); }
    else { s.freq = "daily"; s.every = Math.max(1, fi); }
    if (sdt === 2 || sdt === 4 || sdt === 8) {
        s.subMode = "every";
        s.subUnit = sdt === 2 ? "seconds" : sdt === 4 ? "minutes" : "hours";
        s.subEvery = Math.max(1, sdi);
        s.startTime = st;
        s.endTime = et;
    } else {
        s.subMode = "once";
        s.atTime = st;
    }
    return s;
}

// ---------------------------------------------------------------------------
// Reading from the server
// ---------------------------------------------------------------------------

const stepCommandQuery = (jobId: string, stepId: number) =>
    `SELECT s.command AS definition FROM msdb.dbo.sysjobsteps s WHERE s.job_id = '${jobId}' AND s.step_id = ${stepId}`;

const STEP_COLS = ["step_id", "step_name", "subsystem", "db", "on_success", "on_success_step", "on_fail", "on_fail_step", "retries", "retry_min",
    "out_file", "db_user", "flags", "ok_code", "proxy"];
const SCHED_COLS = ["schedule_id", "name", "enabled", "freq_type", "freq_interval", "freq_subday_type", "freq_subday_interval", "freq_relative_interval",
    "freq_recurrence_factor", "active_start_date", "active_end_date", "active_start_time", "active_end_time"];

async function loadJob(source: JobsSource, jobId: string): Promise<{ data: EditorData; modified: string }> {
    const [info, desc, steps, scheds] = await Promise.all([
        source.queryRows("msdb",
            `SELECT j.name AS name, ISNULL(SUSER_SNAME(j.owner_sid), '') AS owner, ISNULL(c.name, '') AS category, CAST(j.enabled AS VARCHAR(1)) AS enabled,
    CONVERT(VARCHAR(23), j.date_modified, 121) AS modified, CAST(j.start_step_id AS VARCHAR(10)) AS start_step,
    CAST(j.notify_level_email AS VARCHAR(2)) AS email_level, ISNULL(o.name, '') AS email_operator,
    CAST(j.notify_level_eventlog AS VARCHAR(2)) AS event_level, CAST(j.delete_level AS VARCHAR(2)) AS delete_level
FROM msdb.dbo.sysjobs j
LEFT JOIN msdb.dbo.syscategories c ON c.category_id = j.category_id
LEFT JOIN msdb.dbo.sysoperators o ON o.id = j.notify_email_operator_id
WHERE j.job_id = '${jobId}'`,
            ["name", "owner", "category", "enabled", "modified", "start_step", "email_level", "email_operator", "event_level", "delete_level"]),
        // The description can have several lines: read as text, not as a row.
        source.queryText("msdb", `SELECT j.description AS definition FROM msdb.dbo.sysjobs j WHERE j.job_id = '${jobId}'`),
        source.queryRows("msdb",
            `SELECT s.step_id AS sid, CAST(s.step_id AS VARCHAR(10)) AS step_id, s.step_name AS step_name, s.subsystem AS subsystem, ISNULL(s.database_name, '') AS db,
    CAST(s.on_success_action AS VARCHAR(2)) AS on_success, CAST(s.on_success_step_id AS VARCHAR(10)) AS on_success_step,
    CAST(s.on_fail_action AS VARCHAR(2)) AS on_fail, CAST(s.on_fail_step_id AS VARCHAR(10)) AS on_fail_step,
    CAST(s.retry_attempts AS VARCHAR(10)) AS retries, CAST(s.retry_interval AS VARCHAR(10)) AS retry_min,
    ISNULL(s.output_file_name, '') AS out_file, ISNULL(s.database_user_name, '') AS db_user, CAST(s.flags AS VARCHAR(10)) AS flags,
    CAST(s.cmdexec_success_code AS VARCHAR(10)) AS ok_code, ISNULL(px.name, '') AS proxy
FROM msdb.dbo.sysjobsteps s
LEFT JOIN msdb.dbo.sysproxies px ON px.proxy_id = s.proxy_id
WHERE s.job_id = '${jobId}'`, STEP_COLS, "t.sid"),
        source.queryRows("msdb",
            `SELECT s.schedule_id AS sid, CAST(s.schedule_id AS VARCHAR(12)) AS schedule_id, s.name AS name, CAST(s.enabled AS VARCHAR(1)) AS enabled,
    CAST(s.freq_type AS VARCHAR(10)) AS freq_type, CAST(s.freq_interval AS VARCHAR(10)) AS freq_interval,
    CAST(s.freq_subday_type AS VARCHAR(10)) AS freq_subday_type, CAST(s.freq_subday_interval AS VARCHAR(10)) AS freq_subday_interval,
    CAST(s.freq_relative_interval AS VARCHAR(10)) AS freq_relative_interval, CAST(s.freq_recurrence_factor AS VARCHAR(10)) AS freq_recurrence_factor,
    CAST(s.active_start_date AS VARCHAR(10)) AS active_start_date, CAST(s.active_end_date AS VARCHAR(10)) AS active_end_date,
    CAST(s.active_start_time AS VARCHAR(10)) AS active_start_time, CAST(s.active_end_time AS VARCHAR(10)) AS active_end_time
FROM msdb.dbo.sysjobschedules js INNER JOIN msdb.dbo.sysschedules s ON s.schedule_id = js.schedule_id WHERE js.job_id = '${jobId}'`, SCHED_COLS, "t.sid"),
    ]);
    if (!info.length) { throw new Error("The job no longer exists on the server."); }
    // The commands can have several lines too: one text query per step.
    const commands = await Promise.all(steps.map(r => source.queryText("msdb", stepCommandQuery(jobId, int(r.step_id)))));
    const i = info[0];
    const key = (id: number) => `s${id}`;
    return {
        modified: i.modified,
        data: {
            job: {
                name: i.name, owner: i.owner, category: i.category, enabled: i.enabled === "1", description: desc,
                startKey: key(int(i.start_step, 1)), emailLevel: int(i.email_level), emailOperator: i.email_operator,
                eventLevel: int(i.event_level), deleteLevel: int(i.delete_level),
            },
            steps: steps.map((r, n) => ({
                id: int(r.step_id), key: key(int(r.step_id)), name: r.step_name, subsystem: r.subsystem, db: r.db, command: commands[n],
                onSuccess: r.on_success, onSuccessTo: r.on_success === "4" ? key(int(r.on_success_step)) : "",
                onFail: r.on_fail, onFailTo: r.on_fail === "4" ? key(int(r.on_fail_step)) : "",
                retries: int(r.retries), retryMin: int(r.retry_min),
                extra: { out: r.out_file, user: r.db_user, flags: int(r.flags), ok: int(r.ok_code), proxy: r.proxy },
            })),
            schedules: scheds.map(schedFromRow),
        },
    };
}

async function loadLists(source: JobsSource, data: EditorData) {
    const get = async (sql: string) => {
        try { return (await source.queryRows("msdb", sql, ["name"], "t.name")).map(r => r.name); } catch { return []; }
    };
    const [owners, dbs, cats, ops] = await Promise.all([
        get("SELECT name FROM sys.server_principals WHERE type IN ('S', 'U', 'G') AND name NOT LIKE '##%'"),
        get("SELECT name FROM sys.databases"),
        get("SELECT name FROM msdb.dbo.syscategories WHERE category_class = 1"),
        get("SELECT name FROM msdb.dbo.sysoperators WHERE enabled = 1"),
    ]);
    // The current values must always be selectable, even if the list could not show them.
    const withValue = (list: string[], v: string) => (v && !list.includes(v) ? [v, ...list] : list);
    return {
        owners: withValue(owners, data.job.owner),
        dbs: [...new Set([...dbs, ...data.steps.map(s => s.db).filter(Boolean)])].sort((a, b) => a.localeCompare(b)),
        cats: withValue(cats, data.job.category),
        ops: withValue(ops, data.job.emailOperator),
    };
}

// ---------------------------------------------------------------------------
// Building the statements
// ---------------------------------------------------------------------------

const normStep = (s: StepModel): StepModel => ({
    id: s.id === null || s.id === undefined ? null : int(s.id), key: String(s.key), name: String(s.name ?? "").trim(), subsystem: String(s.subsystem || "TSQL"),
    db: String(s.db ?? ""), command: String(s.command ?? ""), onSuccess: String(s.onSuccess || "3"), onSuccessTo: String(s.onSuccessTo ?? ""),
    onFail: String(s.onFail || "2"), onFailTo: String(s.onFailTo ?? ""), retries: int(s.retries), retryMin: int(s.retryMin),
    extra: { out: String(s.extra?.out ?? ""), user: String(s.extra?.user ?? ""), flags: int(s.extra?.flags), ok: int(s.extra?.ok), proxy: String(s.extra?.proxy ?? "") },
});

const positions = (steps: StepModel[]) => new Map(steps.map((s, i) => [s.key, i + 1]));

// Arguments of sp_add_jobstep / sp_update_jobstep. "plain" leaves the flow simple (quit) so that steps that do not exist yet can be referenced later.
function stepArgs(s: StepModel, pos: Map<string, number>, plain = false): string[] {
    const tsql = s.subsystem.toUpperCase() === "TSQL";
    const a = [`@step_name = ${lit(s.name)}`, `@subsystem = ${lit(s.subsystem)}`, `@command = ${lit(s.command)}`];
    if (tsql) { a.push(`@database_name = ${lit(s.db || "master")}`); if (s.extra.user) { a.push(`@database_user_name = ${lit(s.extra.user)}`); } }
    if (s.extra.out) { a.push(`@output_file_name = ${lit(s.extra.out)}`); }
    if (s.extra.proxy) { a.push(`@proxy_name = ${lit(s.extra.proxy)}`); }
    if (s.extra.flags) { a.push(`@flags = ${s.extra.flags}`); }
    if (s.subsystem.toUpperCase() === "CMDEXEC") { a.push(`@cmdexec_success_code = ${s.extra.ok}`); }
    const flow = (act: string, to: string, quit: number) => (plain && act === "4" ? [quit, 0] : [int(act, 3), act === "4" ? pos.get(to) ?? 0 : 0]);
    const [sa, ss] = flow(s.onSuccess, s.onSuccessTo, 1);
    const [fa, fs] = flow(s.onFail, s.onFailTo, 2);
    a.push(`@on_success_action = ${sa}`, `@on_success_step_id = ${ss}`, `@on_fail_action = ${fa}`, `@on_fail_step_id = ${fs}`,
        `@retry_attempts = ${Math.max(0, s.retries)}`, `@retry_interval = ${Math.max(0, s.retryMin)}`);
    return a;
}

function flowArgs(s: StepModel, pos: Map<string, number>): string[] {
    return [`@on_success_action = ${int(s.onSuccess, 3)}`, `@on_success_step_id = ${s.onSuccess === "4" ? pos.get(s.onSuccessTo) ?? 0 : 0}`,
        `@on_fail_action = ${int(s.onFail, 2)}`, `@on_fail_step_id = ${s.onFail === "4" ? pos.get(s.onFailTo) ?? 0 : 0}`];
}

function validateSteps(steps: StepModel[]) {
    const pos = positions(steps);
    steps.forEach((s, i) => {
        const w = `Step ${i + 1} ("${s.name || "no name"}")`;
        const last = i === steps.length - 1;
        if (!s.name || s.name.length > 128) { throw new Error(`${w}: the name is required (up to 128 characters).`); }
        if (s.subsystem.toUpperCase() === "TSQL" && !s.db) { throw new Error(`${w}: choose the database.`); }
        if (!s.command.trim()) { throw new Error(`${w}: the command is empty.`); }
        if (s.onSuccess === "3" && last) { throw new Error(`${w} is the last step, but "On success" is set to go to the next step and there is none. Change it to quit the job before saving.`); }
        if (s.onFail === "3" && last) { throw new Error(`${w} is the last step, but "On failure" is set to go to the next step and there is none. Change it to quit the job before saving.`); }
        if (s.onSuccess === "4" && !pos.has(s.onSuccessTo)) { throw new Error(`${w}: choose the step to go to on success.`); }
        if (s.onFail === "4" && !pos.has(s.onFailTo)) { throw new Error(`${w}: choose the step to go to on failure.`); }
    });
}

const normSched = (s: SchedModel): SchedModel => ({
    ...s, id: s.id === null || s.id === undefined ? null : int(s.id), name: String(s.name ?? "").trim(), enabled: !!s.enabled,
    every: int(s.every, 1), days: int(s.days), monthDay: int(s.monthDay, 1), relOrd: int(s.relOrd, 1), relDay: int(s.relDay, 1), subEvery: int(s.subEvery, 1), hasEnd: !!s.hasEnd,
});

function schedArgs(s: SchedModel): string[] {
    let ft = 0, fi = 0, sdt = 0, sdi = 0, rel = 0, rf = 0, st = 0, et = 235959;
    let sd = ymd(s.startDate);
    let ed = s.hasEnd ? ymd(s.endDate) : 99991231;
    if (s.kind === "once") {
        ft = 1; sd = ymd(s.onceDate); ed = 99991231; st = hhmmss(s.onceTime);
    } else if (s.kind === "agent") {
        ft = 64;
    } else if (s.kind === "idle") {
        ft = 128;
    } else {
        if (s.every < 1) { throw new Error(`Schedule "${s.name}": "recurs every" must be 1 or more.`); }
        if (s.freq === "daily") { ft = 4; fi = s.every; }
        else if (s.freq === "weekly") {
            if (!s.days) { throw new Error(`Schedule "${s.name}": choose at least one day of the week.`); }
            ft = 8; fi = s.days; rf = s.every;
        } else if (s.monthMode === "day") {
            if (s.monthDay < 1 || s.monthDay > 31) { throw new Error(`Schedule "${s.name}": the day of the month must be between 1 and 31.`); }
            ft = 16; fi = s.monthDay; rf = s.every;
        } else { ft = 32; fi = s.relDay; rel = s.relOrd; rf = s.every; }
        if (s.subMode === "every") {
            if (s.subEvery < 1) { throw new Error(`Schedule "${s.name}": "occurs every" must be 1 or more.`); }
            sdt = s.subUnit === "seconds" ? 2 : s.subUnit === "minutes" ? 4 : 8;
            sdi = s.subEvery; st = hhmmss(s.startTime); et = hhmmss(s.endTime);
            if (et < st) { throw new Error(`Schedule "${s.name}": the ending time is before the starting time.`); }
        } else { sdt = 1; st = hhmmss(s.atTime); }
        if (s.hasEnd && ed < sd) { throw new Error(`Schedule "${s.name}": the end date is before the start date.`); }
    }
    return [`@freq_type = ${ft}`, `@freq_interval = ${fi}`, `@freq_subday_type = ${sdt}`, `@freq_subday_interval = ${sdi}`, `@freq_relative_interval = ${rel}`,
        `@freq_recurrence_factor = ${rf}`, `@active_start_date = ${sd}`, `@active_end_date = ${ed}`, `@active_start_time = ${st}`, `@active_end_time = ${et}`];
}

function validateJob(m: EditorData) {
    const j = m.job;
    if (!j.name.trim() || j.name.length > 128) { throw new Error("The job name is required (up to 128 characters)."); }
    if (!j.owner.trim()) { throw new Error("Choose the owner of the job."); }
    if (j.description.length > 512) { throw new Error("The description can have up to 512 characters."); }
    if (j.emailLevel > 0 && !j.emailOperator) { throw new Error("Notifications: choose the operator that receives the email."); }
    validateSteps(m.steps);
    m.schedules.forEach(s => {
        if (!s.name || s.name.length > 128) { throw new Error("Every schedule needs a name (up to 128 characters)."); }
        schedArgs(s);
    });
}

function normalize(m: any): EditorData {
    const j = m?.job ?? {};
    return {
        job: {
            name: String(j.name ?? "").trim(), owner: String(j.owner ?? "").trim(), category: String(j.category ?? ""), enabled: !!j.enabled,
            description: String(j.description ?? ""), startKey: String(j.startKey ?? ""), emailLevel: int(j.emailLevel), emailOperator: String(j.emailOperator ?? "").trim(),
            eventLevel: int(j.eventLevel), deleteLevel: int(j.deleteLevel),
        },
        steps: (m?.steps ?? []).map(normStep),
        schedules: (m?.schedules ?? []).map(normSched),
    };
}

const exec = (proc: string, args: string[]) => `EXEC @rc = msdb.dbo.${proc} ${args.join(", ")};`;

// One transaction for everything: the first error rolls it all back (the same way the scripts of SSMS do it).
function txScript(preamble: string[], stmts: string[]): string {
    const lines = ["SET NOCOUNT ON;", "DECLARE @rc INT, @jobId UNIQUEIDENTIFIER;", ...preamble, "BEGIN TRANSACTION;"];
    stmts.forEach(s => lines.push(s, "IF (@@ERROR <> 0 OR @rc <> 0) GOTO QuitWithRollback;"));
    lines.push("COMMIT TRANSACTION;", "GOTO EndSave;", "QuitWithRollback:", "IF (@@TRANCOUNT > 0) ROLLBACK TRANSACTION;",
        "RAISERROR(N'The job could not be saved. Nothing was changed.', 16, 1);", "EndSave:");
    return lines.join("\n");
}

function stepStatements(list: StepModel[], all: StepModel[]): string[] {
    const pos = positions(all);
    const out: string[] = [];
    list.forEach(s => out.push(exec("sp_add_jobstep", ["@job_id = @jobId", `@step_id = ${pos.get(s.key)}`, ...stepArgs(s, pos, true)])));
    // The steps that go to a specific step are completed once every step exists.
    list.filter(s => s.onSuccess === "4" || s.onFail === "4")
        .forEach(s => out.push(exec("sp_update_jobstep", ["@job_id = @jobId", `@step_id = ${pos.get(s.key)}`, ...flowArgs(s, pos)])));
    return out;
}

function notifyArgs(j: JobModel): string[] {
    return [`@notify_level_eventlog = ${j.eventLevel}`, `@notify_level_email = ${j.emailLevel}`,
        `@notify_email_operator_name = ${lit(j.emailLevel > 0 ? j.emailOperator : "")}`, `@delete_level = ${j.deleteLevel}`];
}

const startPos = (m: EditorData) => positions(m.steps).get(m.job.startKey) ?? 1;

function createScript(m: EditorData): string {
    const j = m.job;
    const add = [`@job_name = ${lit(j.name)}`, `@enabled = ${j.enabled ? 1 : 0}`, `@description = ${lit(j.description)}`, `@owner_login_name = ${lit(j.owner)}`, ...notifyArgs(j)];
    if (j.category) { add.push(`@category_name = ${lit(j.category)}`); }
    add.push("@job_id = @jobId OUTPUT");
    const stmts = [exec("sp_add_job", add), ...stepStatements(m.steps, m.steps)];
    if (startPos(m) !== 1) { stmts.push(exec("sp_update_job", ["@job_id = @jobId", `@start_step_id = ${startPos(m)}`])); }
    m.schedules.forEach(s => stmts.push(exec("sp_add_jobschedule", ["@job_id = @jobId", `@name = ${lit(s.name)}`, `@enabled = ${s.enabled ? 1 : 0}`, ...schedArgs(s)])));
    stmts.push(exec("sp_add_jobserver", ["@job_id = @jobId", "@server_name = N'(local)'"]));
    return txScript([], stmts);
}

function editScript(jobId: string, orig: EditorData, m: EditorData): string | null {
    const stmts: string[] = [];
    const j = m.job, o = orig.job;
    const a: string[] = [];
    if (j.name !== o.name) { a.push(`@new_name = ${lit(j.name)}`); }
    if (j.owner !== o.owner) { a.push(`@owner_login_name = ${lit(j.owner)}`); }
    if (j.category !== o.category && j.category) { a.push(`@category_name = ${lit(j.category)}`); }
    if (j.enabled !== o.enabled) { a.push(`@enabled = ${j.enabled ? 1 : 0}`); }
    if (j.description !== o.description) { a.push(`@description = ${lit(j.description)}`); }
    if (j.emailLevel !== o.emailLevel || j.emailOperator !== o.emailOperator || j.eventLevel !== o.eventLevel || j.deleteLevel !== o.deleteLevel) { a.push(...notifyArgs(j)); }

    // Steps. Changes at the end (or none) are applied one by one; a change in the middle or a new order rebuilds the list
    // (the server renumbers the steps), keeping every attribute of each step.
    const op = positions(orig.steps), np = positions(m.steps);
    let common = 0;
    while (common < orig.steps.length && common < m.steps.length && m.steps[common].id === orig.steps[common].id) { common++; }
    const tailIsNew = m.steps.slice(common).every(s => s.id === null);
    const stepEdits: string[] = [];
    if (tailIsNew) {
        orig.steps.slice(common).map(s => s.id as number).sort((x, y) => y - x)
            .forEach(sid => stepEdits.push(exec("sp_delete_jobstep", ["@job_id = @jobId", `@step_id = ${sid}`])));
        stepEdits.push(...stepStatements(m.steps.slice(common), m.steps));
        m.steps.slice(0, common).forEach((s, i) => {
            if (stepArgs(orig.steps[i], op).join() !== stepArgs(s, np).join()) {
                stepEdits.push(exec("sp_update_jobstep", ["@job_id = @jobId", `@step_id = ${i + 1}`, ...stepArgs(s, np)]));
            }
        });
    } else {
        orig.steps.map(s => s.id as number).sort((x, y) => y - x)
            .forEach(sid => stepEdits.push(exec("sp_delete_jobstep", ["@job_id = @jobId", `@step_id = ${sid}`])));
        stepEdits.push(...stepStatements(m.steps, m.steps));
    }
    // The start step is set after the steps exist (and only when the list or the start step changed).
    const origStart = op.get(o.startKey) ?? 1;
    const structural = !tailIsNew || orig.steps.length !== m.steps.length || m.steps.some(s => s.id === null);

    if (a.length) { stmts.push(exec("sp_update_job", ["@job_id = @jobId", ...a])); }
    stmts.push(...stepEdits);
    if (structural || startPos(m) !== origStart) { stmts.push(exec("sp_update_job", ["@job_id = @jobId", `@start_step_id = ${startPos(m)}`])); }

    // Schedules.
    const origScheds = new Map(orig.schedules.map(s => [s.id, s]));
    const keepS = new Set(m.schedules.filter(s => s.id !== null).map(s => s.id));
    orig.schedules.filter(s => !keepS.has(s.id)).forEach(s =>
        stmts.push(exec("sp_detach_schedule", ["@job_id = @jobId", `@schedule_id = ${s.id}`, "@delete_unused_schedule = 1"])));
    m.schedules.forEach(s => {
        const prev = s.id === null ? undefined : origScheds.get(s.id);
        if (s.id === null) {
            stmts.push(exec("sp_add_jobschedule", ["@job_id = @jobId", `@name = ${lit(s.name)}`, `@enabled = ${s.enabled ? 1 : 0}`, ...schedArgs(s)]));
        } else if (prev && JSON.stringify(normSched(prev)) !== JSON.stringify(s)) {
            stmts.push(exec("sp_update_schedule", [`@schedule_id = ${s.id}`, `@new_name = ${lit(s.name)}`, `@enabled = ${s.enabled ? 1 : 0}`, ...schedArgs(s)]));
        }
    });
    return stmts.length ? txScript([`SET @jobId = '${jobId}';`], stmts) : null;
}

// ---------------------------------------------------------------------------
// Panels
// ---------------------------------------------------------------------------

const editors = new Map<string, { panel: vscode.WebviewPanel; selectStep: (stepId: number) => void; selectGeneral: () => void }>();
let newCounter = 0;

// Kept so extension.ts does not need to change: the step editor is part of the Job Editor.
export function registerJobStepEditor(context: vscode.ExtensionContext) {
    void context;
}

export async function openJobEditor(
    source: JobsSource,
    jobId: string | null,
    onSaved: () => void,
    stepId?: number,
    duplicateFromId?: string
): Promise<void> {
    if (jobId !== null && !GUID.test(jobId)) { return; }
    if (duplicateFromId !== undefined && !GUID.test(duplicateFromId)) { return; }
    let key = jobId ?? `new:${++newCounter}`;
    const open = editors.get(key);
    if (open) {
        open.panel.reveal();
        closeBottomPanel();
        if (stepId) { open.selectStep(stepId); } else { open.selectGeneral(); }
        return;
    }

    const panel = vscode.window.createWebviewPanel(
        "sqlScriptToolkit.jobEditor",
        duplicateFromId ? "Duplicate Job" : (jobId ? "Edit Job" : "New Job"),
        vscode.ViewColumn.Active,
        { enableScripts: true, retainContextWhenHidden: true }
    );
    closeBottomPanel();
    panel.iconPath = panelIcon("jobeditor");
    panel.webview.html = getHtml(randomBytes(16).toString("hex"));
    let current = jobId;
    let orig: EditorData | null = null;
    let modified = "";
    let wantedStep = stepId;

    const post = (m: any) => { try { void panel.webview.postMessage(m); } catch { /* closed */ } };
    editors.set(key, { panel, selectStep: sid => post({ type: "selectStep", stepId: sid }), selectGeneral: () => post({ type: "selectGeneral" }) });
    panel.onDidDispose(() => { editors.delete(key); });

    const loadAndPost = async () => {
        try {
            let data: EditorData;
            let duplicatedFrom: string | undefined;
            if (current) {
                const r = await loadJob(source, current);
                data = r.data;
                modified = r.modified;
                orig = JSON.parse(JSON.stringify(data));
                panel.title = `Edit Job - ${data.job.name}`;
            } else if (duplicateFromId) {
                const r = await loadJob(source, duplicateFromId);
                data = r.data;
                duplicatedFrom = data.job.name;
                const suffix = " (Copy)";
                const base = data.job.name.length + suffix.length > 128
                    ? data.job.name.slice(0, 128 - suffix.length).trimEnd()
                    : data.job.name;
                data.job.name = base + suffix;
                // Clear server IDs so steps and schedules are created fresh and independent
                // (sp_add_jobschedule always creates a new schedule_id, never sharing with the original job).
                // Step keys (s1, s2, ...) are kept so startKey / onSuccessTo / onFailTo stay intact.
                data.steps = data.steps.map(s => ({ ...s, id: null }));
                data.schedules = data.schedules.map(s => ({ ...s, id: null }));
                orig = null;
                panel.title = `Duplicate Job - ${duplicatedFrom}`;
            } else {
                data = { job: blankJob(), steps: [], schedules: [] };
                orig = null;
                panel.title = "New Job";
            }
            const lists = await loadLists(source, data);
            if (!current && !data.job.owner && lists.owners.length === 1) { data.job.owner = lists.owners[0]; }
            post({ type: "data", mode: current ? "edit" : "new", duplicatedFrom, data, lists, selectStep: wantedStep });
            wantedStep = undefined;
        } catch (error: any) {
            post({ type: "error", message: errText(error) });
            vscode.window.showErrorMessage(`Job Editor: ${errText(error)}`);
        }
    };

    const runScript = async (script: string) => {
        if (source.integrated && script.length > SQLCMD_MAX_CHARS) {
            throw new Error("The changes are too long to be saved with Windows Authentication (command line limit of sqlcmd). Use a SQL Login profile or save fewer changes at once.");
        }
        await source.exec("msdb", script);
    };

    const fail = (message: string, warn = false) => {
        post({ type: "error", message });
        if (warn) { vscode.window.showWarningMessage(message); }
    };

    const save = async (raw: any) => {
        post({ type: "saving", on: true });
        let model: EditorData;
        try {
            model = normalize(raw);
            validateJob(model);
        } catch (error: any) {
            fail(errText(error), true);
            return;
        }

        if (!current) {
            try {
                await runScript(createScript(model));
            } catch (error: any) {
                fail(`${errText(error)}`);
                return;
            }
            vscode.window.showInformationMessage(`Job "${model.job.name}" created on ${source.label}.`);
            onSaved();
            panel.dispose();
            return;
        }

        try {
            // Somebody else may have changed the job since this tab was opened.
            const now = await source.queryRows("msdb", `SELECT CONVERT(VARCHAR(23), date_modified, 121) AS modified FROM msdb.dbo.sysjobs WHERE job_id = '${current}'`, ["modified"]);
            if (!now.length) { throw new Error("The job no longer exists on the server."); }
            if (now[0].modified !== modified) {
                const ow = await vscode.window.showWarningMessage(
                    "This job was changed on the server after you opened it.",
                    { modal: true, detail: "If you continue, your version overwrites those changes." }, "Overwrite");
                if (ow !== "Overwrite") { post({ type: "saving", on: false }); return; }
            }
            const script = editScript(current, orig as EditorData, model);
            if (!script) {
                post({ type: "saving", on: false });
                post({ type: "info", message: "There is nothing to save." });
                return;
            }
            await runScript(script);
            vscode.window.showInformationMessage(`Job "${model.job.name}" saved on ${source.label}.`);
            onSaved();
        } catch (error: any) {
            post({ type: "error", message: `${errText(error)} Nothing was changed; the form was reloaded from the server.` });
            vscode.window.showErrorMessage(`Job Editor: ${errText(error)}`);
        }
        await loadAndPost();
    };

    const remove = async () => {
        if (!current) { return; }
        const name = orig?.job.name ?? "this job";
        const choice = await vscode.window.showWarningMessage(
            `Delete job "${name}" on ${source.label}?`,
            { modal: true, detail: "This cannot be undone. Its steps, schedules and history are deleted too." }, "Delete Job");
        if (choice !== "Delete Job") { return; }
        post({ type: "saving", on: true });
        try {
            await source.exec("msdb", `EXEC msdb.dbo.sp_delete_job @job_id = '${current}'`);
        } catch (error: any) {
            fail(errText(error));
            vscode.window.showErrorMessage(`Delete failed: ${errText(error)}`);
            return;
        }
        vscode.window.showInformationMessage(`Job "${name}" deleted.`);
        onSaved();
        panel.dispose();
    };

    panel.webview.onDidReceiveMessage(async (m: any) => {
        switch (m?.type) {
            case "ready": await loadAndPost(); break;
            case "save": await save(m.model); break;
            case "delete": await remove(); break;
            case "close": {
                if (m.dirty) {
                    const c = await vscode.window.showWarningMessage("Discard the unsaved changes?", { modal: true }, "Discard");
                    if (c !== "Discard") { return; }
                }
                panel.dispose();
                break;
            }
            case "copy":
                await vscode.env.clipboard.writeText(String(m.text ?? ""));
                copiedNotice("Command copied");
                break;
            case "openSql": {
                // The command in a SQL tab, ready to run: a comment with the job and the step, the database and the command.
                const sep = source.batchSeparator();
                const text = `-- ${oneLine(m.jobName)} | ${oneLine(m.stepName)}\n\nUSE [${String(m.db || "master").replace(/]/g, "]]")}]\n${sep}\n\n${String(m.command ?? "")}\n${sep}\n`;
                const doc = await vscode.workspace.openTextDocument({ content: text, language: "sql" });
                await vscode.window.showTextDocument(doc);
                break;
            }
        }
    });
}

// ---------------------------------------------------------------------------
// Webview (HTML + CSS + JS). Colors come from the VS Code theme variables.
// NOTE: the CSS/JS below are plain strings: no backticks, no dollar-brace and no backslashes inside them.
// NOTE: the CSP blocks style="" attributes in the HTML: use classes there. Setting element.style from JS is fine.
// ---------------------------------------------------------------------------

const BODY = `
<div class="top">
  <div>
    <h1 id="title">Job</h1>
    <div class="sub" id="sub"></div>
  </div>
  <div class="actions">
    <span class="dirty" id="dirty"></span>
    <button class="btn-primary" id="save">Save Changes</button>
    <button class="btn-danger hidden" id="delete">Delete Job</button>
    <button class="btn-ghost" id="close">Close</button>
  </div>
</div>
<div class="tabs" id="tabs"></div>
<div id="msg" class="msg"></div>
<div id="view"></div>
<div id="popup"></div>`;

const CSS = `
body { font-family: var(--vscode-font-family); font-size: calc(var(--vscode-font-size) + 1.5px); color: var(--vscode-foreground); background: var(--vscode-editor-background); margin: 0; padding: 28px 36px 64px; }
h1 { font-size: 1.9em; font-weight: 600; letter-spacing: -0.01em; margin: 0 0 4px; }
.sub { color: var(--vscode-descriptionForeground); }
.hidden { display: none !important; }
.top { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 18px; }
.actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dirty { color: var(--vscode-charts-yellow, #cca700); font-size: 0.9em; }
button { font: inherit; }
.btn-primary { padding: 9px 20px; font-weight: 600; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: none; border-radius: 6px; cursor: pointer; }
.btn-primary:hover:enabled { background: var(--vscode-button-hoverBackground); }
.btn-ghost { padding: 9px 16px; color: var(--vscode-foreground); background: none; border: 1px solid var(--vscode-panel-border); border-radius: 6px; cursor: pointer; }
.btn-ghost:hover:enabled { background: var(--vscode-list-hoverBackground); }
.btn-danger { padding: 9px 16px; font-weight: 600; color: var(--vscode-charts-red, #f14c4c); background: none; border: 1px solid var(--vscode-charts-red, #f14c4c); border-radius: 6px; cursor: pointer; }
.btn-danger:hover:enabled { background: color-mix(in srgb, var(--vscode-charts-red, #f14c4c) 14%, transparent); }
button:disabled { opacity: 0.5; cursor: default; }
.btn-small { padding: 4px 10px; font-size: 0.85em; }
.btn-ghost.block { width: 100%; margin-top: 8px; }
.tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--vscode-panel-border); margin-bottom: 18px; }
.tab { padding: 10px 18px; color: var(--vscode-descriptionForeground); background: none; border: none; border-bottom: 2px solid transparent; cursor: pointer; }
.tab:hover { color: var(--vscode-foreground); }
.tab.on { color: var(--vscode-foreground); font-weight: 600; border-bottom-color: var(--vscode-focusBorder); }
.tab .n { margin-left: 6px; padding: 1px 8px; font-size: 0.8em; border-radius: 999px; background: color-mix(in srgb, var(--vscode-foreground) 12%, transparent); }
.msg { margin-bottom: 14px; }
.msg.err, .msg.info { padding: 12px 16px; border-radius: 8px; }
.msg.err { color: var(--vscode-errorForeground, #f14c4c); background: color-mix(in srgb, var(--vscode-errorForeground, #f14c4c) 10%, transparent); }
.msg.info { color: var(--vscode-charts-blue, #3794ff); background: color-mix(in srgb, var(--vscode-charts-blue, #3794ff) 10%, transparent); }
.panel { max-width: 980px; padding: 22px 24px; border: 1px solid var(--vscode-panel-border); border-radius: 12px; background: color-mix(in srgb, var(--vscode-editor-foreground) 2%, var(--vscode-editor-background)); }
.grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 20px 28px; }
.f { display: flex; flex-direction: column; gap: 7px; min-width: 0; }
.f.wide { grid-column: 1 / -1; }
.f > label, .lbl { font-size: 0.78em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em; color: var(--vscode-descriptionForeground); }
.f input[type=text], .f input[type=number], .f input[type=date], .f input[type=time], .f select, .f textarea { font: inherit; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); border-radius: 6px; padding: 10px 12px; box-sizing: border-box; width: 100%; }
.f select { background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); }
.f input:focus, .f select:focus, .f textarea:focus { outline: 1px solid var(--vscode-focusBorder); }
.f textarea { resize: vertical; }
.f textarea.code { font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size); line-height: 1.55; min-height: 280px; white-space: pre; overflow: auto; tab-size: 4; padding: 14px 16px; color: var(--vscode-textPreformat-foreground, var(--vscode-editor-foreground)); background: var(--vscode-textCodeBlock-background, var(--vscode-editor-background)); border: 1px solid var(--vscode-panel-border); border-left: 3px solid var(--vscode-focusBorder); }
.cmdhead { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.cmdtools { display: flex; gap: 8px; }
.chk { display: flex; align-items: center; gap: 10px; cursor: pointer; padding: 8px 0; }
.chk input { width: 18px; height: 18px; }
.days { display: flex; flex-wrap: wrap; gap: 8px 16px; }
.split { display: grid; grid-template-columns: 300px 1fr; gap: 20px; align-items: start; }
@media (max-width: 860px) { .split { grid-template-columns: 1fr; } }
.side .item { display: flex; align-items: center; gap: 10px; padding: 11px 12px; margin-bottom: 6px; border: 1px solid var(--vscode-panel-border); border-radius: 8px; cursor: pointer; }
.side .item:hover { background: var(--vscode-list-hoverBackground); }
.side .item.sel { border-color: var(--vscode-focusBorder); background: color-mix(in srgb, var(--vscode-focusBorder) 14%, transparent); }
.side .item.off { border-color: color-mix(in srgb, var(--vscode-errorForeground, #f14c4c) 45%, transparent); background: color-mix(in srgb, var(--vscode-errorForeground, #f14c4c) 10%, transparent); }
.pill-off { margin-left: 8px; padding: 1px 8px; font-size: 0.78em; font-weight: 600; color: var(--vscode-errorForeground, #f14c4c); background: color-mix(in srgb, var(--vscode-errorForeground, #f14c4c) 10%, transparent); border: 1px solid color-mix(in srgb, var(--vscode-errorForeground, #f14c4c) 45%, transparent); border-radius: 999px; }
.side .item.start .num { background: var(--vscode-charts-green, #73c991); color: var(--vscode-editor-background); }
.side .num { flex: 0 0 26px; height: 26px; display: flex; align-items: center; justify-content: center; font-size: 0.85em; font-weight: 600; border-radius: 50%; background: color-mix(in srgb, var(--vscode-foreground) 14%, transparent); }
.side .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.side .tp { font-size: 0.8em; color: var(--vscode-descriptionForeground); }
.side .desc { display: block; font-size: 0.82em; color: var(--vscode-descriptionForeground); white-space: normal; }
.side .nm2 { flex: 1; min-width: 0; }
.mainform { padding: 22px 24px; border: 1px solid var(--vscode-panel-border); border-radius: 12px; background: color-mix(in srgb, var(--vscode-editor-foreground) 2%, var(--vscode-editor-background)); }
.mainform .grid2 { margin-bottom: 20px; }
.sect { margin: 26px 0 16px; padding-bottom: 8px; font-size: 0.85em; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--vscode-foreground); border-bottom: 1px solid var(--vscode-panel-border); }
.panel > .sect:first-child, .mainform > .sect:first-child { margin-top: 0; }
.formbar { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 16px 22px; margin-top: 24px; padding-top: 18px; border-top: 1px solid var(--vscode-panel-border); }
.formbar .grow { flex: 1; }
.formbar .grp { display: flex; flex-direction: column; gap: 7px; }
.formbar select { font: inherit; padding: 9px 12px; min-width: 200px; color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); border-radius: 6px; }
.arrows { display: flex; gap: 6px; }
.arrows button { width: 40px; padding: 8px 0; font-size: 1em; }
.empty { padding: 24px; color: var(--vscode-descriptionForeground); }
.note { margin-top: 14px; color: var(--vscode-descriptionForeground); font-size: 0.9em; }
#popup { display: none; position: absolute; z-index: 20; max-height: 260px; overflow-y: auto; border-radius: 6px; color: var(--vscode-foreground); background: var(--vscode-editorWidget-background); border: 1px solid var(--vscode-focusBorder); box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35); }
#popup.show { display: block; }
#popup .opt { padding: 8px 12px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#popup .opt.on, #popup .opt:hover { background: var(--vscode-list-activeSelectionBackground, var(--vscode-list-hoverBackground)); color: var(--vscode-list-activeSelectionForeground, var(--vscode-foreground)); }
#popup .opt.none { cursor: default; color: var(--vscode-descriptionForeground); }
`;

const SCRIPT = `
(function () {
  var vscode = acquireVsCodeApi();
  var data = null, lists = { owners: [], dbs: [], cats: [], ops: [] };
  var mode = 'edit', duplicatedFrom = '', tab = 'general', selStep = -1, selSched = -1, dirty = false, saving = false, first = true, seq = 0;
  var DAYS = [[1, 'Sun'], [2, 'Mon'], [4, 'Tue'], [8, 'Wed'], [16, 'Thu'], [32, 'Fri'], [64, 'Sat']];
  var ORD = { 1: 'first', 2: 'second', 4: 'third', 8: 'fourth', 16: 'last' };
  var RELDAY = { 1: 'Sunday', 2: 'Monday', 3: 'Tuesday', 4: 'Wednesday', 5: 'Thursday', 6: 'Friday', 7: 'Saturday', 8: 'day', 9: 'weekday', 10: 'weekend day' };
  var SUBS = ['TSQL', 'CmdExec', 'PowerShell'];
  var ACTIONS = [['3', 'Go to the next step'], ['1', 'Quit the job reporting success'], ['2', 'Quit the job reporting failure'], ['4', 'Go to step...']];
  var KINDS = [['recurring', 'Recurring'], ['once', 'One time'], ['agent', 'Start automatically when SQL Server Agent starts'], ['idle', 'Start whenever the CPUs become idle']];
  var FREQS = [['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']];
  var UNITS = [['hours', 'Hours'], ['minutes', 'Minutes'], ['seconds', 'Seconds']];
  var NOTIFY = [[0, 'Never'], [2, 'When the job fails'], [1, 'When the job succeeds'], [3, 'When the job completes']];
  var cur = null;

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function today() {
    var d = new Date();
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function newKey() { seq++; return 'n' + seq; }

  // ---- field helpers: every field is bound to the model with data-o (job, step, sched) and data-k ----
  function opts(list, curv) {
    return list.map(function (o) {
      var v = Array.isArray(o) ? o[0] : o, t = Array.isArray(o) ? o[1] : o;
      return '<option value="' + esc(v) + '"' + (String(v) === String(curv) ? ' selected' : '') + '>' + esc(t) + '</option>';
    }).join('');
  }
  function txt(o, k, v) { return '<input type="text" data-o="' + o + '" data-k="' + k + '" value="' + esc(v) + '">'; }
  function nbr(o, k, v, min) { return '<input type="number" data-ty="num" data-o="' + o + '" data-k="' + k + '" value="' + esc(v) + '" min="' + min + '">'; }
  function sel(o, k, v, list, ty) { return '<select data-o="' + o + '" data-k="' + k + '"' + (ty ? ' data-ty="' + ty + '"' : '') + '>' + opts(list, v) + '</select>'; }
  function chk(o, k, v, text) { return '<label class="chk"><input type="checkbox" data-o="' + o + '" data-k="' + k + '"' + (v ? ' checked' : '') + '> ' + text + '</label>'; }
  function cmb(o, k, v, list) { return '<input type="text" class="combo" data-list="' + list + '" data-o="' + o + '" data-k="' + k + '" value="' + esc(v) + '" autocomplete="off" placeholder="Search and select...">'; }
  function tim(o, k, v) { return '<input type="time" step="1" data-o="' + o + '" data-k="' + k + '" value="' + esc(v) + '">'; }
  function dat(o, k, v) { return '<input type="date" data-o="' + o + '" data-k="' + k + '" value="' + esc(v) + '">'; }
  function f(label, html, cls) { return '<div class="f ' + (cls || '') + '"><label>' + label + '</label>' + html + '</div>'; }

  function target(o) {
    if (o === 'job') { return data.job; }
    return o === 'step' ? data.steps[selStep] : data.schedules[selSched];
  }
  function markDirty() { dirty = true; el('dirty').textContent = '● Unsaved Changes'; }
  function show(cls, on) {
    var list = document.querySelectorAll('.' + cls), i;
    for (i = 0; i < list.length; i++) { list[i].classList.toggle('hidden', !on); }
  }
  function info(text, err) { el('msg').className = text ? (err ? 'msg err' : 'msg info') : 'msg'; el('msg').textContent = text || ''; }
  function setSaving(on) {
    saving = on;
    el('save').disabled = on;
    el('delete').disabled = on;
    el('save').textContent = on ? (mode === 'new' ? 'Creating...' : 'Saving...') : (mode === 'new' ? 'Create Job' : 'Save Changes');
  }

  // ---- general ----
  function renderGeneral() {
    var j = data.job;
    var note = '';
    if (duplicatedFrom) {
      note = '<div class="note">Schedules are created as brand-new independent copies—modifying them will never affect the original job or any other job.</div>';
    } else if (mode === 'new') {
      note = '<div class="note">Next: add at least one step in the Steps tab, and optionally a schedule.</div>';
    }
    return '<div class="panel"><div class="grid2">' +
      f('Name', txt('job', 'name', j.name)) +
      f('Owner', cmb('job', 'owner', j.owner, 'owners')) +
      f('Category', cmb('job', 'category', j.category, 'cats')) +
      f('Status', chk('job', 'enabled', j.enabled, 'Enabled')) +
      f('Description', '<textarea rows="6" data-o="job" data-k="description" maxlength="512">' + esc(j.description) + '</textarea>', 'wide') +
      '</div>' + note + '</div>';
  }

  // ---- notifications ----
  function renderNotifications() {
    var j = data.job;
    return '<div class="panel"><div class="sect">Email</div><div class="grid2">' +
      f('When', sel('job', 'emailLevel', j.emailLevel, NOTIFY, 'num')) +
      f('Operator', cmb('job', 'emailOperator', j.emailOperator, 'ops'), 'f-eop') + '</div>' +
      '<div class="note">Needs an operator with an email address, and Database Mail configured on the server. Operators are created in SSMS (SQL Server Agent, Operators).</div>' +
      '<div class="sect">Windows Event Log</div><div class="grid2">' + f('Write to the event log', sel('job', 'eventLevel', j.eventLevel, NOTIFY, 'num')) + '</div>' +
      '<div class="sect">Automatically Delete Job</div><div class="grid2">' + f('Delete the job', sel('job', 'deleteLevel', j.deleteLevel, NOTIFY, 'num')) + '</div></div>';
  }

  // ---- steps ----
  function stepOptions() { return data.steps.map(function (s, i) { return [s.key, (i + 1) + ' - ' + (s.name || 'Untitled step')]; }); }
  function stepList() {
    if (!data.steps.length) { return '<div class="empty">No steps yet.</div>'; }
    return data.steps.map(function (s, i) {
      return '<div class="item' + (i === selStep ? ' sel' : '') + (s.key === data.job.startKey ? ' start' : '') + '" data-step="' + i + '"><span class="num">' + (i + 1) + '</span><span class="nm">' + esc(s.name || 'Untitled step') + '</span><span class="tp">' + esc(s.subsystem) + '</span></div>';
    }).join('');
  }
  function stepForm(s) {
    var subs = SUBS.indexOf(s.subsystem) < 0 ? SUBS.concat([s.subsystem]) : SUBS;
    var so = stepOptions(), n = data.steps.length;
    return '<div class="mainform"><div class="grid2">' +
      f('Step name', txt('step', 'name', s.name)) +
      f('Type', sel('step', 'subsystem', s.subsystem, subs)) +
      f('Database', cmb('step', 'db', s.db, 'dbs'), 'f-db') +
      '</div><div class="f"><div class="cmdhead"><span class="lbl">Command</span><span class="cmdtools"><button class="btn-ghost btn-small f-sqlbtn" id="opensql">Open in SQL Tab</button><button class="btn-ghost btn-small" id="copycmd">Copy Command</button></span></div>' +
      '<textarea class="code" spellcheck="false" data-o="step" data-k="command">' + esc(s.command) + '</textarea></div>' +
      '<div class="sect">Flow</div><div class="grid2">' +
      f('On success', sel('step', 'onSuccess', s.onSuccess, ACTIONS)) + f('Go to step', sel('step', 'onSuccessTo', s.onSuccessTo, so), 'f-os') +
      f('On failure', sel('step', 'onFail', s.onFail, ACTIONS)) + f('Go to step', sel('step', 'onFailTo', s.onFailTo, so), 'f-of') +
      f('Retry attempts', nbr('step', 'retries', s.retries, 0)) + f('Retry interval (minutes)', nbr('step', 'retryMin', s.retryMin, 0)) +
      '</div><div class="formbar">' +
      '<div class="grp"><span class="lbl">Start Step</span><select data-o="job" data-k="startKey">' + opts(so, data.job.startKey) + '</select></div>' +
      '<div class="grp"><span class="lbl">Move</span><div class="arrows"><button class="btn-ghost" id="mvup" title="Move up"' + (selStep <= 0 ? ' disabled' : '') + '>▲</button><button class="btn-ghost" id="mvdn" title="Move down"' + (selStep >= n - 1 ? ' disabled' : '') + '>▼</button></div></div>' +
      '<span class="grow"></span><button class="btn-ghost" id="dupstep">Duplicate Step</button><button class="btn-danger" id="delstep">Remove Step</button></div></div>';
  }
  function stepVis() {
    var s = data.steps[selStep];
    if (!s) { return; }
    show('f-db', s.subsystem.toUpperCase() === 'TSQL');
    show('f-sqlbtn', s.subsystem.toUpperCase() === 'TSQL');
    show('f-os', s.onSuccess === '4');
    show('f-of', s.onFail === '4');
  }
  // Names of the steps change while typing: refresh the lists that show them without losing the focus.
  function refreshTargets() {
    var so = stepOptions(), lists2 = document.querySelectorAll('select[data-k="onSuccessTo"], select[data-k="onFailTo"], select[data-k="startKey"]'), i;
    for (i = 0; i < lists2.length; i++) {
      var s = lists2[i], k = s.getAttribute('data-k'), curv = k === 'startKey' ? data.job.startKey : data.steps[selStep][k];
      s.innerHTML = opts(so, curv);
    }
  }
  function renderSteps() {
    return '<div class="split"><div class="side"><div id="slist">' + stepList() + '</div><button class="btn-ghost block" id="addstep">+ Add Step</button></div>' +
      '<div id="sform">' + (selStep >= 0 && data.steps[selStep] ? stepForm(data.steps[selStep]) : '<div class="empty">Select a step, or add the first one.</div>') + '</div></div>';
  }

  // Keeps the flow valid after adding, removing, moving or duplicating steps. Returns what it changed.
  function fixFlow() {
    var n = data.steps.length, notes = [], keys = {};
    data.steps.forEach(function (s) { keys[s.key] = true; });
    data.steps.forEach(function (s, i) {
      var last = i === n - 1;
      if (s.onSuccess === '4' && !keys[s.onSuccessTo]) { s.onSuccess = last ? '1' : '3'; s.onSuccessTo = ''; notes.push('Step ' + (i + 1) + ' lost the step it went to on success.'); }
      if (s.onFail === '4' && !keys[s.onFailTo]) { s.onFail = '2'; s.onFailTo = ''; notes.push('Step ' + (i + 1) + ' lost the step it went to on failure.'); }
      if (last && s.onSuccess === '3') { s.onSuccess = '1'; notes.push('Step ' + (i + 1) + ' is now the last step: on success it quits the job reporting success.'); }
      if (last && s.onFail === '3') { s.onFail = '2'; notes.push('Step ' + (i + 1) + ' is now the last step: on failure it quits the job reporting failure.'); }
    });
    if (n && !keys[data.job.startKey]) { data.job.startKey = data.steps[0].key; }
    return notes;
  }

  function addStep() {
    var n = data.steps.length, prevStep = data.steps[n - 1], notes = [];
    if (prevStep && prevStep.onSuccess === '1') { prevStep.onSuccess = '3'; notes.push('Step ' + n + ' now goes to the next step on success, so the new step runs after it.'); }
    var s = { id: null, key: newKey(), name: 'Step ' + (n + 1), subsystem: 'TSQL', db: 'master', command: '', onSuccess: '3', onSuccessTo: '', onFail: '2', onFailTo: '', retries: 0, retryMin: 0, extra: { out: '', user: '', flags: 0, ok: 0, proxy: '' } };
    data.steps.push(s);
    if (data.steps.length === 1) { data.job.startKey = s.key; }
    selStep = n;
    notes = notes.concat(fixFlow());
    markDirty(); info(notes.join(' ')); render();
  }

  // The copy goes right after the original. The success path becomes original -> copy -> what the original did on success,
  // and the failure path of both is what the original did on failure, so nothing changes for the steps around them.
  function duplicateStep() {
    var i = selStep, s = data.steps[i];
    if (!s) { return; }
    var c = JSON.parse(JSON.stringify(s)), next = data.steps[i + 1];
    c.id = null; c.key = newKey(); c.name = s.name + ' - Copy';
    s.onSuccess = '3'; s.onSuccessTo = '';
    if (c.onFail === '3') {
      if (next) { s.onFail = '4'; s.onFailTo = next.key; } else { s.onFail = '2'; s.onFailTo = ''; c.onFail = '2'; }
    }
    data.steps.splice(i + 1, 0, c);
    selStep = i + 1;
    var notes = ['Step ' + (i + 1) + ' now continues to its copy (step ' + (i + 2) + '), and the copy keeps the original flow.'].concat(fixFlow());
    markDirty(); info(notes.join(' ')); render();
  }
  function removeStep() {
    data.steps.splice(selStep, 1);
    selStep = data.steps.length ? Math.min(selStep, data.steps.length - 1) : -1;
    var notes = fixFlow();
    markDirty(); info(notes.join(' ')); render();
  }
  function moveStep(d) {
    var j = selStep + d;
    if (j < 0 || j >= data.steps.length) { return; }
    var t = data.steps[selStep]; data.steps[selStep] = data.steps[j]; data.steps[j] = t;
    selStep = j;
    var notes = fixFlow();
    markDirty(); info(notes.join(' ')); render();
  }

  // ---- schedules ----
  function describe(s) {
    if (s.kind === 'agent') { return 'Starts when SQL Server Agent starts'; }
    if (s.kind === 'idle') { return 'Starts when the CPUs become idle'; }
    if (s.kind === 'once') { return 'Once on ' + s.onceDate + ' at ' + s.onceTime; }
    var when, every = Number(s.every) || 1;
    if (s.freq === 'daily') { when = every <= 1 ? 'Every day' : 'Every ' + every + ' days'; }
    else if (s.freq === 'weekly') {
      var names = DAYS.filter(function (d) { return (Number(s.days) & d[0]) !== 0; }).map(function (d) { return d[1]; }).join(', ');
      when = (every <= 1 ? 'Every week' : 'Every ' + every + ' weeks') + ' on ' + (names || 'no day');
    } else if (s.monthMode === 'day') {
      when = 'Day ' + s.monthDay + ' of ' + (every <= 1 ? 'every month' : 'every ' + every + ' months');
    } else {
      when = 'The ' + (ORD[s.relOrd] || '') + ' ' + (RELDAY[s.relDay] || '') + ' of ' + (every <= 1 ? 'every month' : 'every ' + every + ' months');
    }
    var at = s.subMode === 'every' ? 'every ' + s.subEvery + ' ' + s.subUnit + ' between ' + s.startTime + ' and ' + s.endTime : 'at ' + s.atTime;
    return when + ', ' + at;
  }
  function schedList() {
    if (!data.schedules.length) { return '<div class="empty">No schedules yet.</div>'; }
    return data.schedules.map(function (s, i) {
      return '<div class="item' + (i === selSched ? ' sel' : '') + (s.enabled ? '' : ' off') + '" data-sched="' + i + '"><span class="nm2"><span class="nm">' + esc(s.name || 'Untitled schedule') + (s.enabled ? '' : '<span class="pill-off">Disabled</span>') + '</span><span class="desc">' + esc(describe(s)) + '</span></span></div>';
    }).join('');
  }
  function schedForm(s) {
    var days = DAYS.map(function (d) {
      return '<label class="chk"><input type="checkbox" data-bit="' + d[0] + '"' + ((Number(s.days) & d[0]) ? ' checked' : '') + '> ' + d[1] + '</label>';
    }).join('');
    var ords = [[1, 'first'], [2, 'second'], [4, 'third'], [8, 'fourth'], [16, 'last']];
    var rdays = [[1, 'Sunday'], [2, 'Monday'], [3, 'Tuesday'], [4, 'Wednesday'], [5, 'Thursday'], [6, 'Friday'], [7, 'Saturday'], [8, 'day'], [9, 'weekday'], [10, 'weekend day']];
    return '<div class="mainform"><div class="grid2">' + f('Name', txt('sched', 'name', s.name)) + f('Status', chk('sched', 'enabled', s.enabled, 'Enabled')) +
      f('Schedule type', sel('sched', 'kind', s.kind, KINDS), 'wide') + '</div>' +
      '<div class="g-once"><div class="sect">One Time</div><div class="grid2">' + f('Date', dat('sched', 'onceDate', s.onceDate)) + f('Time', tim('sched', 'onceTime', s.onceTime)) + '</div></div>' +
      '<div class="g-rec"><div class="sect">Frequency</div><div class="grid2">' + f('Occurs', sel('sched', 'freq', s.freq, FREQS)) + '</div>' +
      '<div class="g-daily"><div class="grid2">' + f('Recurs every (days)', nbr('sched', 'every', s.every, 1)) + '</div></div>' +
      '<div class="g-weekly"><div class="grid2">' + f('Recurs every (weeks)', nbr('sched', 'every', s.every, 1)) + '</div>' + f('On', '<div class="days">' + days + '</div>') + '</div>' +
      '<div class="g-monthly"><div class="grid2">' + f('Monthly mode', sel('sched', 'monthMode', s.monthMode, [['day', 'On a day of the month'], ['relative', 'On the nth weekday of the month']])) +
      f('Of every (months)', nbr('sched', 'every', s.every, 1)) + '</div>' +
      '<div class="g-mday"><div class="grid2">' + f('Day of the month', nbr('sched', 'monthDay', s.monthDay, 1)) + '</div></div>' +
      '<div class="g-mrel"><div class="grid2">' + f('The', sel('sched', 'relOrd', s.relOrd, ords, 'num')) + f('Day', sel('sched', 'relDay', s.relDay, rdays, 'num')) + '</div></div></div>' +
      '<div class="sect">Daily Frequency</div><div class="grid2">' + f('Occurs', sel('sched', 'subMode', s.subMode, [['once', 'Once a day'], ['every', 'Repeats during the day']])) + '</div>' +
      '<div class="g-subonce"><div class="grid2">' + f('At', tim('sched', 'atTime', s.atTime)) + '</div></div>' +
      '<div class="g-subevery"><div class="grid2">' + f('Every', nbr('sched', 'subEvery', s.subEvery, 1)) + f('Unit', sel('sched', 'subUnit', s.subUnit, UNITS)) +
      f('Starting at', tim('sched', 'startTime', s.startTime)) + f('Ending at', tim('sched', 'endTime', s.endTime)) + '</div></div>' +
      '<div class="sect">Duration</div><div class="grid2">' + f('Start date', dat('sched', 'startDate', s.startDate)) + f('End', chk('sched', 'hasEnd', s.hasEnd, 'Has an end date')) + '</div>' +
      '<div class="g-end"><div class="grid2">' + f('End date', dat('sched', 'endDate', s.endDate)) + '</div></div></div>' +
      '<div class="formbar"><span class="grow"></span><button class="btn-danger" id="delsched">Remove Schedule</button></div></div>';
  }
  function schedVis() {
    var s = data.schedules[selSched];
    if (!s) { return; }
    show('g-once', s.kind === 'once');
    show('g-rec', s.kind === 'recurring');
    show('g-daily', s.freq === 'daily');
    show('g-weekly', s.freq === 'weekly');
    show('g-monthly', s.freq === 'monthly');
    show('g-mday', s.monthMode === 'day');
    show('g-mrel', s.monthMode === 'relative');
    show('g-subonce', s.subMode === 'once');
    show('g-subevery', s.subMode === 'every');
    show('g-end', !!s.hasEnd);
  }
  function renderScheds() {
    return '<div class="split"><div class="side"><div id="clist">' + schedList() + '</div><button class="btn-ghost block" id="addsched">+ Add Schedule</button></div>' +
      '<div id="cform">' + (selSched >= 0 && data.schedules[selSched] ? schedForm(data.schedules[selSched]) : '<div class="empty">Select a schedule, or add one.</div>') + '</div></div>';
  }

  // ---- page ----
  function renderTabs() {
    function t(k, text, n) { return '<button class="tab' + (tab === k ? ' on' : '') + '" data-tab="' + k + '">' + text + (n == null ? '' : '<span class="n">' + n + '</span>') + '</button>'; }
    el('tabs').innerHTML = t('general', 'General') + t('steps', 'Steps', data.steps.length) + t('schedules', 'Schedules', data.schedules.length) + t('notifications', 'Notifications');
  }
  function render() {
    if (!data) { return; }
    renderTabs();
    el('title').textContent = data.job.name || (mode === 'new' ? 'New Job' : 'Job');
    el('sub').textContent = duplicatedFrom
      ? 'Duplicating "' + duplicatedFrom + '". Review and edit any fields, steps, schedules or notifications before creating the new job.'
      : (mode === 'new' ? 'Fill in the data, add the steps and the schedules, then save.' : 'Changes are applied to the server, all together, when you press Save Changes.');
    el('delete').classList.toggle('hidden', mode === 'new');
    var v = tab === 'general' ? renderGeneral() : (tab === 'steps' ? renderSteps() : (tab === 'schedules' ? renderScheds() : renderNotifications()));
    el('view').innerHTML = v;
    if (tab === 'steps') { stepVis(); }
    if (tab === 'schedules') { schedVis(); }
    if (tab === 'notifications') { show('f-eop', Number(data.job.emailLevel) > 0); }
  }

  // ---- searchable drop-downs (owner, category, database, operator) ----
  function modelValue(inp) { var o = target(inp.getAttribute('data-o')); return o ? String(o[inp.getAttribute('data-k')] || '') : ''; }
  function showPopup(inp, filter) {
    var all = lists[inp.getAttribute('data-list')] || [], q = (filter || '').toLowerCase();
    var items = all.filter(function (x) { return !q || x.toLowerCase().indexOf(q) >= 0; }).slice(0, 300);
    var idx = q ? 0 : Math.max(0, items.indexOf(modelValue(inp)));
    cur = { input: inp, items: items, idx: items.length ? idx : -1 };
    var p = el('popup'), r = inp.getBoundingClientRect();
    p.innerHTML = items.length ? items.map(function (x, i) { return '<div class="opt' + (i === cur.idx ? ' on' : '') + '" data-i="' + i + '">' + esc(x) + '</div>'; }).join('') : '<div class="opt none">No matches</div>';
    p.style.left = (r.left + window.pageXOffset) + 'px';
    p.style.top = (r.bottom + window.pageYOffset + 2) + 'px';
    p.style.width = r.width + 'px';
    p.className = 'show';
    var on = p.querySelector('.opt.on');
    if (on) { on.scrollIntoView({ block: 'nearest' }); }
  }
  function hidePopup() { el('popup').className = ''; cur = null; }
  function pick(i) {
    if (!cur || i < 0 || i >= cur.items.length) { return; }
    var inp = cur.input;
    inp.value = cur.items[i];
    setField(inp, cur.items[i]);
    hidePopup();
    inp.blur();
  }
  function moveIdx(d) {
    if (!cur || !cur.items.length) { return; }
    cur.idx = (cur.idx + d + cur.items.length) % cur.items.length;
    var rows = el('popup').querySelectorAll('.opt'), i;
    for (i = 0; i < rows.length; i++) { rows[i].classList.toggle('on', i === cur.idx); }
    if (rows[cur.idx]) { rows[cur.idx].scrollIntoView({ block: 'nearest' }); }
  }

  // ---- model updates ----
  function setField(inp, value) {
    var o = inp.getAttribute('data-o'), k = inp.getAttribute('data-k'), obj = target(o);
    if (!obj) { return; }
    obj[k] = value;
    markDirty();
    // The same field can appear in several groups (recurs every...): keep them equal.
    var same = document.querySelectorAll('[data-o="' + o + '"][data-k="' + k + '"]'), i;
    for (i = 0; i < same.length; i++) {
      if (same[i] === inp) { continue; }
      if (same[i].type === 'checkbox') { same[i].checked = !!value; } else { same[i].value = value; }
    }
    if (o === 'job' && k === 'name') { el('title').textContent = value || (mode === 'new' ? 'New Job' : 'Job'); }
    if (o === 'job' && k === 'emailLevel') { show('f-eop', Number(value) > 0); }
    if (o === 'job' && k === 'startKey') { el('slist').innerHTML = stepList(); }
    if (o === 'step') {
      stepVis();
      el('slist').innerHTML = stepList();
      if (k === 'name') { refreshTargets(); }
    }
    if (o === 'sched') { schedVis(); el('clist').innerHTML = schedList(); }
  }

  document.addEventListener('focusin', function (e) {
    var t = e.target;
    if (t.classList && t.classList.contains('combo')) { t.select(); showPopup(t, ''); }
  });
  document.addEventListener('focusout', function (e) {
    var t = e.target;
    if (t.classList && t.classList.contains('combo')) { hidePopup(); t.value = modelValue(t); }
  });
  document.addEventListener('keydown', function (e) {
    var t = e.target;
    if (!(t.classList && t.classList.contains('combo'))) { return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); moveIdx(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveIdx(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (cur) { pick(cur.idx); } }
    else if (e.key === 'Escape') { e.preventDefault(); t.blur(); }
  });
  document.addEventListener('mousedown', function (e) {
    var o = e.target.closest ? e.target.closest('#popup .opt[data-i]') : null;
    if (o) { e.preventDefault(); pick(parseInt(o.getAttribute('data-i'), 10)); }
  });

  function onEdit(e) {
    var t = e.target;
    if (!t.getAttribute) { return; }
    if (t.classList.contains('combo')) { if (e.type === 'input') { showPopup(t, t.value); } return; }
    var bit = t.getAttribute('data-bit');
    if (bit) {
      var s = data.schedules[selSched];
      if (!s) { return; }
      s.days = t.checked ? (Number(s.days) | Number(bit)) : (Number(s.days) & ~Number(bit));
      markDirty();
      el('clist').innerHTML = schedList();
      return;
    }
    if (!t.getAttribute('data-o')) { return; }
    var v;
    if (t.type === 'checkbox') { v = t.checked; }
    else if (t.getAttribute('data-ty') === 'num') { v = t.value === '' ? '' : Number(t.value); }
    else { v = t.value; }
    setField(t, v);
  }
  document.addEventListener('input', onEdit);
  document.addEventListener('change', onEdit);

  document.addEventListener('click', function (e) {
    var t = e.target;
    var tb = t.closest('.tab');
    if (tb) { tab = tb.getAttribute('data-tab'); info(''); render(); return; }
    var si = t.closest('[data-step]');
    if (si) { selStep = parseInt(si.getAttribute('data-step'), 10); render(); return; }
    var ci = t.closest('[data-sched]');
    if (ci) { selSched = parseInt(ci.getAttribute('data-sched'), 10); render(); return; }
    if (t.closest('#addstep')) { addStep(); return; }
    if (t.closest('#dupstep')) { duplicateStep(); return; }
    if (t.closest('#delstep')) { removeStep(); return; }
    if (t.closest('#mvup')) { moveStep(-1); return; }
    if (t.closest('#mvdn')) { moveStep(1); return; }
    if (t.closest('#copycmd')) { vscode.postMessage({ type: 'copy', text: data.steps[selStep].command }); return; }
    if (t.closest('#opensql')) {
      var st = data.steps[selStep];
      vscode.postMessage({ type: 'openSql', jobName: data.job.name || 'New Job', stepName: st.name, db: st.db, command: st.command });
      return;
    }
    if (t.closest('#addsched')) {
      var d = today();
      data.schedules.push({ id: null, name: 'New schedule', enabled: true, kind: 'recurring', freq: 'daily', every: 1, days: 2, monthMode: 'day', monthDay: 1, relOrd: 1, relDay: 1,
        subMode: 'once', subUnit: 'hours', subEvery: 1, atTime: '00:00:00', startTime: '00:00:00', endTime: '23:59:59', startDate: d, hasEnd: false, endDate: d, onceDate: d, onceTime: '00:00:00' });
      selSched = data.schedules.length - 1; markDirty(); render(); return;
    }
    if (t.closest('#delsched')) { data.schedules.splice(selSched, 1); selSched = data.schedules.length ? Math.min(selSched, data.schedules.length - 1) : -1; markDirty(); render(); return; }
  });

  el('save').addEventListener('click', function () { if (data && !saving) { info(''); vscode.postMessage({ type: 'save', model: data }); } });
  el('delete').addEventListener('click', function () { if (!saving) { vscode.postMessage({ type: 'delete' }); } });
  el('close').addEventListener('click', function () { vscode.postMessage({ type: 'close', dirty: dirty }); });

  window.addEventListener('message', function (e) {
    var m = e.data;
    if (m.type === 'data') {
      data = m.data; lists = m.lists || lists; mode = m.mode; duplicatedFrom = m.duplicatedFrom || ''; dirty = false;
      el('dirty').textContent = '';
      setSaving(false);
      if (first) { tab = 'general'; first = false; }
      if (m.selectStep) {
        var idx = -1;
        data.steps.forEach(function (s, i) { if (s.id === m.selectStep) { idx = i; } });
        if (idx >= 0) { tab = 'steps'; selStep = idx; }
      }
      if (selStep >= data.steps.length) { selStep = data.steps.length - 1; }
      if (selStep < 0 && data.steps.length) { selStep = 0; }
      if (selSched >= data.schedules.length) { selSched = data.schedules.length - 1; }
      if (selSched < 0 && data.schedules.length) { selSched = 0; }
      render();
    } else if (m.type === 'selectStep') {
      if (!data) { return; }
      data.steps.forEach(function (s, i) { if (s.id === m.stepId) { tab = 'steps'; selStep = i; } });
      render();
    } else if (m.type === 'selectGeneral') {
      if (!data) { return; }
      tab = 'general';
      render();
    } else if (m.type === 'saving') {
      setSaving(m.on);
    } else if (m.type === 'info') {
      setSaving(false);
      info(m.message, false);
    } else if (m.type === 'error') {
      setSaving(false);
      info(m.message, true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  vscode.postMessage({ type: 'ready' });
})();
`;

function getHtml(nonce: string): string {
    const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style nonce="${nonce}">${CSS}</style>
</head>
<body>${BODY}
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}
