import * as vscode from "vscode";
import * as sql from "mssql";
import { execFile } from "child_process";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { randomBytes } from "crypto";
import { showJobsPanel, replaceJobsSource } from "./jobsPanel";
import type { JobsSource } from "./jobsPanel";
import { showActivityPanel, replaceActivitySource } from "./activityPanel";
import type { ActivitySource } from "./activityPanel";
import { registerJobStepEditor, openJobEditor } from "./jobEditor";
import { showExplorerPanel, replaceExplorerSource } from "./scriptExplorer";
import type { ExplorerConn, ExplorerSource } from "./scriptExplorer";
import { initPanelIcons } from "./panelIcons";

// ---------------------------------------------------------------------------
// Types & state (shared by the Generator and the Compare features)
// ---------------------------------------------------------------------------

interface DbObject extends vscode.QuickPickItem {
    name: string;
    type: string;
}

let extCtx: vscode.ExtensionContext;
let connectionDetails: any = null;
let objectList: DbObject[] = [];
let loadingMessage: vscode.Disposable | null = null;
let statusBarItem: vscode.StatusBarItem | null = null;

// Global map to store diff document contents.
const diffDocuments: { [uri: string]: string } = {};

class DiffContentProvider implements vscode.TextDocumentContentProvider {
    onDidChange?: vscode.Event<vscode.Uri> | undefined;
    provideTextDocumentContent(uri: vscode.Uri): string {
        return diffDocuments[uri.toString()] || "";
    }
}
const diffProvider = new DiffContentProvider();

// Own URI scheme, different from the one used by the old SQL Script Compare extension,
// so both can be installed at the same time without a "scheme already registered" error.
const DIFF_SCHEME = "sqlscripttoolkit-diff";

// Old standalone extensions this toolkit replaces (and the refresh command each one owns).
const LEGACY_EXTENSIONS: { extensionId: string; refreshCommand: string; name: string }[] = [
    { extensionId: "JohanselSantos.sql-script-generator", refreshCommand: "sqlScriptGenerator.refresh", name: "SQL Script Generator" },
    { extensionId: "johanselsantos.sql-script-compare", refreshCommand: "sqlScriptCompare.refresh", name: "SQL Script Compare" },
];

// Settings are read at call time so changes apply without reloading the window.
const toolCfg = () => vscode.workspace.getConfiguration("sqlScriptToolkit");
const defaultPort = () => toolCfg().get<number>("defaultPort", 1433);
// Time to wait for the connection (fixed); the query timeout is configurable (sqlScriptToolkit.requestTimeout).
const CONNECTION_TIMEOUT_SEC = 30;
const requestTimeoutSec = () => Math.min(65534, Math.max(0, toolCfg().get<number>("requestTimeout", 60)));
// Batch separator written after USE [db] and at the end of generated scripts.
const batchSeparator = () => {
    const v = (toolCfg().get<string>("batchSeparator", "GO") ?? "").split(/\r?\n/)[0].trim();
    return v || "GO";
};

async function refreshConnection() {
    vscode.window.showInformationMessage("Refreshing connection...");
    resetConnection();
    try {
        if (!(await ensureConnection())) { return; }

        const action = await vscode.window.showQuickPick(
            [
                { label: "Get Objects", description: "View the script of an object", run: generateFlow },
                { label: "Compare Objects", description: "Compare an object between two databases", run: compareFlow },
            ],
            { placeHolder: "What do you want to do?" }
        );
        if (!action) { return; } // la conexión queda establecida para usarla después

        await action.run();
    } catch (error: any) {
        vscode.window.showErrorMessage(`Error reconnecting: ${error.message ?? error}`);
    }
}

async function showWhatsNew(context: vscode.ExtensionContext) {
  //await context.globalState.update("lastSeenVersion", "1.2.3"); // Solo para probar: simula venir de la 1.2.3
  const current = context.extension.packageJSON.version as string;
  const previous = context.globalState.get<string>("lastSeenVersion");

  if (previous === current) {
    return;
  }
  await context.globalState.update("lastSeenVersion", current);

  if (!previous) {
    // Primera instalación: abrir el README
    await vscode.commands.executeCommand(
      "markdown.showPreview",
      vscode.Uri.joinPath(context.extensionUri, "README.md")
    );
    return;
  }

  // El changelog se abre solo cuando cambia la versión mayor o la menor
  // (1.2.x -> 1.3.0, 1.x -> 2.0.0). Los parches (1.2.2 -> 1.2.3) no abren nada.
  const majorMinor = (v: string): [number, number] => {
    const parts = v.split(".").map(n => parseInt(n, 10));
    return [parts[0] || 0, parts[1] || 0];
  };
  const [prevMajor, prevMinor] = majorMinor(previous);
  const [curMajor, curMinor] = majorMinor(current);
  const isNewer = curMajor > prevMajor || (curMajor === prevMajor && curMinor > prevMinor);
  if (!isNewer) { return; }

  await vscode.commands.executeCommand(
    "markdown.showPreview",
    vscode.Uri.joinPath(context.extensionUri, "CHANGELOG.md")
  );
}

async function askShortcutPreference(context: vscode.ExtensionContext) {
    const KEY = "shortcutPreferenceAsked";
    if (context.globalState.get<boolean>(KEY)) { return; }

    const LEGACY = "Use previous shortcuts";
    const NEW = "Use new shortcuts";
    const choice = await vscode.window.showInformationMessage(
        "SQL Script Toolkit: choose your shortcuts. Previous: Ctrl+T (Get Objects | SQL Script Generator) and Ctrl+K (Compare Objects). " +
        "New: Ctrl+Alt+G and Ctrl+Alt+C, less likely to clash with other shortcuts. " +
        "Refresh Connection (Quick Access) is always Ctrl+Alt+R. You can change this later in the settings.",
        LEGACY,
        NEW
    );
    if (!choice) { return; } // dismissed: ask again next time

    await toolCfg().update("useLegacyShortcuts", choice === LEGACY, vscode.ConfigurationTarget.Global);
    await context.globalState.update(KEY, true);
}

// ---------------------------------------------------------------------------
// Activation
// ---------------------------------------------------------------------------

export async function activate(context: vscode.ExtensionContext) {
    void showWhatsNew(context);
    void askShortcutPreference(context);
    void cleanupOldSqlTempFiles();
    extCtx = context;
    initPanelIcons(context.extensionUri);

    // A registration conflict must never prevent the rest of the extension from working.
    try {
        context.subscriptions.push(
            vscode.workspace.registerTextDocumentContentProvider(DIFF_SCHEME, diffProvider)
        );
    } catch (error: any) {
        console.error(`SQL Script Toolkit: could not register the diff provider: ${error?.message ?? error}`);
    }

    context.subscriptions.push(
        vscode.commands.registerCommand("sqlScriptToolkit.getSQLScript", async () => {
            try {
                await generateFlow();
            } catch (error: any) {
                vscode.window.showErrorMessage(`Error: ${error.message ?? error}`);
            }
        }),

        vscode.commands.registerCommand("sqlScriptToolkit.compareSQLScript", async () => {
            try {
                await compareFlow();
            } catch (error: any) {
                vscode.window.showErrorMessage(`Error: ${error.message ?? error}`);
            }
        }),

        vscode.commands.registerCommand("sqlScriptToolkit.refresh", refreshConnection),

        vscode.commands.registerCommand("sqlScriptToolkit.jobs", async () => {
            try {
                await jobsFlow();
            } catch (error: any) {
                vscode.window.showErrorMessage(`Error: ${error.message ?? error}`);
            }
        }),

        vscode.commands.registerCommand("sqlScriptToolkit.activity", async () => {
            try {
                await activityFlow();
            } catch (error: any) {
                vscode.window.showErrorMessage(`Error: ${error.message ?? error}`);
            }
        }),

        vscode.commands.registerCommand("sqlScriptToolkit.scriptExplorer", async () => {
            try {
                await explorerFlow();
            } catch (error: any) {
                vscode.window.showErrorMessage(`Error: ${error.message ?? error}`);
            }
        })
    );

    // Editor for the command of a job step (Ctrl+S saves it to the server).
    registerJobStepEditor(context);

    // Legacy aliases (kept so custom keybindings from the old extensions still work).
    // If the old extension is installed it owns its command ID: don't touch it, otherwise
    // we would break that extension when it activates after this one.
    for (const legacy of LEGACY_EXTENSIONS) {
        if (vscode.extensions.getExtension(legacy.extensionId)) { continue; }
        try {
            context.subscriptions.push(vscode.commands.registerCommand(legacy.refreshCommand, refreshConnection));
        } catch {
            // already registered by someone else; nothing to do
        }
    }

    void warnAboutLegacyExtensions(context);
}

