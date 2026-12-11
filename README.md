<div align="center">

<img src="images/icon.png" alt="SQL Script Toolkit" width="110" />

# SQL Script Toolkit

**The SSMS & DBA toolkit inside Visual Studio Code.**

Browse and script SQL Server objects, compare databases across servers with one-click deploy and local Change History / Revert, search T-SQL & Agent jobs, manage SQL Server Agent jobs, and monitor live server activity—without leaving VS Code.

[![Visual Studio Marketplace Version](https://vsmarketplacebadges.dev/version-short/JohanselSantos.sql-script-toolkit.svg?style=flat-square&color=007ACC)](https://marketplace.visualstudio.com/items?itemName=JohanselSantos.sql-script-toolkit)
[![Visual Studio Marketplace Installs](https://vsmarketplacebadges.dev/installs-short/JohanselSantos.sql-script-toolkit.svg?style=flat-square&color=2da44e)](https://marketplace.visualstudio.com/items?itemName=JohanselSantos.sql-script-toolkit)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)
[![SQL Server 2008+](https://img.shields.io/badge/SQL%20Server-2008%2B-cc2927?style=flat-square)](#requirements)
[![No Telemetry](https://img.shields.io/badge/Telemetry-None-2da44e?style=flat-square)](#security-and-privacy)

[Script Explorer](#1-script-explorer-ctrlalte) · [Compare & Deploy](#compare--deploy-cross-database--cross-server) · [Change History](#local-change-history--one-click-revert) · [Search Code](#search-code-sql-objects--agent-jobs) · [Job Monitor & Editor](#2-sql-server-agent--job-activity-monitor--editor-ctrlaltj) · [Activity & Performance](#3-activity--performance-ctrlaltp) · [Settings](#extension-settings)

</div>

---

## Why SQL Script Toolkit?

If you use VS Code instead of **SQL Server Management Studio (SSMS)** or **Azure Data Studio**, you still miss everyday DBA workflows: multi-object scripting, cross-server schema comparison, searching code across procedures and jobs, editing SQL Agent jobs, and seeing what is blocking the server right now.

**SQL Script Toolkit** brings all of them directly into VS Code:

| Capability | What you get | Shortcut |
| --- | --- | --- |
| **Script Explorer — Browse** | Filter, preview with inline Find, multi-select, export to tabs or `.sql` files, and complete table DDL | `Ctrl+Alt+E` |
| **Script Explorer — Compare** | Compare databases (same or cross-server), inspect VS Code diffs, deploy safely, backup objects, and **Revert** from local history | `Ctrl+Alt+E` |
| **Script Explorer — Search Code** | Search T-SQL objects **and** SQL Agent job steps using text or `%` wildcards, then jump directly to the line or step | `Ctrl+Alt+E` |
| **Job Activity Monitor & Editor** | Monitor jobs, schedules, and history; start/stop/enable/delete; create, **Edit**, and **Duplicate** jobs transactionally | `Ctrl+Alt+J` |
| **Activity & Performance** | Live CPU, memory, disk I/O, per-database charts, blocking tree, SQL preview, open-transaction highlights, and **Kill Session** | `Ctrl+Alt+P` |
| **Quick Access Commands** | Command-palette pickers to script a single object or compare two objects side by side in seconds | `Ctrl+Alt+G` / `Ctrl+Alt+C` |

---

## Zero-Friction Setup & Safe by Design

- **Reuses your `mssql.connections`:** Reads connection profiles from the official Microsoft [SQL Server (`mssql`)](https://marketplace.visualstudio.com/items?itemName=ms-mssql.mssql) extension automatically—no duplicate profile setup.
- **SQL Server 2008 and later:** Uses standard system views and DMVs (no Query Store required, no agents, nothing to install on your server).
- **Color-coded environment pills:** Assign custom colors to `PROD`, `QA`, and `DEV` profiles so you never confuse environments.
- **Read-only until you decide:** Browsing, comparing, searching, and monitoring run `SELECT` queries only. Server-changing operations always require explicit confirmation.
- **Protected deployments & recovery:** Existing tables (`Different` / `Only in Target`) are locked from automated alter/drop during Compare deployments; every applied change saves a local `.sql` snapshot in **Change History** (with optional Target database backups) so you can diff or revert anytime.
- **100% private:** Zero telemetry. SQL Login passwords are stored encrypted in VS Code's Secret Storage; Windows Authentication uses integrated security via `sqlcmd`.

---

## Feature Walkthrough

### 1. Script Explorer (`Ctrl+Alt+E`)

A full-size workspace with three integrated modes—**Browse**, **Compare**, and **Search Code**—plus an independent connection per profile and header **Reload** / **Change Connection** buttons.

#### Browse & Multi-Object Scripting

- Lists **Tables, Views, Stored Procedures, Functions, Triggers, Synonyms, Sequences, User-Defined Types, and CLR Assemblies** with instant type pills and `%` wildcard filtering.
- Multi-select objects across pages (pinned in a dedicated **Selected** section), preview generated T-SQL live with an inline **Find** bar, toggle `ALTER` instead of `CREATE` and `USE [database]`, drag to resize panes, and open in SQL tabs or export to a folder (single combined file or one file per object).
- Jump straight from a trigger or object workflow into related SQL Agent automation with **Go to Job**.

![Script Explorer — Browse and Multi-Object Scripting](images/demos/browse.gif)

<details>
<summary>Screenshot: Browse & Live SQL Preview</summary>

![Script Explorer Browse Screenshot](images/screenshots/script-explorer-browse.png)

</details>

---

#### Compare & Deploy (Cross-Database & Cross-Server)

- Compare any two databases—on the same instance or across different servers—after filtering down to the exact object types and objects you care about.
- Inspect results grouped by **Different**, **Only in Source**, **Only in Target**, and **Same**, open VS Code's native **Diff** editor or **View** scripts, open the combined deployment script (**Open Script**), or execute **Apply to Target...** with concurrency detection (halts and offers **Compare Again** if any object changed in Source or Target after comparison), real-time progress, and instant **Cancel**.
- **Target Database Backups (`sqlScriptToolkit.compareDbBackupEnabled`):** Optionally create backup copies (`_BK[YYYYMMDDHHMM]` or custom pattern) of altered/dropped procedures, functions, views, and synonyms inside the Target database before deploying, with conflict resolution (**Skip**, **Replace**, or **Create new** `_1`, `_2`...). You can also hide backup objects during future comparisons (`sqlScriptToolkit.compareHideBackupObjects`).
- **Table safety guard:** Existing tables (`Different` or `Only in Target`) cannot be automatically altered or dropped—inspect them via **Diff** and migrate manually.

![Script Explorer — Compare & Deploy](images/demos/compare.gif)

<details>
<summary>Screenshots: Select Objects & Apply to Target</summary>

| Pick objects to compare | Review differences & apply with backups |
| --- | --- |
| ![Select objects to compare](images/screenshots/script-explorer-compare-select.png) | ![Compare results and Apply to Target](images/screenshots/script-explorer-compare-deploy.png) |

</details>

---

#### Local Change History & One-Click Revert

- Enabled by default (`sqlScriptToolkit.compareLocalHistoryEnabled`), saving the previous Target definition locally before every deployment (auto-cleaning folders older than `sqlScriptToolkit.compareLocalHistoryRetentionDays`, 60 days by default).
- Open **Change History** right inside Compare to filter recent days, browse deployments grouped by date and `Source -> Target`, **Diff** any archived snapshot against the live Target database, **Open in SQL Tab**, or **Revert** with confirmation (capturing a pre-revert snapshot before executing and marking reverted items with their timestamp).

![Script Explorer — Local Change History & Revert](images/demos/change-history.gif)

<details>
<summary>Screenshot: Change History Tree & Revert Actions</summary>

![Change History Screenshot](images/screenshots/script-explorer-change-history.png)

</details>

---

#### Search Code (SQL Objects + Agent Jobs)

- Search across **Stored Procedures, Functions, Views, Triggers, and SQL Server Agent Jobs** (names + step commands) using plain text or SQL `LIKE` `%` wildcards (escape literal `%` with `\%`).
- Refine with **Match Case**, **Whole Word**, and combinable type filters (selecting only **Jobs** searches Agent jobs without even needing to pick a database), expand inline matched lines/steps, and jump straight to the matching line with **Open in SQL Tab** or open the Job Editor via **Go to Job** / **Go to Step**.

![Script Explorer — Search Code](images/demos/search-code.gif)

<details>
<summary>Screenshot: Search Results Across Views & SQL Agent Jobs</summary>

![Search Code Screenshot](images/screenshots/script-explorer-search-code.png)

</details>

---

### 2. SQL Server Agent — Job Activity Monitor & Editor (`Ctrl+Alt+J`)

**Job Activity Monitor**
- Track status, last run outcome, duration, and next scheduled run across every SQL Server Agent job with quick status filters, counters, search, and auto-refresh.
- Expand any job to inspect its owner, category, description, plain-English schedules, step definitions, and grouped SSMS-style execution history (disabled jobs and schedules stand out clearly).
- Run **Start Job**, **Stop Job**, **Enable / Disable**, **Duplicate Job**, **Edit Job**, or **Delete Job** from the header or `···` menu—always after confirmation.

**Transactional Job Editor (New, Edit & Duplicate)**
- **General:** Searchable **Owner** and **Category** pickers (no typos or invalid logins), description, and enabled state.
- **Steps:** Add, edit, duplicate, reorder, and remove steps with a roomy T-SQL command editor, searchable database list, success/failure flow validation (ensuring the last step never targets "Go to the next step"), retry settings, start step selection, **Open in SQL Tab**, and **Copy Command**.
- **Schedules & Notifications:** Full SSMS schedule builder (daily, weekly, monthly by day or relative weekday, one-time, Agent startup, idle CPU, intra-day intervals with active dates) plus email operator, Windows Event Log, and auto-delete notifications. **Duplicate Job** creates brand-new independent schedules so edits never affect the original job.
- **Atomic save:** Everything applies in one transaction, with concurrent-edit detection if the job changed on the server while you were editing.

![Job Activity Monitor & Editor](images/demos/jobs.gif)

<details>
<summary>Screenshots: Job Activity Monitor & Step Editor</summary>

| Job Activity Monitor | Job Editor — Steps & Flow |
| --- | --- |
| ![Job Activity Monitor](images/screenshots/job-activity-monitor.png) | ![Job Editor Step](images/screenshots/job-editor-step.png) |

</details>

---

### 3. Activity & Performance (`Ctrl+Alt+P`)

Built to answer *"Why is SQL Server slow right now?"* using dynamic management views (compatible back to SQL Server 2008):

- **Health KPIs & Zoomable Charts:** CPU %, Memory Used, Page Life Expectancy, Batch Requests/sec, active Connections, and Blocked Sessions (hover any card for an explanation; click charts to expand).
- **Resource Usage by Database:** CPU, Memory (buffer pool, on demand), and Disk I/O breakdown charts plus a sortable, resizable **Databases** grid with size, read/write MB/s, R/W latency, and active/blocked counts.
- **Live Process Monitor:** Readable **Blocking Chains** tree highlighting head blockers in red, active vs sleeping filter pills, idle sessions holding **open transactions** highlighted, inline SQL previews (with one-click full query viewer), and **Kill Session** showing exact login, host, database, and SQL before confirming.
- **Smart Auto-Refresh:** Configurable 15–120s interval that automatically pauses when the panel tab is hidden.

![Activity & Performance Live Dashboard](images/demos/activity.gif)

<details>
<summary>Screenshots: Server Health Dashboard & Process Monitor</summary>

| Overview & Resource Charts | Databases & Process Monitor |
| --- | --- |
| ![Activity Performance Overview](images/screenshots/activity-performance-overview.png) | ![Activity Performance Processes](images/screenshots/activity-performance-processes.png) |

</details>

---

### 4. Quick Access Commands (`Ctrl+Alt+G` & `Ctrl+Alt+C`)

Prefer fast Command Palette workflows?

- **Get Objects (Quick Access)** (`Ctrl+Alt+G`): Pick a database (and optionally filter by object type first via `sqlScriptToolkit.askObjectType`) to open complete DDL in a new SQL editor tab. Includes tables (columns, PK, FK, UK, check/default constraints, indexes, triggers), views, procedures, functions, triggers, synonyms, sequences, types, and CLR assemblies.
- **Compare Objects (Quick Access)** (`Ctrl+Alt+C`): Pick Source and Target databases (same server or cross-server) to open a side-by-side VS Code diff editor—comparing by `sameName`, `different` (e.g. `sp_a` vs `sp_b`), or `ask` every time.
- **Refresh Connection (Quick Access)** (`Ctrl+Alt+R`): Reset the cached Quick Access connection and switch profile/database on demand.

---

## Getting Started

1. Make sure you have at least one SQL Server profile configured in `mssql.connections` (via the [SQL Server (`mssql`)](https://marketplace.visualstudio.com/items?itemName=ms-mssql.mssql) extension or directly in `settings.json`).
2. Press `Ctrl+Alt+E` (or run **SQL Script Toolkit - Script Explorer** from the Command Palette `F1` / `Ctrl+Shift+P`).
3. Choose a connection profile:
   - **One profile:** selected automatically.
   - **SQL Server Authentication:** prompts for the password once and saves it encrypted in VS Code Secret Storage.
   - **Windows Authentication:** connects automatically via `sqlcmd`.

---

## Commands & Keyboard Shortcuts

| Command | Default shortcut | Legacy shortcut* | What it does |
| --- | --- | --- | --- |
| **SQL Script Toolkit - Script Explorer** | `Ctrl+Alt+E` | – | Opens Script Explorer (**Browse**, **Compare**, **Search Code**). |
| **SQL Script Toolkit - Get Objects (Quick Access)** | `Ctrl+Alt+G` | `Ctrl+T` | Quick-picks a database object and opens its script in a new SQL tab. |
| **SQL Script Toolkit - Compare Objects (Quick Access)** | `Ctrl+Alt+C` | `Ctrl+K` | Compares an object between two databases in VS Code's diff editor. |
| **SQL Script Toolkit - Refresh Connection (Quick Access)** | `Ctrl+Alt+R` | – | Resets the cached Quick Access connection and picks a new profile/DB. |
| **SQL Script Toolkit - Job Activity Monitor** | `Ctrl+Alt+J` | – | Opens the SQL Server Agent Job Monitor & Editor panel. |
| **SQL Script Toolkit - Activity & Performance** | `Ctrl+Alt+P` | – | Opens the live Activity & Performance dashboard panel. |

\* On first use, you can choose between the current (`Ctrl+Alt+*`) or legacy (`Ctrl+T` / `Ctrl+K`) shortcut sets, switchable anytime via `sqlScriptToolkit.useLegacyShortcuts` or VS Code **Keyboard Shortcuts**.

---

## Connection Colors

Assign a distinct color pill per connection profile in `settings.json` (keyed by **profile name**, or server name if unnamed—so multiple profiles on the same server can still have unique colors):

```json
"sqlScriptToolkit.connectionColors": {
  "PROD - Billing": "#e5484d",
  "PROD - Reports": "#f5a524",
  "DEV": "#2da44e"
},
"sqlScriptToolkit.defaultConnectionColor": "#8b7cf6"
```

Changes take effect on panel refresh or immediately when you save `settings.json`.

---

## Requirements

- **VS Code `1.107.0` or later** (or compatible VS Code-based editors).
- **SQL Server `2008` or later** (Sequences require SQL Server `2012+`).
- At least one connection profile in `mssql.connections` (SQL Login or Windows Integrated Authentication).
- **Windows Authentication only:** `sqlcmd` must be installed and available in your `PATH` (or configured via `sqlScriptToolkit.sqlcmdPath`). You can install it with `winget install sqlcmd`.
- **Server permissions:**
  - **Activity & Performance:** `VIEW SERVER STATE` (plus `ALTER ANY CONNECTION` to kill sessions).
  - **Job Activity Monitor:** `SQLAgentReaderRole` on `msdb` (plus `SQLAgentOperatorRole`, job ownership, or `sysadmin` to run/modify jobs; changing a job's owner requires `sysadmin`).

---

## Table Scripts Order

Generated table scripts output `CREATE TABLE` columns followed, using your configured batch separator (`GO` by default), by constraints and dependent objects in this order:

1. Primary Key
2. Foreign Keys
3. Unique Constraints
4. Check Constraints
5. Default Constraints
6. Indexes *(toggle via `sqlScriptToolkit.includeTableIndexes`)*
7. Triggers *(toggle via `sqlScriptToolkit.includeTableTriggers`)*

---

## Extension Settings

| Setting | Default | Description |
| --- | --- | --- |
| `sqlScriptToolkit.defaultPort` | `1433` | Port used when a profile does not specify one. |
| `sqlScriptToolkit.includeDatabase` | `true` | Add `USE [database]` and the batch separator at the top of generated and compared scripts. |
| `sqlScriptToolkit.batchSeparator` | `GO` | Batch separator placed after `USE [database]`, between table DDL sections, and in Job Editor **Open in SQL Tab**. |
| `sqlScriptToolkit.useAlter` | `false` | Use `ALTER` instead of `CREATE` in generated scripts (procedures, functions, triggers, views). |
| `sqlScriptToolkit.clearConnectionAfterGenerateScript` | `false` | **[Quick Access only]** Forget the cached Quick Access connection after generating or comparing an object. |
| `sqlScriptToolkit.compareObjectMode` | `sameName` | **[Quick Access only]** Quick Access compare target mode: `sameName`, `ask`, or `different`. |
| `sqlScriptToolkit.compareSameTypeOnly` | `false` | **[Quick Access only]** Filter second-object picker in Compare Objects (Quick Access) to the same object type. |
| `sqlScriptToolkit.askObjectType` | `false` | **[Quick Access only]** Ask for object type before listing objects in Quick Access commands (recommended for large databases). |
| `sqlScriptToolkit.includeTableIndexes` | `true` | Include table indexes in generated and compared table scripts. |
| `sqlScriptToolkit.includeTableTriggers` | `true` | Include table triggers in generated and compared table scripts. |
| `sqlScriptToolkit.requestTimeout` | `60` | Query timeout in seconds (`0` = no limit; connection timeout is `30s`). |
| `sqlScriptToolkit.activityRefreshSeconds` | `60` | Auto-refresh interval for Activity & Performance (`15`, `30`, `45`, `60`, `90`, or `120`). |
| `sqlScriptToolkit.connectionColors` | `{}` | Color per connection profile pill. |
| `sqlScriptToolkit.defaultConnectionColor` | `#8b7cf6` | Default connection pill color for unlisted profiles. |
| `sqlScriptToolkit.compareDbBackupEnabled` | `false` | Allow creating backup copies of altered/dropped routines, views, and synonyms in the Target database during Compare Apply. |
| `sqlScriptToolkit.compareBackupSuffix` | `BK[YYYYMMDDHHMM]` | Suffix appended after `_` for Target DB backups during Compare Apply (place date tokens inside `[...]`, e.g. `BK[YYYYMMDDHHMM]`, `DDL_[YYMMDD]`). |
| `sqlScriptToolkit.compareHideBackupObjects` | `false` | Hide objects matching `sqlScriptToolkit.compareBackupSuffix` when loading objects in Script Explorer Compare. |
| `sqlScriptToolkit.compareStopOnError` | `true` | Stop applying remaining Compare changes to the Target database on the first execution error. |
| `sqlScriptToolkit.compareLocalHistoryEnabled` | `true` | Save a local `.sql` snapshot before applying Compare changes or reverting from Change History. |
| `sqlScriptToolkit.compareLocalHistoryRetentionDays` | `60` | Automatically remove local Change History day folders older than this many days (`0` = keep forever). |
| `sqlScriptToolkit.compareLocalHistoryPath` | `""` | Base folder for `SQL Script Toolkit/Script Explorer/Compare/Changelog` (empty uses `LocalAppData` on Windows or extension storage on macOS/Linux). |
| `sqlScriptToolkit.sqlcmdPath` | `sqlcmd` | Path to `sqlcmd` executable (Windows Authentication only). |
| `sqlScriptToolkit.sqlcmdTrustServerCertificate` | `true` | Pass `-C` to `sqlcmd` to trust the server certificate (Windows Authentication only). |
| `sqlScriptToolkit.useLegacyShortcuts` | `false` | Use legacy `Ctrl+T` / `Ctrl+K` shortcuts instead of `Ctrl+Alt+G` / `Ctrl+Alt+C`. |

---

## Security and Privacy

- **Zero telemetry:** The extension communicates only with the SQL Server instances you select.
- **Encrypted credentials:** SQL Login passwords live in VS Code Secret Storage—never in `settings.json`. Failed logins clear the stored secret and re-prompt.
- **TLS behavior:** Connections are encrypted with `trustServerCertificate` enabled by default for internal/self-signed servers.
- **Workspace trust:** Disabled in untrusted workspaces since it reads connection profiles and can invoke integrated authentication.

---

## Troubleshooting

| Symptom / Message | Resolution |
| --- | --- |
| `No connection profiles found in mssql.connections` | Add a connection profile using the SQL Server (`mssql`) extension or manually in `settings.json`. |
| `Authentication type "..." is not supported` | Only **SQL Login** and **Windows (Integrated)** authentication are supported; Microsoft Entra ID (MFA) is not supported. |
| `sqlcmd not found` | Install `sqlcmd` (`winget install sqlcmd`) or set `sqlScriptToolkit.sqlcmdPath`. |
| `Timeout: Request failed to complete...` | Increase `sqlScriptToolkit.requestTimeout`. |
| `Object "..." does not exist in the second database` | Schema and object name didn't match; use *Choose object to compare against* in Quick Access or compare in Script Explorer. |
| Permission error in Activity & Performance | Ensure the login has `VIEW SERVER STATE` (and `ALTER ANY CONNECTION` for **Kill Session**). |
| Permission error in Job Activity Monitor | Ensure the login has `SQLAgentReaderRole` on `msdb` (or `SQLAgentOperatorRole` / `sysadmin` to run and modify jobs). |
| *Save Changes* fails on job owner | Changing a job's owner requires `sysadmin`. |
| Login fails after a password change | Run **Refresh Connection (Quick Access)** (`Ctrl+Alt+R`) or **Change Connection** inside any panel to enter the new password. |

---

## Known Limitations

- Object comparison matches by `schema.name`; schemas must match unless you explicitly pick another target object in Quick Access Compare.
- Table scripts omit index fill factors, filegroups, partitions, columnstore/XML/spatial indexes, and `SPARSE` column options.
- User-defined table types (`CREATE TYPE ... AS TABLE`) include columns, primary keys, and unique constraints, but not default or check constraints (regular tables include all constraints).
- CLR assembly scripts embed hexadecimal binaries and can be large.
- In Activity & Performance, **CPU History** reads SQL Server's ring buffer (~1 sample/min); Disk I/O & Batch rates populate from the second refresh; **Memory by Database** queries the buffer pool only when requested; **CPU by Database** estimates delta CPU since the previous sample.
- In Job Editor, reordering or inserting steps mid-list rebuilds job steps (clearing per-step "last run" history while preserving step configuration). Alerts, proxies, and NetSend/Page notifications are not managed. Editing a shared schedule updates all jobs linked to it.
- In Script Explorer Compare, **Apply to Target** executes one object at a time (ordered coarsely: types, sequences, synonyms, functions, views, procedures, triggers) without a global rollback transaction or deep dependency graph; previously applied objects stay applied if an error stops execution.
- Reverting a `SEQUENCE` from Change History recreates it from the saved script rather than preserving its runtime value; reverting a `TYPE` fails if tables/routines depend on it; `TABLE` and `ASSEMBLY` objects created in Target must be dropped manually.
- Windows Authentication (`sqlcmd`) has a ~30,000-character command-line save limit in Job Editor; use SQL Login for very large job step commands. Standalone lines matching `batchSeparator` inside comments/strings act as batch boundaries (and `:`, `EXIT`, `QUIT` lines are interpreted by `sqlcmd`).

---

## Migrating from SQL Script Generator / SQL Script Compare

**SQL Script Toolkit** supersedes both extensions. Uninstall the old extensions to avoid duplicate commands, and migrate settings to the unified `sqlScriptToolkit.*` prefix:

- *SQL Script Generator* → **SQL Script Toolkit - Get Objects (Quick Access)**
- *SQL Script Compare* → **SQL Script Toolkit - Compare Objects (Quick Access)**
- Legacy `Refresh Connection` shortcuts continue working (`includeUseDatabase` is now `sqlScriptToolkit.includeDatabase`, and both clear-connection options are now `sqlScriptToolkit.clearConnectionAfterGenerateScript`).

---

## Feedback, Issues & Release Notes

- Found a bug or have a feature request? [Open an issue on GitHub](https://github.com/jsantos1402/sql-script-toolkit/issues).
- Full version history is available in [CHANGELOG.md](CHANGELOG.md).