async function warnAboutLegacyExtensions(context: vscode.ExtensionContext) {
    const KEY = "legacyExtensionsWarningDismissed";
    if (context.globalState.get<boolean>(KEY)) { return; }

    const installed = LEGACY_EXTENSIONS.filter(l => vscode.extensions.getExtension(l.extensionId));
    if (installed.length === 0) { return; }

    const names = installed.map(l => l.name).join(" and ");
    const DONT_SHOW = "Don't show again";
    const choice = await vscode.window.showWarningMessage(
        `SQL Script Toolkit replaces ${names}. Having them installed together can cause duplicated commands and ` +
        `conflicting shortcuts (Ctrl+T / Ctrl+K). We recommend uninstalling the old extension(s).`,
        DONT_SHOW
    );
    if (choice === DONT_SHOW) {
        await context.globalState.update(KEY, true);
    }
}

export function deactivate() {}

// ---------------------------------------------------------------------------
// Data access
//  - SQL Login  -> "mssql" package (tedious), one short-lived pool per call
//  - Integrated -> sqlcmd -E (true Windows Authentication, no user/password)
// ---------------------------------------------------------------------------

const isIntegrated = (d: any) => d.authenticationType === "Integrated";

async function cleanupOldSqlTempFiles(): Promise<void> {
    try {
        const tmpDir = os.tmpdir();
        const entries = await fs.readdir(tmpDir, { withFileTypes: true });
        const maxAgeMs = 3600_000; // keep files newer than 1 hour in case another VS Code window is running a script
        const now = Date.now();
        await Promise.all(entries.map(async e => {
            if (!e.isFile() || !/^sqltk_[0-9a-f]+\.sql$/i.test(e.name)) { return; }
            const fp = path.join(tmpDir, e.name);
            try {
                const st = await fs.stat(fp);
                if (now - st.mtimeMs > maxAgeMs) { await fs.unlink(fp); }
            } catch { /* ignore individual file cleanup errors */ }
        }));
    } catch { /* ignore temp dir read errors */ }
}

function parseServer(d: any): { host: string; port: number } {
    const parts = String(d.server).split(",");
    const port = parts.length > 1 ? parseInt(parts[1], 10) : (parseInt(d.port, 10) || defaultPort());
    return { host: parts[0], port };
}

async function withPool<T>(d: any, database: string, fn: (pool: sql.ConnectionPool) => Promise<T>): Promise<T> {
    const { host, port } = parseServer(d);
    const pool = new sql.ConnectionPool({
        user: d.user,
        password: d.password,
        server: host,
        port,
        database,
        connectionTimeout: CONNECTION_TIMEOUT_SEC * 1000,
        requestTimeout: requestTimeoutSec() * 1000,
        options: { encrypt: true, trustServerCertificate: true },
    });
    await pool.connect();
    try {
        return await fn(pool);
    } finally {
        await pool.close();
    }
}

async function runSqlcmd(d: any, database: string, query: string, mode: "list" | "wide", raw = false, signal?: AbortSignal): Promise<string> {
    if (signal?.aborted) { throw new Error("Cancelled"); }
    const { host, port } = parseServer(d);
    const args = ["-S", `${host},${port}`, "-d", database, "-E", "-b", "-x", "-I", "-f", "65001",
        "-l", String(CONNECTION_TIMEOUT_SEC)];
    if (requestTimeoutSec() > 0) { args.push("-t", String(requestTimeoutSec())); }
    // -W (trim) and -y (unlimited width) are mutually exclusive, and -h -1 can't be combined with -y 0.
    if (mode === "list") {
        args.push("-h", "-1", "-W");
    } else {
        args.push("-y", "0");
    }
    if (toolCfg().get<boolean>("sqlcmdTrustServerCertificate", true)) {
        args.push("-C");
    }
    let tmpFile = "";
    if (raw) {
        // Use a temp file (-i) so scripts starting with "--" or "/*" aren't parsed as sqlcmd flags and large scripts don't hit Windows CLI limits.
        tmpFile = path.join(os.tmpdir(), `sqltk_${randomBytes(8).toString("hex")}.sql`);
        await fs.writeFile(tmpFile, query + "\n", "utf8");
        args.push("-i", tmpFile);
    } else {
        args.push("-Q", "SET NOCOUNT ON; " + query);
    }
    const exe = toolCfg().get<string>("sqlcmdPath", "sqlcmd") || "sqlcmd";

    try {
        return await new Promise<string>((resolve, reject) => {
            const child = execFile(
                exe,
                args,
                { maxBuffer: 512 * 1024 * 1024, windowsHide: true, encoding: "utf8" },
                (err, stdout, stderr) => {
                    signal?.removeEventListener("abort", onAbort);
                    if (signal?.aborted) { reject(new Error("Cancelled")); return; }
                    if (err) {
                        const notFound = (err as any).code === "ENOENT";
                        const msg = notFound
                            ? `sqlcmd not found ("${exe}"). Install it or set sqlScriptToolkit.sqlcmdPath.`
                            : (stdout || "").trim() || (stderr || "").trim() || err.message;
                        reject(new Error(msg));
                    } else {
                        resolve((stdout || "").replace(/^\uFEFF/, ""));
                    }
                }
            );
            const onAbort = () => { try { child.kill(); } catch { /* ignore */ } };
            if (signal) {
                if (signal.aborted) { onAbort(); }
                else { signal.addEventListener("abort", onAbort, { once: true }); }
            }
        });
    } finally {
        if (tmpFile) {
            await fs.unlink(tmpFile).catch(() => { /* ignore cleanup error */ });
        }
    }
}

const sqlLiteral = (s: string) => `N'${s.replace(/'/g, "''")}'`;
const nonEmptyLines = (s: string) => s.split(/\r?\n/).filter(l => l.trim() !== "");

// Solo un login rechazado por el servidor justifica borrar la contraseña guardada.
// Errores de red o timeout NO deben borrarla.
function isAuthError(error: any): boolean {
    const num = error?.originalError?.number ?? error?.number;
    if (num === 18456) { return true; }
    return error?.code === "ELOGIN" && /login failed for user/i.test(String(error?.message ?? ""));
}

async function listDatabases(d: any): Promise<string[]> {
    const q = "SELECT name FROM sys.databases ORDER BY name";
    if (isIntegrated(d)) {
        return nonEmptyLines(await runSqlcmd(d, "master", q, "list")).map(l => l.trim());
    }
    return withPool(d, "master", async pool => {
        const r = await pool.request().query(q);
        return r.recordset.map((x: any) => x.name as string);
    });
}

const OBJECTS_INNER = `
    SELECT ROUTINE_SCHEMA + '.' + ROUTINE_NAME AS name, ROUTINE_TYPE AS type
    FROM INFORMATION_SCHEMA.ROUTINES
    WHERE ROUTINE_TYPE IN ('FUNCTION', 'PROCEDURE')
    UNION
    SELECT TABLE_SCHEMA + '.' + TABLE_NAME AS name, 'VIEW' AS type
    FROM INFORMATION_SCHEMA.VIEWS
    UNION
    SELECT CASE WHEN parent_class = 1 THEN OBJECT_SCHEMA_NAME(object_id) + '.' + name ELSE name END AS name, 'TRIGGER' AS type
    FROM sys.triggers
    UNION
    SELECT SCHEMA_NAME(schema_id) + '.' + name AS name, 'TABLE' AS type
    FROM sys.tables
    UNION
    SELECT SCHEMA_NAME(schema_id) + '.' + name AS name, 'SYNONYM' AS type
    FROM sys.synonyms
    UNION
    SELECT SCHEMA_NAME(schema_id) + '.' + name AS name, 'SEQUENCE' AS type
    FROM sys.objects
    WHERE type = 'SO'
    UNION
    SELECT SCHEMA_NAME(schema_id) + '.' + name AS name, 'TYPE' AS type
    FROM sys.types
    WHERE is_user_defined = 1
    UNION
    SELECT name, 'ASSEMBLY' AS type
    FROM sys.assemblies
    WHERE is_user_defined = 1`;

async function listObjects(d: any): Promise<DbObject[]> {
    let rows: { name: string; type: string }[];
    if (isIntegrated(d)) {
        const q = `SELECT CAST(name AS NVARCHAR(256)) + CHAR(9) + CAST(type AS NVARCHAR(20)) FROM (${OBJECTS_INNER}) t ORDER BY name`;
        const out = await runSqlcmd(d, d.database, q, "list");
        rows = nonEmptyLines(out).map(l => {
            const [name, type] = l.split("\t");
            return { name: name.trim(), type: (type ?? "").trim() };
        });
    } else {
        rows = await withPool(d, d.database, async pool => {
            const r = await pool.request().query(`SELECT name, type FROM (${OBJECTS_INNER}) t ORDER BY name`);
            return r.recordset as { name: string; type: string }[];
        });
    }
    return rows.map(r => ({ label: r.name, description: r.type, name: r.name, type: r.type }));
}

// Marks where a batch separator goes in the table script (replaced by the configured separator).
const TABLE_BATCH_MARK = "@@BATCH@@";

// "[a] ASC, [b] DESC" (key columns) or "[c], [d]" (included columns) of an index or key constraint.
const idxCols = (obj: string, id: string, included: boolean): string => `STUFF((
SELECT N', ' + QUOTENAME(col.name)${included ? "" : " + CASE ixc.is_descending_key WHEN 1 THEN N' DESC' ELSE N' ASC' END"}
FROM sys.index_columns ixc
INNER JOIN sys.columns col ON col.object_id = ixc.object_id AND col.column_id = ixc.column_id
WHERE ixc.object_id = ${obj} AND ixc.index_id = ${id} AND ${included ? "ixc.is_included_column = 1" : "ixc.is_included_column = 0 AND ixc.key_ordinal > 0"}
ORDER BY ${included ? "ixc.index_column_id" : "ixc.key_ordinal"}
FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 2, N'')`;

// Column definitions of a table (or table type) as "    [col] type NULL," lines. Needs @nl declared.
const columnList = (objId: string): string => `STUFF((
SELECT N',' + @nl + N'    ' + QUOTENAME(c.name) + N' ' +
    CASE WHEN c.is_computed = 1
        THEN N'AS ' + cc.definition + CASE WHEN cc.is_persisted = 1 THEN N' PERSISTED' ELSE N'' END
        ELSE
            CASE WHEN t.is_user_defined = 1
                THEN QUOTENAME(SCHEMA_NAME(t.schema_id)) + N'.' + QUOTENAME(t.name) COLLATE DATABASE_DEFAULT
                ELSE QUOTENAME(t.name) COLLATE DATABASE_DEFAULT END
            + CASE
                WHEN t.name IN (N'varchar', N'char', N'varbinary', N'binary')
                    THEN N'(' + CASE WHEN c.max_length = -1 THEN N'MAX' ELSE CAST(c.max_length AS NVARCHAR(10)) END + N')'
                WHEN t.name IN (N'nvarchar', N'nchar')
                    THEN N'(' + CASE WHEN c.max_length = -1 THEN N'MAX' ELSE CAST(c.max_length / 2 AS NVARCHAR(10)) END + N')'
                WHEN t.name IN (N'decimal', N'numeric')
                    THEN N'(' + CAST(c.precision AS NVARCHAR(10)) + N',' + CAST(c.scale AS NVARCHAR(10)) + N')'
                WHEN t.name IN (N'datetime2', N'datetimeoffset', N'time')
                    THEN N'(' + CAST(c.scale AS NVARCHAR(10)) + N')'
                ELSE N'' END
            + CASE WHEN c.collation_name IS NOT NULL
                    AND c.collation_name COLLATE DATABASE_DEFAULT <> CAST(DATABASEPROPERTYEX(DB_NAME(), 'Collation') AS NVARCHAR(128))
                THEN N' COLLATE ' + c.collation_name COLLATE DATABASE_DEFAULT ELSE N'' END
            + CASE WHEN c.is_identity = 1
                THEN N' IDENTITY(' + CAST(ic.seed_value AS NVARCHAR(40)) + N',' + CAST(ic.increment_value AS NVARCHAR(40)) + N')'
                ELSE N'' END
            + CASE WHEN c.is_nullable = 1 THEN N' NULL' ELSE N' NOT NULL' END
    END
FROM sys.columns c
INNER JOIN sys.types t ON t.user_type_id = c.user_type_id
LEFT JOIN sys.computed_columns cc ON cc.object_id = c.object_id AND cc.column_id = c.column_id
LEFT JOIN sys.identity_columns ic ON ic.object_id = c.object_id AND ic.column_id = c.column_id
WHERE c.object_id = ${objId}
ORDER BY c.column_id
FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 3, N'')`;

// Indexes of the table (clustered and nonclustered, with INCLUDE and filter). Skipped when includeTableIndexes is off.
const TABLE_INDEXES_SQL = `
SET @idx = ISNULL((
    SELECT @mk + N'CREATE ' + CASE WHEN i.is_unique = 1 THEN N'UNIQUE ' ELSE N'' END
        + CASE i.type WHEN 1 THEN N'CLUSTERED' ELSE N'NONCLUSTERED' END
        + N' INDEX ' + QUOTENAME(i.name) + N' ON ' + @tbl
        + N' (' + ${idxCols("i.object_id", "i.index_id", false)} + N')'
        + ISNULL(N' INCLUDE (' + ${idxCols("i.object_id", "i.index_id", true)} + N')', N'')
        + CASE WHEN i.has_filter = 1 THEN N' WHERE ' + i.filter_definition ELSE N'' END
    FROM sys.indexes i
    WHERE i.object_id = @id AND i.index_id > 0 AND i.type IN (1, 2) AND i.is_hypothetical = 0
        AND i.is_primary_key = 0 AND i.is_unique_constraint = 0
    ORDER BY i.index_id
    FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), N'');`;

// Triggers of the table. Skipped when includeTableTriggers is off.
const TABLE_TRIGGERS_SQL = `
SET @trg = ISNULL((
    SELECT @mk + ISNULL(m.definition, N'-- Trigger ' + QUOTENAME(tr.name) + N' is encrypted: its definition is not available')
    FROM sys.triggers tr
    LEFT JOIN sys.sql_modules m ON m.object_id = tr.object_id
    WHERE tr.parent_id = @id AND tr.parent_class = 1
    ORDER BY tr.name
    FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), N'');`;

// Table script: CREATE TABLE (columns only), then PK, FKs, UNIQUE, CHECK, DEFAULT, indexes and triggers. SQL Server 2008 compatible.
function tableScriptQuery(): string {
    const withIndexes = toolCfg().get<boolean>("includeTableIndexes", true);
    const withTriggers = toolCfg().get<boolean>("includeTableTriggers", true);
    return `
DECLARE @id INT, @nl NVARCHAR(2), @mk NVARCHAR(40), @tbl NVARCHAR(600);
DECLARE @cols NVARCHAR(MAX), @pk NVARCHAR(MAX), @fk NVARCHAR(MAX), @oth NVARCHAR(MAX), @idx NVARCHAR(MAX), @trg NVARCHAR(MAX);
SET @nl = CHAR(13) + CHAR(10);
SET @mk = @nl + N'${TABLE_BATCH_MARK}' + @nl;
SET @id = OBJECT_ID(QUOTENAME(PARSENAME(@objectName, 2)) + N'.' + QUOTENAME(PARSENAME(@objectName, 1)));
SET @tbl = QUOTENAME(OBJECT_SCHEMA_NAME(@id)) + N'.' + QUOTENAME(OBJECT_NAME(@id));

SET @cols = ${columnList("@id")};

SET @pk = ISNULL((
    SELECT @mk + N'ALTER TABLE ' + @tbl + N' ADD CONSTRAINT ' + QUOTENAME(kc.name) + N' PRIMARY KEY '
        + CASE i.type WHEN 1 THEN N'CLUSTERED' ELSE N'NONCLUSTERED' END
        + N' (' + ${idxCols("kc.parent_object_id", "kc.unique_index_id", false)} + N')'
    FROM sys.key_constraints kc
    INNER JOIN sys.indexes i ON i.object_id = kc.parent_object_id AND i.index_id = kc.unique_index_id
    WHERE kc.parent_object_id = @id AND kc.type = 'PK'
    FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), N'');

SET @fk = ISNULL((
    SELECT @mk + N'ALTER TABLE ' + @tbl + N' ADD CONSTRAINT ' + QUOTENAME(fk.name) + N' FOREIGN KEY ('
        + STUFF((
            SELECT N', ' + QUOTENAME(pc.name)
            FROM sys.foreign_key_columns fkc
            INNER JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
            WHERE fkc.constraint_object_id = fk.object_id
            ORDER BY fkc.constraint_column_id
            FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 2, N'')
        + N') REFERENCES ' + QUOTENAME(SCHEMA_NAME(rt.schema_id)) + N'.' + QUOTENAME(rt.name) + N' ('
        + STUFF((
            SELECT N', ' + QUOTENAME(rc.name)
            FROM sys.foreign_key_columns fkc
            INNER JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
            WHERE fkc.constraint_object_id = fk.object_id
            ORDER BY fkc.constraint_column_id
            FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 2, N'')
        + N')'
        + CASE fk.delete_referential_action WHEN 1 THEN N' ON DELETE CASCADE' WHEN 2 THEN N' ON DELETE SET NULL' WHEN 3 THEN N' ON DELETE SET DEFAULT' ELSE N'' END
        + CASE fk.update_referential_action WHEN 1 THEN N' ON UPDATE CASCADE' WHEN 2 THEN N' ON UPDATE SET NULL' WHEN 3 THEN N' ON UPDATE SET DEFAULT' ELSE N'' END
    FROM sys.foreign_keys fk
    INNER JOIN sys.tables rt ON rt.object_id = fk.referenced_object_id
    WHERE fk.parent_object_id = @id
    ORDER BY fk.name
    FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), N'');

SET @oth =
    ISNULL((
        SELECT @mk + N'ALTER TABLE ' + @tbl + N' ADD CONSTRAINT ' + QUOTENAME(kc.name) + N' UNIQUE '
            + CASE i.type WHEN 1 THEN N'CLUSTERED' ELSE N'NONCLUSTERED' END
            + N' (' + ${idxCols("kc.parent_object_id", "kc.unique_index_id", false)} + N')'
        FROM sys.key_constraints kc
        INNER JOIN sys.indexes i ON i.object_id = kc.parent_object_id AND i.index_id = kc.unique_index_id
        WHERE kc.parent_object_id = @id AND kc.type = 'UQ'
        ORDER BY kc.name
        FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), N'')
    + ISNULL((
        SELECT @mk + N'ALTER TABLE ' + @tbl + N' ADD CONSTRAINT ' + QUOTENAME(ck.name) + N' CHECK ' + ck.definition
        FROM sys.check_constraints ck
        WHERE ck.parent_object_id = @id
        ORDER BY ck.name
        FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), N'')
    + ISNULL((
        SELECT @mk + N'ALTER TABLE ' + @tbl + N' ADD CONSTRAINT ' + QUOTENAME(dc.name) + N' DEFAULT ' + dc.definition + N' FOR ' + QUOTENAME(c.name)
        FROM sys.default_constraints dc
        INNER JOIN sys.columns c ON c.object_id = dc.parent_object_id AND c.column_id = dc.parent_column_id
        WHERE dc.parent_object_id = @id
        ORDER BY c.column_id
        FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), N'');
${withIndexes ? TABLE_INDEXES_SQL : "SET @idx = N'';"}
${withTriggers ? TABLE_TRIGGERS_SQL : "SET @trg = N'';"}

SELECT CASE WHEN @id IS NULL THEN NULL
    ELSE N'CREATE TABLE ' + @tbl + @nl + N'(' + @nl + @cols + @nl + N')' + @pk + @fk + @oth + @idx + @trg
    END AS definition`;
}

// Procedures, functions and views: looked up by schema.name.
const MODULE_SCRIPT_QUERY = `SELECT m.definition AS definition
FROM sys.sql_modules m
WHERE m.object_id = OBJECT_ID(QUOTENAME(PARSENAME(@objectName, 2)) + N'.' + QUOTENAME(PARSENAME(@objectName, 1)))`;

// Triggers: DML triggers by schema.name, database (DDL) triggers by name.
const TRIGGER_SCRIPT_QUERY = `SELECT m.definition AS definition
FROM sys.triggers t
INNER JOIN sys.sql_modules m ON m.object_id = t.object_id
WHERE t.name = PARSENAME(@objectName, 1)
  AND (t.parent_class = 0 OR OBJECT_SCHEMA_NAME(t.object_id) = PARSENAME(@objectName, 2))`;

const SYNONYM_SCRIPT_QUERY = `SELECT N'CREATE SYNONYM ' + QUOTENAME(SCHEMA_NAME(s.schema_id)) + N'.' + QUOTENAME(s.name) + N' FOR ' + s.base_object_name AS definition
FROM sys.synonyms s
WHERE s.schema_id = SCHEMA_ID(PARSENAME(@objectName, 2)) AND s.name = PARSENAME(@objectName, 1)`;

// Sequences exist from SQL Server 2012; this query only runs for objects that were listed as sequences.
const SEQUENCE_SCRIPT_QUERY = `SELECT N'CREATE SEQUENCE ' + QUOTENAME(SCHEMA_NAME(q.schema_id)) + N'.' + QUOTENAME(q.name)
    + N' AS ' + TYPE_NAME(q.user_type_id)
    + N' START WITH ' + CAST(q.start_value AS NVARCHAR(100))
    + N' INCREMENT BY ' + CAST(q.increment AS NVARCHAR(100))
    + N' MINVALUE ' + CAST(q.minimum_value AS NVARCHAR(100))
    + N' MAXVALUE ' + CAST(q.maximum_value AS NVARCHAR(100))
    + CASE WHEN q.is_cycling = 1 THEN N' CYCLE' ELSE N' NO CYCLE' END
    + CASE WHEN q.is_cached = 0 THEN N' NO CACHE' WHEN q.cache_size IS NULL THEN N' CACHE' ELSE N' CACHE ' + CAST(q.cache_size AS NVARCHAR(20)) END AS definition
FROM sys.sequences q
WHERE q.schema_id = SCHEMA_ID(PARSENAME(@objectName, 2)) AND q.name = PARSENAME(@objectName, 1)`;

// User-defined types: alias types, table types (columns + PK/UNIQUE) and CLR types.
const TYPE_SCRIPT_QUERY = `
DECLARE @nl NVARCHAR(2), @tid INT, @asm INT, @tt INT, @toid INT, @cols NVARCHAR(MAX), @keys NVARCHAR(MAX);
SET @nl = CHAR(13) + CHAR(10);
SELECT @tid = t.user_type_id, @asm = t.is_assembly_type, @tt = t.is_table_type
FROM sys.types t
WHERE t.schema_id = SCHEMA_ID(PARSENAME(@objectName, 2)) AND t.name = PARSENAME(@objectName, 1) AND t.is_user_defined = 1;
SELECT @toid = tt.type_table_object_id FROM sys.table_types tt WHERE tt.user_type_id = @tid;

SET @cols = ${columnList("@toid")};
SET @keys = ISNULL((
    SELECT N',' + @nl + N'    ' + CASE WHEN i.is_primary_key = 1 THEN N'PRIMARY KEY ' ELSE N'UNIQUE ' END
        + CASE i.type WHEN 1 THEN N'CLUSTERED' ELSE N'NONCLUSTERED' END
        + N' (' + ${idxCols("i.object_id", "i.index_id", false)} + N')'
    FROM sys.indexes i
    WHERE i.object_id = @toid AND (i.is_primary_key = 1 OR i.is_unique_constraint = 1)
    ORDER BY i.index_id
    FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), N'');

SELECT CASE
        WHEN @tid IS NULL THEN NULL
        WHEN @asm = 1 THEN (
            SELECT N'CREATE TYPE ' + QUOTENAME(SCHEMA_NAME(t.schema_id)) + N'.' + QUOTENAME(t.name) COLLATE DATABASE_DEFAULT
                + N' EXTERNAL NAME ' + QUOTENAME(a.name) COLLATE DATABASE_DEFAULT + N'.' + QUOTENAME(atp.assembly_class) COLLATE DATABASE_DEFAULT
            FROM sys.types t
            INNER JOIN sys.assembly_types atp ON atp.user_type_id = t.user_type_id
            INNER JOIN sys.assemblies a ON a.assembly_id = atp.assembly_id
            WHERE t.user_type_id = @tid)
        WHEN @tt = 1 THEN (
            SELECT N'CREATE TYPE ' + QUOTENAME(SCHEMA_NAME(t.schema_id)) + N'.' + QUOTENAME(t.name) COLLATE DATABASE_DEFAULT + N' AS TABLE'
                + @nl + N'(' + @nl + @cols + @keys + @nl + N')'
            FROM sys.types t
            WHERE t.user_type_id = @tid)
        ELSE (
            SELECT N'CREATE TYPE ' + QUOTENAME(SCHEMA_NAME(t.schema_id)) + N'.' + QUOTENAME(t.name) COLLATE DATABASE_DEFAULT + N' FROM ' + QUOTENAME(bt.name) COLLATE DATABASE_DEFAULT
            + CASE
                WHEN bt.name IN (N'varchar', N'char', N'varbinary', N'binary')
                    THEN N'(' + CASE WHEN t.max_length = -1 THEN N'MAX' ELSE CAST(t.max_length AS NVARCHAR(10)) END + N')'
                WHEN bt.name IN (N'nvarchar', N'nchar')
                    THEN N'(' + CASE WHEN t.max_length = -1 THEN N'MAX' ELSE CAST(t.max_length / 2 AS NVARCHAR(10)) END + N')'
                WHEN bt.name IN (N'decimal', N'numeric')
                    THEN N'(' + CAST(t.precision AS NVARCHAR(10)) + N',' + CAST(t.scale AS NVARCHAR(10)) + N')'
                WHEN bt.name IN (N'datetime2', N'datetimeoffset', N'time')
                    THEN N'(' + CAST(t.scale AS NVARCHAR(10)) + N')'
                ELSE N'' END
            + CASE WHEN t.is_nullable = 1 THEN N' NULL' ELSE N' NOT NULL' END
        FROM sys.types t
        INNER JOIN sys.types bt ON bt.user_type_id = t.system_type_id
        WHERE t.user_type_id = @tid)
    END AS definition`;

// CLR assemblies: the binary goes as hexadecimal, as SSMS does.
const ASSEMBLY_SCRIPT_QUERY = `SELECT N'CREATE ASSEMBLY ' + QUOTENAME(a.name) + N' AUTHORIZATION ' + QUOTENAME(ISNULL(USER_NAME(a.principal_id), N'dbo')) + CHAR(13) + CHAR(10)
    + N'FROM ' + CONVERT(VARCHAR(MAX), f.content, 1) + CHAR(13) + CHAR(10)
    + N'WITH PERMISSION_SET = ' + CASE a.permission_set_desc WHEN N'SAFE_ACCESS' THEN N'SAFE' WHEN N'EXTERNAL_ACCESS' THEN N'EXTERNAL_ACCESS' ELSE N'UNSAFE' END AS definition
FROM sys.assemblies a
INNER JOIN sys.assembly_files f ON f.assembly_id = a.assembly_id AND f.file_id = 1
WHERE a.name = @objectName`;

function scriptQueryFor(type: string): string {
    switch (type) {
        case "TABLE": return tableScriptQuery();
        case "TRIGGER": return TRIGGER_SCRIPT_QUERY;
        case "SYNONYM": return SYNONYM_SCRIPT_QUERY;
        case "SEQUENCE": return SEQUENCE_SCRIPT_QUERY;
        case "TYPE": return TYPE_SCRIPT_QUERY;
        case "ASSEMBLY": return ASSEMBLY_SCRIPT_QUERY;
        default: return MODULE_SCRIPT_QUERY;
    }
}

// Returns the raw object definition ("" if the object does not exist).
async function fetchDefinition(d: any, obj: DbObject): Promise<string> {
    const q = scriptQueryFor(obj.type);

    let text: string;
    if (isIntegrated(d)) {
        const out = await runSqlcmd(d, d.database, q.split("@objectName").join(sqlLiteral(obj.name)), "wide");
        // With -y 0 the header can't be disabled: drop "definition" + the dashes line.
        const lines = out.split(/\r?\n/);
        if (lines[0]?.trim() === "definition" && /^-+\s*$/.test(lines[1] ?? "")) {
            lines.splice(0, 2);
        }
        text = lines.join("\n").replace(/\s+$/, "");
        if (text === "NULL") { text = ""; }
    } else {
        text = await withPool(d, d.database, async pool => {
            const r = await pool.request().input("objectName", sql.NVarChar, obj.name).query(q);
            return (r.recordset[0]?.definition as string) || "";
        });
    }
    // The table script marks where a batch separator goes: use the one from the settings.
    return obj.type === "TABLE" ? text.split(TABLE_BATCH_MARK).join(batchSeparator()) : text;
}

// ---------------------------------------------------------------------------
// Connection flow (profiles come from the MSSQL extension's "mssql.connections")
// ---------------------------------------------------------------------------

async function prepareProfile(selected: any): Promise<any | undefined> {
    const details: any = { ...selected };
    details.authenticationType = details.authenticationType || "SqlLogin";

    if (details.authenticationType !== "SqlLogin" && details.authenticationType !== "Integrated") {
        vscode.window.showWarningMessage(
            `Authentication type "${details.authenticationType}" is not supported. Use SQL Login or Windows Authentication (Integrated).`
        );
        return undefined;
    }

    if (details.authenticationType === "SqlLogin" && !details.password) {
        const key = `pwd:${details.profileName ?? ""}|${details.server}|${details.user ?? ""}`;
        details._secretKey = key;
        let pwd = await extCtx.secrets.get(key);
        if (!pwd) {
            pwd = await vscode.window.showInputBox({
                prompt: `Password for ${details.user}@${details.server}`,
                password: true,
                ignoreFocusOut: true,
            });
            if (!pwd) { return undefined; }
            await extCtx.secrets.store(key, pwd);
        }
        details.password = pwd;
    }
    return details;
}

async function connectByProfile(targetLabel: string, targetKey?: string): Promise<any | undefined> {
    const profiles = vscode.workspace.getConfiguration("mssql").get<any[]>("connections", []);
    const low = targetLabel.trim().toLowerCase();
    const match = (targetKey ? profiles.find(p => connectionKey(p) === targetKey) : undefined)
        || profiles.find(p => String(p.server ?? "").trim().toLowerCase() === low)
        || profiles.find(p => String(p.profileName ?? "").trim().toLowerCase() === low);
    if (!match) { return undefined; }
    return prepareProfile(match);
}

async function connectFlow(askDatabase = true): Promise<any | undefined> {
    const profiles = vscode.workspace.getConfiguration("mssql").get<any[]>("connections", []);
    if (!profiles.length) {
        vscode.window.showErrorMessage("No connection profiles found in mssql.connections.");
        return undefined;
    }

    const sorted = [...profiles].sort((a, b) =>
        (a.profileName || a.server).localeCompare(b.profileName || b.server, undefined, { numeric: true })
    );

        let selected: any;
    if (sorted.length === 1) {
        // Only one profile: nothing to choose.
        selected = sorted[0];
    } else {
        const pick = await vscode.window.showQuickPick(
            sorted.map(p => {
                const user = p.authenticationType === "Integrated"
                    ? `${process.env.USERDOMAIN ?? ""}\\${process.env.USERNAME ?? ""}`
                    : (p.user ?? "");
                return {
                    label: p.profileName || p.server,
                    description: `[${p.server} : $(database) ${p.database || "<default>"} : ${user}]`,
                    profile: p,
                };
            }),
            { placeHolder: "Choose a connection profile from the list below", matchOnDescription: true }
        );
        if (!pick) {
            vscode.window.showErrorMessage("No connection selected.");
            return undefined;
        }
        selected = pick.profile;
    }

    const details = await prepareProfile(selected);
    if (!details) { return undefined; }
    
    if (!askDatabase) { return details; }
    showLoadingMessage("Loading databases...");
    let databases: string[];
    try {
        databases = await withLoading("Loading databases...", () => listDatabases(details));
    } catch (error: any) {
        clearLoadingMessage();
        if (details._secretKey && isAuthError(error)) { await extCtx.secrets.delete(details._secretKey); }
        vscode.window.showErrorMessage(`Error loading databases: ${error.message}`);
        return undefined;
    }
    clearLoadingMessage();

    if (databases.length === 0) {
        vscode.window.showErrorMessage("Error loading databases: No databases found.");
        return undefined;
    }
    const selectedDatabase = await vscode.window.showQuickPick(databases, { placeHolder: "Select a database" });
    if (!selectedDatabase) {
        vscode.window.showErrorMessage("No database selected.");
        return undefined;
    }
    details.database = selectedDatabase;
    return details;
}

async function ensureConnection(): Promise<boolean> {
    if (connectionDetails) { return true; }
    showLoadingMessage("Connecting to server...");
    const details = await connectFlow();
    if (!details) { return false; }
    connectionDetails = details;
    vscode.window.showInformationMessage(`Connected to SQL Server. Selected database: ${details.database}`);
    setStatusBarMessage(details.server, details.database);
    return true;
}

function resetConnection() {
    connectionDetails = null;
    objectList = [];
    statusBarItem?.hide();
}

async function loadObjects(): Promise<DbObject[]> {
    showLoadingMessage("Loading database objects...");
    try {
        const objs = await withLoading("Loading database objects...", () => listObjects(connectionDetails));
        clearLoadingMessage();
        if (objs.length === 0) {
            vscode.window.showInformationMessage("No objects found in the database.");
        }
        return objs;
    } catch (error: any) {
        clearLoadingMessage();
        if (isAuthError(error)) {
            // Credenciales malas: olvidar contraseña y sesión para pedirlas de nuevo.
            if (connectionDetails?._secretKey) {
                await extCtx.secrets.delete(connectionDetails._secretKey);
            }
            connectionDetails = null;
        }
        vscode.window.showErrorMessage(`Error loading objects: ${error.message}`);
        return [];
    }
}

// If enabled, asks for the object type first so the list to choose from is shorter.
async function filterByType(objects: DbObject[]): Promise<DbObject[] | undefined> {
    if (!toolCfg().get<boolean>("askObjectType", false)) { return objects; }

    const labels: { [type: string]: string } = {
        TABLE: "Tables",
        VIEW: "Views",
        PROCEDURE: "Stored procedures",
        FUNCTION: "Functions",
        TRIGGER: "Triggers",
        SYNONYM: "Synonyms",
        SEQUENCE: "Sequences",
        TYPE: "User-defined types",
        ASSEMBLY: "CLR assemblies",
    };
    const types = Object.keys(labels).filter(t => objects.some(o => o.type === t));
    const choice = await vscode.window.showQuickPick(
        types.map(t => ({
            label: labels[t],
            description: `${objects.filter(o => o.type === t).length}`,
            type: t,
        })),
        { placeHolder: "Select the object type" }
    );
    if (!choice) { return undefined; }
    return objects.filter(o => o.type === choice.type);
}

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

async function generateFlow() {
    if (!(await ensureConnection())) { return; }
    objectList = await loadObjects();
    if (objectList.length === 0) {
        vscode.window.showErrorMessage("No objects loaded. Run \"SQL Script Toolkit - Refresh Connection (Quick Access)\" from the Command Palette (F1) or use its keyboard shortcut.");
        return;
    }

    const choices = await filterByType(objectList);
    if (!choices) { return; }

    const selectedObject = await vscode.window.showQuickPick(choices, {
        placeHolder: "Select an object to view its script",
    });
    if (!selectedObject) {
        vscode.window.showErrorMessage("No object selected.");
        return;
    }
    await showObjectScript(selectedObject);
}

// Converts the CREATE of the object header into ALTER. Handles PROC/PROCEDURE, any casing and spacing,
// and leading comments. Only the first statement is touched, never text inside the body.
function convertCreateToAlter(script: string): string {
    return script.replace(
        /^((?:\s|--[^\r\n]*|\/\*[\s\S]*?\*\/)*)CREATE(\s+)(PROCEDURE|PROC|FUNCTION|TRIGGER|VIEW)\b/i,
        "$1ALTER$2$3"
    );
}

async function showObjectScript(selectedObject: DbObject) {
    showLoadingMessage(`Loading script for ${selectedObject.name}...`);

    let script = "";
    try {
        script = await withLoading(`Getting script for ${selectedObject.name}...`, () => fetchDefinition(connectionDetails, selectedObject));
    } catch (error: any) {
        clearLoadingMessage();
        vscode.window.showErrorMessage(`Failed to retrieve script for ${selectedObject.name}: ${error.message}`);
        return;
    }
    clearLoadingMessage();

    if (!script) {
        vscode.window.showErrorMessage(`Failed to retrieve script for ${selectedObject.name}`);
        return;
    }

    script += "\n" + batchSeparator();

    if (toolCfg().get<boolean>("useAlter", false)) {
        script = convertCreateToAlter(script);
    }

    if (toolCfg().get<boolean>("includeDatabase", true)) {
        script = "USE [" + connectionDetails.database + "]\n" + batchSeparator() + "\n" + script;
    }

    const newDoc = await vscode.workspace.openTextDocument({ content: script, language: "sql" });
    await vscode.window.showTextDocument(newDoc);

    if (toolCfg().get<boolean>("clearConnectionAfterGenerateScript", false)) {
        resetConnection();
    }
}

// ---------------------------------------------------------------------------
// Compare
// ---------------------------------------------------------------------------

async function getCompareScript(d: any, obj: DbObject): Promise<string> {
    showLoadingMessage(`Loading script for ${obj.name} from ${d.database}...`);
    let script = "";
    try {
        script = await withLoading(`Getting script for ${obj.name} from ${d.database}...`, () => fetchDefinition(d, obj));
    } catch (error: any) {
        clearLoadingMessage();
        vscode.window.showErrorMessage(`Error fetching script for ${obj.name}: ${error.message}`);
        return "";
    }
    clearLoadingMessage();
    if (!script) { return ""; }

    script += "\n" + batchSeparator();
    if (toolCfg().get<boolean>("includeDatabase", true)) {
        script = "USE [" + d.database + "]\n" + batchSeparator() + "\n" + script;
    }
    return script;
}

// Lets the user pick the object to compare against in the second database.
async function pickSecondObject(d: any, first: DbObject): Promise<DbObject | undefined> {
    let objs: DbObject[];
    try {
        objs = await withLoading(`Loading objects from ${d.database}...`, () => listObjects(d));
    } catch (error: any) {
        vscode.window.showErrorMessage(`Error loading objects: ${error.message}`);
        return undefined;
    }
    if (toolCfg().get<boolean>("compareSameTypeOnly", false)) {
        objs = objs.filter(o => o.type === first.type);
    } else {
        const byType = await filterByType(objs);
        if (!byType) { return undefined; }
        objs = byType;
    }
    if (objs.length === 0) {
        vscode.window.showInformationMessage("No objects available to compare in the second database.");
        return undefined;
    }
    return vscode.window.showQuickPick(objs, {
        placeHolder: `Select the object to compare with ${first.name}`,
    });
}

async function compareFlow() {
    if (!(await ensureConnection())) { return; }
    objectList = await loadObjects();
    if (objectList.length === 0) { return; }

    const choices = await filterByType(objectList);
    if (!choices) { return; }

    const selectedObject = await vscode.window.showQuickPick(choices, {
        placeHolder: "Select an object to compare its script",
    });
    if (!selectedObject) {
        vscode.window.showErrorMessage("No object selected.");
        return;
    }

    const script1 = await getCompareScript(connectionDetails, selectedObject);
    if (!script1 || script1.trim() === "") {
        vscode.window.showErrorMessage(`Object "${selectedObject.name}" does not exist in the first database.`);
        return;
    }

    // Second connection. With only one profile there is nothing else to choose: same server.
    const profileCount = vscode.workspace.getConfiguration("mssql").get<any[]>("connections", []).length;
    let useSameServer: string | undefined = "Yes";
    if (profileCount > 1) {
        useSameServer = await vscode.window.showQuickPick(["Yes", "No"], {
            placeHolder: "Use the same server for the second connection?",
        });
        if (!useSameServer) { return; }
    }

    let connectionDetails2: any;
    if (useSameServer === "Yes") {
        let databases: string[];
        try {
            databases = await listDatabases(connectionDetails);
        } catch (error: any) {
            vscode.window.showErrorMessage(`Error loading databases: ${error.message}`);
            return;
        }
        const selectedDatabase2 = await vscode.window.showQuickPick(databases, {
            placeHolder: "Select the second database",
        });
        if (!selectedDatabase2) {
            vscode.window.showErrorMessage("No database selected for second connection.");
            return;
        }
        connectionDetails2 = { ...connectionDetails, database: selectedDatabase2 };
    } else {
        connectionDetails2 = await connectFlow();
        if (!connectionDetails2) { return; }
    }

    // Object to compare against: same name (default), ask, or always a different one.
    let object2: DbObject = selectedObject;
    const mode = toolCfg().get<string>("compareObjectMode", "sameName");
    let pickDifferent = mode === "different";
    if (mode === "ask") {
                const choice = await vscode.window.showQuickPick(
            [
                { label: "Compare against the same object", different: false },
                { label: "Choose object to compare against", different: true },
            ],
            { placeHolder: `What do you want to compare ${selectedObject.name} against?` }
        );
        if (!choice) { return; }
        pickDifferent = choice.different;
        if (!choice) { return; }
        pickDifferent = choice.different;
    }
    if (pickDifferent) {
        const picked = await pickSecondObject(connectionDetails2, selectedObject);
        if (!picked) { return; }
        object2 = picked;
    }

    const script2 = await getCompareScript(connectionDetails2, object2);
    if (!script2 || script2.trim() === "") {
        vscode.window.showErrorMessage(`Object "${object2.name}" does not exist in the second database.`);
        return;
    }

    const leftUri = vscode.Uri.parse(`${DIFF_SCHEME}://compare/${selectedObject.name}-DB1.sql`);
    const rightUri = vscode.Uri.parse(`${DIFF_SCHEME}://compare/${object2.name}-DB2.sql`);
    diffDocuments[leftUri.toString()] = script1;
    diffDocuments[rightUri.toString()] = script2;
    const title = object2.name === selectedObject.name
        ? `Comparison: ${selectedObject.name}`
        : `Comparison: ${selectedObject.name} ↔ ${object2.name}`;
    vscode.commands.executeCommand("vscode.diff", leftUri, rightUri, title);

    if (toolCfg().get<boolean>("clearConnectionAfterGenerateScript", false)) {
        resetConnection();
    }
}

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------

function showLoadingMessage(message: string) {
    if (loadingMessage) { loadingMessage.dispose(); }
    loadingMessage = vscode.window.setStatusBarMessage(message, 2000);
}

// Aviso de progreso de VS Code (notificación con spinner) mientras dura la tarea.
function withLoading<T>(title: string, task: () => Promise<T>): Thenable<T> {
    return vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title, cancellable: false },
        () => task()
    );
}

function clearLoadingMessage() {
    if (loadingMessage) {
        loadingMessage.dispose();
        loadingMessage = null;
    }
}

function setStatusBarMessage(server: string, database: string) {
    if (!statusBarItem) {
        statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
        extCtx.subscriptions.push(statusBarItem);
    }
    statusBarItem.text = `SQL Script Toolkit (Quick Access) connected to ${server} - ${database}`;
    statusBarItem.show();
}

// ---------------------------------------------------------------------------
// Generic queries used by the panels (Jobs, ...)
// ---------------------------------------------------------------------------

// Runs `inner` (a SELECT that returns text/number columns named as in `cols`) and returns the rows as strings.
async function queryRows(d: any, database: string, inner: string, cols: string[], orderBy?: string, signal?: AbortSignal): Promise<Record<string, string>[]> {
    if (signal?.aborted) { throw new Error("Cancelled"); }
    const order = orderBy ? ` ORDER BY ${orderBy}` : "";
    if (isIntegrated(d)) {
        // sqlcmd returns text: one line per row, columns separated by a tab.
        const parts = cols.map(c =>
            `REPLACE(REPLACE(REPLACE(ISNULL(CAST(t.[${c}] AS NVARCHAR(MAX)), N''), CHAR(9), N' '), CHAR(13), N' '), CHAR(10), N' ')`
        );
        const q = `SELECT CAST(${parts.join(" + CHAR(9) + ")} AS NVARCHAR(4000)) FROM (${inner}) t${order}`;
        const out = await runSqlcmd(d, database, q, "list", false, signal);
        return nonEmptyLines(out).map(line => {
            const values = line.split("\t");
            const row: Record<string, string> = {};
            cols.forEach((c, i) => { row[c] = (values[i] ?? "").trim(); });
            return row;
        });
    }
    return withPool(d, database, async pool => {
        if (signal?.aborted) { throw new Error("Cancelled"); }
        const q = `SELECT ${cols.map(c => `t.[${c}]`).join(", ")} FROM (${inner}) t${order}`;
        const req = pool.request();
        const onAbort = () => { try { req.cancel(); } catch { /* ignore */ } };
        signal?.addEventListener("abort", onAbort, { once: true });
        try {
            const r = await req.query(q);
            if (signal?.aborted) { throw new Error("Cancelled"); }
            return r.recordset.map((x: any) => {
                const row: Record<string, string> = {};
                cols.forEach(c => { row[c] = x[c] === null || x[c] === undefined ? "" : String(x[c]); });
                return row;
            });
        } catch (err: any) {
            if (signal?.aborted) { throw new Error("Cancelled"); }
            throw err;
        } finally {
            signal?.removeEventListener("abort", onAbort);
        }
    });
}

// Runs a query that returns one column named `definition` and gives back its text (keeps line breaks).
async function queryText(d: any, database: string, q: string): Promise<string> {
    if (isIntegrated(d)) {
        const out = await runSqlcmd(d, database, q, "wide");
        const lines = out.split(/\r?\n/);
        if (lines[0]?.trim() === "definition" && /^-+\s*$/.test(lines[1] ?? "")) {
            lines.splice(0, 2);
        }
        const text = lines.join("\n").replace(/\s+$/, "");
        return text === "NULL" ? "" : text;
    }
    return withPool(d, database, async pool => {
        const r = await pool.request().query(q);
        return (r.recordset[0]?.definition as string) || "";
    });
}

// Runs a statement that returns no rows (start/stop/enable/disable a job).
async function execQuery(d: any, database: string, q: string): Promise<void> {
    if (isIntegrated(d)) {
        await runSqlcmd(d, database, q, "list");
        return;
    }
    await withPool(d, database, async pool => { await pool.request().query(q); });
}

// ---------------------------------------------------------------------------
// Job Activity Monitor and Activity & Performance: one panel per connection profile
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Job Activity Monitor and Activity & Performance: one panel per connection profile
// ---------------------------------------------------------------------------

// Identifies a profile: choosing a profile that is already open takes you to the tab it has.
function connectionKey(conn: any): string {
    const { host, port } = parseServer(conn);
    return [conn.profileName ?? "", host.trim().toLowerCase(), port, conn.authenticationType ?? "", conn.user ?? ""].join("|");
}

const DEFAULT_PILL_COLOR = "#8b7cf6";
const SAFE_COLOR = /^(#[0-9a-fA-F]{3,8}|(rgb|hsl)a?\([0-9.,%\s/]+\)|[a-zA-Z]+)$/;

// Color of the connection pill: the one set for this profile in sqlScriptToolkit.connectionColors (the key is the profile name,
// or the server when the profile has no name), or the default one. It is read again on every refresh.
function connectionColor(conn: any): string {
    const cfg = toolCfg();
    const map = cfg.get<Record<string, string>>("connectionColors", {}) ?? {};
    const pick = (v: unknown) => (typeof v === "string" && SAFE_COLOR.test(v.trim()) ? v.trim() : undefined);
    return pick(map[String(conn.profileName || conn.server)]) ?? pick(cfg.get("defaultConnectionColor")) ?? DEFAULT_PILL_COLOR;
}

// Wraps the data access of one connection. A rejected login discards the saved password so it is asked again next time.
function guarded(conn: any) {
    return async <T>(fn: () => Promise<T>): Promise<T> => {
        try {
            return await fn();
        } catch (error: any) {
            if (isAuthError(error) && conn._secretKey) { await extCtx.secrets.delete(conn._secretKey); }
            throw error;
        }
    };
}

function buildJobsSource(conn: any): JobsSource {
    const guard = guarded(conn);
    return {
        label: String(conn.server),
        key: connectionKey(conn),
        color: () => connectionColor(conn),
        queryRows: (database, inner, cols, orderBy) => guard(() => queryRows(conn, database, inner, cols, orderBy)),
        queryText: (database, query) => guard(() => queryText(conn, database, query)),
        exec: (database, query) => guard(() => execQuery(conn, database, query)),
        batchSeparator: () => batchSeparator(),
        integrated: isIntegrated(conn),
        changeConnection: () => changeJobsConnection(connectionKey(conn)),
    };
}

function buildActivitySource(conn: any): ActivitySource {
    const guard = guarded(conn);
    return {
        label: String(conn.server),
        key: connectionKey(conn),
        color: () => connectionColor(conn),
        queryRows: (database, inner, cols, orderBy) => guard(() => queryRows(conn, database, inner, cols, orderBy)),
        queryText: (database, query) => guard(() => queryText(conn, database, query)),
        exec: (database, query) => guard(() => execQuery(conn, database, query)),
        changeConnection: () => changeActivityConnection(connectionKey(conn)),
    };
}

async function jobsFlow() {
    const d = await connectFlow(false);
    if (!d) { return; }
    showJobsPanel(buildJobsSource(d));
}

async function changeJobsConnection(fromKey?: string) {
    const d = await connectFlow(false);
    if (!d) { return; }
    const source = buildJobsSource(d);
    if (fromKey && replaceJobsSource(fromKey, source)) { return; }
    showJobsPanel(source);
}

async function activityFlow() {
    const d = await connectFlow(false);
    if (!d) { return; }
    showActivityPanel(buildActivitySource(d));
}

async function changeActivityConnection(fromKey?: string) {
    const d = await connectFlow(false);
    if (!d) { return; }
    const source = buildActivitySource(d);
    if (fromKey && replaceActivitySource(fromKey, source)) { return; }
    showActivityPanel(source);
}

// ---------------------------------------------------------------------------
// Script Explorer: one panel per connection profile (the target of a comparison is another profile)
// ---------------------------------------------------------------------------

// Runs a script batch as it is (the CREATE/ALTER of an object has to be the first statement of its batch).
async function execScript(d: any, database: string, q: string): Promise<void> {
    if (isIntegrated(d)) {
        await runSqlcmd(d, database, q, "list", true);
        return;
    }
    await withPool(d, database, async pool => { await pool.request().batch(q); });
}

async function execScriptSession(d: any, database: string, fn: (exec: (q: string) => Promise<void>) => Promise<void>, signal?: AbortSignal): Promise<void> {
    if (isIntegrated(d)) {
        await fn(async q => { await runSqlcmd(d, database, q, "list", true, signal); });
        return;
    }
    await withPool(d, database, async pool => {
        await fn(async q => {
            if (signal?.aborted) { throw new Error("Cancelled"); }
            const req = pool.request();
            const onAbort = () => { try { req.cancel(); } catch { /* ignore */ } };
            signal?.addEventListener("abort", onAbort, { once: true });
            try {
                await req.batch(q);
            } finally {
                signal?.removeEventListener("abort", onAbort);
            }
        });
    });
}

function buildExplorerConn(conn: any): ExplorerConn {
    const guard = guarded(conn);
    const { host, port } = parseServer(conn);
    const at = (database: string) => ({ ...conn, database });
    return {
        label: String(conn.server),
        key: connectionKey(conn),
        endpointKey: `${host.trim().toLowerCase()}:${port}`,
        color: () => connectionColor(conn),
        defaultDatabase: conn.database || undefined,
        databases: () => guard(() => listDatabases(conn)),
        objects: database => guard(async () => (await listObjects(at(database))).map(o => ({ name: o.name, type: o.type }))),
        definition: (database, o) => guard(() => fetchDefinition(at(database), { label: o.name, name: o.name, type: o.type })),
        queryRows: (database, inner, cols, orderBy, signal) => guard(() => queryRows(conn, database, inner, cols, orderBy, signal)),
        exec: (database, q) => guard(() => execScript(conn, database, q)),
        execSession: (database, fn, signal) => guard(() => execScriptSession(conn, database, fn, signal)),
    };
}

let diffSeq = 0;

function buildExplorerSource(conn: any): ExplorerSource {
    const HIST_DAYS_KEY = "scriptExplorerHistoryDays";
    return {
        ...buildExplorerConn(conn),
        localHistoryBase: () => extCtx.globalStorageUri.fsPath,
        historyDays: () => {
            const v = extCtx.globalState.get<number>(HIST_DAYS_KEY);
            return typeof v === "number" && v >= 0 ? v : 7;
        },
        setHistoryDays: async (days: number) => {
            await extCtx.globalState.update(HIST_DAYS_KEY, Math.max(0, Math.trunc(days)));
        },
        changeConnection: () => changeExplorerConnection(connectionKey(conn)),
        pickTarget: async () => {
            const d = await connectFlow(false);
            return d ? buildExplorerConn(d) : undefined;
        },
        connectByTarget: async (targetLabel: string, targetKey?: string) => {
            const d = await connectByProfile(targetLabel, targetKey);
            return d ? buildExplorerConn(d) : undefined;
        },
        openJobStep: (jobId, stepId) => openJobEditor(buildJobsSource(conn), jobId, () => { /* nothing to refresh here */ }, stepId),
        openDiff: (title, leftName, left, rightName, right) => {
            const n = ++diffSeq;
            const leftUri = vscode.Uri.parse(`${DIFF_SCHEME}://compare/${n}/${encodeURIComponent(leftName)}`);
            const rightUri = vscode.Uri.parse(`${DIFF_SCHEME}://compare/${n}/${encodeURIComponent(rightName)}`);
            diffDocuments[leftUri.toString()] = left;
            diffDocuments[rightUri.toString()] = right;
            void vscode.commands.executeCommand("vscode.diff", leftUri, rightUri, title);
        },
        batchSeparator: () => batchSeparator(),
        defaults: () => ({
            includeDatabase: toolCfg().get<boolean>("includeDatabase", true),
            useAlter: toolCfg().get<boolean>("useAlter", false),
        }),
        toAlter: convertCreateToAlter,
    };
}

async function explorerFlow() {
    const d = await connectFlow(false);
    if (!d) { return; }
    showExplorerPanel(buildExplorerSource(d));
}

async function changeExplorerConnection(fromKey?: string) {
    const d = await connectFlow(false);
    if (!d) { return; }
    const source = buildExplorerSource(d);
    if (fromKey && replaceExplorerSource(fromKey, source)) { return; }
    showExplorerPanel(source);
}
