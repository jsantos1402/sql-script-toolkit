# Change Log

All notable changes to the "sql-script-toolkit" extension will be documented in this file.

The format is based on [Keep a Changelog](http://keepachangelog.com/).

## [2.1.0] - 2026-12-11

### Added

- **Compare Concurrency Protection:** Clicking **Apply to Target...** now re-reads both Source and Target definitions and compares them against the definitions captured during the comparison. If any selected object was modified, created, or dropped in either Source or Target after comparing (including `Only in Source` now existing in Target, `Only in Target` now existing in Source or altered/dropped in Target, or `Different` altered/dropped on either side), deployment stops before execution and offers **Compare Again**.
- **Pinned Selected List in Compare:** Selected objects in Compare setup now stay pinned in a **Selected (N)** section at the top of the table (matching Browse mode), making it easy to inspect or deselect chosen items across filters and pages—including after clicking **Back to Selection**.
- **Resizable Objects Panel in Browse:** Added a horizontal drag resizer between the objects list and the script preview in Script Explorer Browse so you can widen or narrow the objects panel while the code preview width adjusts automatically without overlapping.
- **Auto-Close Bottom Panel on Open:** Opening or revealing **Script Explorer**, **Job Activity Monitor**, **Job Editor**, or **Activity & Performance** now automatically closes VS Code's bottom panel (Terminal, Output, Query Results, etc.) for maximum workspace height; users can still re-open it manually anytime.

### Changed

- **Quick Access Settings Clarity:** Settings that apply exclusively to Quick Access commands (`askObjectType`, `compareObjectMode`, `compareSameTypeOnly`, and `clearConnectionAfterGenerateScript`) are now clearly labeled **`[Quick Access only]`** in Settings so they are not confused with Script Explorer settings.

### Fixed

- **Search Code in SQL Agent Jobs:** Fixed Search Code not searching inside SQL Server Agent job step commands (`msdb.dbo.sysjobsteps.command`). Step command matches now appear with line snippets, jump to the exact step via **Go to Step**, and highlight inside the Job preview.

## [2.0.0] - 2026-12-08

> **Major Milestone Release:** Introduces **Script Explorer** (`Ctrl+Alt+E`) with integrated **Browse**, **Compare & Deploy** (with local **Change History & Revert** and optional Target DB backups), **Search Code** across SQL objects and Agent jobs, and **Duplicate Job** in the Job Activity Monitor.

### Highlights

| Feature | Summary |
| --- | --- |
| **Script Explorer — Browse** | Smart database selector, `%` wildcard filtering, pinned **Selected** objects, multi-object preview with inline **Find**, resizable split pane, and bulk tab/folder export. |
| **Script Explorer — Compare & Deploy** | Cross-DB and cross-server diff & deploy, optional Target DB backups, conflict resolution modal, and one-click **Cancel**. |
| **Local Change History & Revert** | Automatic `.sql` snapshots before every deployment with built-in **Diff**, **Open in SQL Tab**, and safe **Revert**. |
| **Search Code** | Instant search across procedures, functions, views, triggers, **and SQL Agent job steps** with direct **Go to Job** / **Go to Step** navigation. |
| **Duplicate Job** | Clone any SQL Server Agent job cleanly with brand-new independent schedules. |

![Script Explorer — Browse & Multi-Object Scripting](images/demos/browse.gif)

---

### Added

#### Script Explorer (`Ctrl+Alt+E`)
- **Unified multi-profile workspace:** One panel per connection profile with its own color pill and top-right **Reload** (resets the panel to initial state and retries loading databases) and **Change Connection** actions.
- **Browse mode:**
  - Smart searchable database dropdown (`Tab` / `Enter` navigation and automatic focus flow), SQL `LIKE` `%` wildcard name search, combinable object-type & schema filter pills, **Top** page size + **Show All**, and a pinned **Selected** section.
  - Live SQL preview with 4-space tab indentation, in-preview **Find** (`Ctrl+F`), resizable vertical height, **ALTER instead of CREATE**, **USE [database]**, and **Save to Folder** (per-object files or single timestamped `.sql` file).
- **Compare mode:**
  - Compare two databases on the same instance or across servers after filtering down to specific object types and items.
  - Filter results by combinable status pills (**All**, **Different**, **Only in Source**, **Only in Target**, **Same**) and `%` name search; open VS Code **Diff**, **View**, combined **Open Script**, or **Apply to Target...** with progress overlay and real-time **Cancel**.
  - **Target Database Backups:** Optional per-row **Backup** / **Backup All** copies for altered or dropped procedures, functions, views, and synonyms (`sqlScriptToolkit.compareDbBackupEnabled`, `sqlScriptToolkit.compareBackupSuffix`, and conflict modal to **Skip**, **Replace**, or **Create new** `_1`, `_2`...). Triggers stay in Local Change History to avoid active duplicate triggers.
  - **Hide Backup Objects:** Optionally hide objects matching `sqlScriptToolkit.compareBackupSuffix` when loading Compare object lists (`sqlScriptToolkit.compareHideBackupObjects`).

![Script Explorer — Compare & Deploy](images/demos/compare.gif)

- **Local Change History & Revert:**
  - Automatically archives previous object definitions before applying Compare changes (`sqlScriptToolkit.compareLocalHistoryEnabled`, customizable via `compareLocalHistoryPath` and `compareLocalHistoryRetentionDays`, default 60 days).
  - Browse snapshots grouped by date, server/database pair, change category, and object type (with persistent **Last N days** filter); run live **Diff**, **Open in SQL Tab**, or **Revert** (with pre-revert snapshot safety and timestamp tags).

![Script Explorer — Local Change History & Revert](images/demos/change-history.gif)

- **Search Code mode:**
  - Search inside stored procedures, functions, views, triggers, and **SQL Server Agent jobs** (names, descriptions, step names, and commands) using plain text or SQL `LIKE` `%` wildcards (`\%` for literal `%`), **Match Case**, **Whole Word**, and combinable type pills (selecting **Jobs** alone searches server-wide without needing a database).
  - Expand inline previews and jump straight to the matching line (**Open in SQL Tab**) or Job Editor (**Go to Job** / **Go to Step**), with live **Cancel** that aborts active SQL queries too.

![Script Explorer — Search Code](images/demos/search-code.gif)

#### Job Activity Monitor & Editor
- **Duplicate Job:** Clone any SQL Server Agent job from the `···` menu or expanded job header; schedules are created as **brand-new independent schedules** via `sp_add_jobschedule` so editing either job never affects the other.

#### New Settings
- `sqlScriptToolkit.compareDbBackupEnabled` (default `false`)
- `sqlScriptToolkit.compareBackupSuffix` (default `BK[YYYYMMDDHHMM]`)
- `sqlScriptToolkit.compareHideBackupObjects` (default `false`)
- `sqlScriptToolkit.compareStopOnError` (default `true`)
- `sqlScriptToolkit.compareLocalHistoryEnabled` (default `true`)
- `sqlScriptToolkit.compareLocalHistoryRetentionDays` (default `60`)
- `sqlScriptToolkit.compareLocalHistoryPath` (default `""`)

---

### Changed

- Quick-access Command Palette commands are now consistently named:
  - **SQL Script Toolkit - Get Objects (Quick Access)**
  - **SQL Script Toolkit - Compare Objects (Quick Access)**
  - **SQL Script Toolkit - Refresh Connection (Quick Access)**
- DDL script execution (`CREATE` / `ALTER`) now runs via native TDS batches (`request.batch`) over a shared session pool for SQL Login, and temporary UTF-8 files (`sqlcmd -i`) for Windows Authentication.
- Re-opening an already open Job Editor without targeting a specific step switches back to the **General** tab.
- Upgraded Marketplace metadata and documentation (`README.md`) with animated demos and full-resolution walkthrough screenshots.

---

### Fixed

- Fixed `sqlcmd` failures (`Msg 111: 'ALTER VIEW' must be the first statement in a query batch` and flag-parsing issues) when scripts begin with `--` or `/*` comments.
- Search Code with **Match Case** disabled now enforces a case-insensitive collation across case-sensitive databases, and toggling **Match Case** or **Whole Word** re-runs the active search automatically.
- Fixed Browse preview height alignment with **Show All**, instant Compare cancellation, auto-dismissing status banners, and `Tab` / `Enter` focus flows across all Script Explorer comboboxes.

### Security

- Updated transitive dev dependency `minimatch` (to `>= 11.0.10`, resolved to `11.0.12`) via `overrides` to resolve CVE-2026-141514.

## [1.3.1] - 2026-12-02

### Security

- Updated `cross-spawn` (to 7.1.x, and 6.0.7 for `npm-run-all`).

## [1.3.0] - 2026-11-24

### Added

- **Activity & Performance**: a new panel with the live health of the server. Open it with `SQL Script Toolkit - Activity & Performance` or `Ctrl+Alt+P`.
  - Cards and live charts for CPU, memory, page life expectancy, batch requests/sec, connections and blocked sessions. Hover any of them to see what it means.
  - Pie charts of CPU, memory (buffer pool) and disk I/O by database. Click any chart to open it big, with every database and more data; it keeps updating while it is open.
  - Databases grid with size, read and write MB/s, latency, active and blocked sessions. Sort by any column, resize the columns, pages of 10, **Show All** and a **Top** limit.
  - Process monitor: blocking tree with the head blocker highlighted, preview of the SQL of every session, full SQL on click (copy it or open it in an editor), idle sessions with an open transaction highlighted, and **Kill Session** after a confirmation.
  - Auto-refresh every 15, 30, 45, 60 (default), 90 or 120 seconds, paused while the tab is hidden. New setting `sqlScriptToolkit.activityRefreshSeconds`.
- **Job Editor**: create, edit and delete SQL Server Agent jobs from the Job Activity Monitor, with **New Job**, **Edit Job** and **Delete Job** in the `···` menu.
  - **General**: name, description, enabled, and owner and category picked from searchable lists.
  - **Steps**: add, edit, duplicate, reorder and remove steps; database picked from a searchable list; success and failure flow, retries and start step. The flow is checked before saving (a last step can no longer go to a next step that does not exist). **Open in SQL Tab** opens the command ready to run, with the job and step in a comment, `USE [database]` and your batch separator. **Copy Command** copies it.
  - **Schedules**: the same options as SSMS (recurring daily, weekly or monthly, one time, when SQL Server Agent starts, or when the CPUs are idle; once a day or repeating every N hours, minutes or seconds; start and end dates).
  - **Notifications**: email to an operator, Windows Event Log and Automatically Delete Job.
  - Everything is saved together in one transaction: if something fails, nothing is changed. If someone changed the job meanwhile, you are warned before overwriting.
- One **Job Activity Monitor** and one **Activity & Performance** panel per connection profile, so you can have several servers open at once. Choosing a profile that is already open takes you to its tab.
- A colored pill with the server and the update time in both panels. Set a color per connection profile with the new `sqlScriptToolkit.connectionColors` setting (the key is the profile name, or the server if the profile has no name) and a fallback with `sqlScriptToolkit.defaultConnectionColor`. Changes apply right away.
- Icons for the tabs of the Job Activity Monitor, Activity & Performance and the Job Editor.
- Disabled schedules are highlighted in red, with a **Disabled** tag, in the job details and in the Job Editor.

### Changed

- In the job details, **Open Command** and **Edit Command** are now a single **Go to Step**, which opens the Job Editor on that step.
- A short notice confirms when something is copied.
- The `···` menu of the jobs opens upwards when there is no room below.
- Buttons and titles of the panels follow one capitalization style.
- The changelog now opens by itself only when the major or minor version changes, not with patch updates.
- New README: Get Objects, Compare Objects, the Job Activity Monitor and Activity & Performance are described with the same weight.

### Fixed

- The actions menu of the last job in the Job Activity Monitor was cut off and its options could not be reached.

## [1.2.3] - 2026-11-16

### Security

- Updated transitive dependencies to resolve Dependabot alerts: `@azure/msal-node` (to 7.x) and `minimatch` (to 11.x), enforced through `overrides`.

## [1.2.2] - 2026-11-13

### Fixed

- Job Activity Monitor: the steps of a job that never ran were shown as "Failed". They now show "Never run".

## [1.2.1] - 2026-11-04

### Fixed

- The scripts of user-defined types (alias, table and CLR types) failed with a collation conflict on some databases.
- A lint warning (`eqeqeq`) in the query helpers.

## [1.2.0] - 2026-11-04

### Added

- **Job Activity Monitor**: a new panel to follow the SQL Server Agent jobs of a server. Open it with `SQL Script Toolkit - Job Activity Monitor` or `Ctrl+Alt+J`.
  - Table with name, status, last run, duration and next run. Sortable columns (by name by default).
  - Combinable filters (Failed, Running, Succeeded, Enabled, Disabled) with counters, and a search by name that is kept when refreshing.
  - Auto-refresh every 15, 30, 45, 60 (default), 90 or 120 seconds, with a loading indicator that does not hide the list.
  - Click a job to see its general information (owner, category, creation and modification dates, description), its schedules in plain text, its steps and its history grouped like SSMS (one row per run, with the detail of each step inside).
  - **Open command** opens the command of a step in a new tab, commented out so it cannot be run by accident, with the job, the step and the database it points to.
  - Actions: start, stop, enable and disable a job (always after a confirmation), and copy the job name or ID.
  - **Change connection** button and `SQL Script Toolkit - Job Activity Monitor: Change Connection` command. The monitor keeps its own connection.
- Synonyms, sequences, user-defined types (alias, table and CLR types) and CLR assemblies in Get Objects and Compare Objects.
- Indexes and triggers in the scripts of tables. New settings `sqlScriptToolkit.includeTableIndexes` and `sqlScriptToolkit.includeTableTriggers` (both on by default).
- New setting `sqlScriptToolkit.batchSeparator` (`GO` by default): the separator written after `USE [database]` and at the end of the generated scripts.
- New setting `sqlScriptToolkit.requestTimeout`: seconds to wait for a query (60 by default). Before, the driver's fixed 15 seconds caused timeouts when loading big lists.

### Changed

- The script of a table now has the columns in `CREATE TABLE` and the constraints afterwards with `ALTER TABLE`, in this order: primary key, foreign keys, unique, check and default constraints. Indexes and triggers come last.
- With only one connection profile, the extension no longer asks which profile to use.
- The connection timeout is now 30 seconds.

## [1.1.0] - 2026-10-28

### Added

- **Tables** in Get Objects and Compare Objects. The script includes columns (type, nullability, identity, computed columns, collation), primary keys, unique constraints, defaults, check constraints and foreign keys.
- Compare Objects can now compare against an object with a different name (for example `sp_a` against `sp_b`). New setting `sqlScriptToolkit.compareObjectMode`: same name (default), always ask, or always choose another object.
- New setting `sqlScriptToolkit.compareSameTypeOnly`: when choosing another object to compare, list only objects of the same type. Off by default.
- New setting `sqlScriptToolkit.askObjectType`: ask for the object type (tables, views, stored procedures, functions, triggers) before choosing the object, useful for databases with thousands of objects. Off by default.
- Progress notification while the objects and the scripts are being loaded.

### Changed

- The connection list now looks like the one in the SQL Server (mssql) extension: profile name plus `[server : database : user]`.
- Compare Objects no longer asks whether to use the same server when there is only one connection profile.
- Get Objects no longer leaves an empty line after the final `GO`.

### Fixed

- Saved credentials were discarded and asked again when the connection failed for reasons unrelated to the login (network, timeout, server unavailable). They are now removed only when the server rejects the user or the password.
- Compare Objects no longer shows an empty list when the objects could not be loaded.
- Pressing Esc on the "same server" question now cancels the comparison.
- `useAlter` now converts `CREATE` into `ALTER` reliably: it supports `CREATE PROC`, any casing or spacing, and comments before the statement. Previously it only matched exact uppercase texts and failed silently otherwise.

## [1.0.1] - 2026-10-01

### Fixed

- The extension failed to activate when the old SQL Script Generator or SQL Script Compare extensions were still installed (`command ... already registered`).
- Objects are now listed and looked up with their schema (`schema.name`), so objects with the same name in different schemas are no longer mixed up.

### Added

- On first run, the extension asks whether to use the shortcuts of the previous extensions (`Ctrl+T` and `Ctrl+K`) or the new ones (`Ctrl+Alt+G` and `Ctrl+Alt+C`). Can be changed later with `sqlScriptToolkit.useLegacyShortcuts`.

## [1.0.0] - 2026-09-30

### Added

- Initial release of SQL Script Toolkit, which merges the former SQL Script Generator and SQL Script Compare extensions into one.
- **Get Objects**: browse the procedures, functions, views and triggers of a database and open the script of any of them in a new SQL tab.
- **Compare Objects**: compare the script of an object between two databases in VS Code's diff editor.
- **Refresh Connection** command to forget the current connection and choose a new one.
- Keyboard shortcuts: `Ctrl+Alt+G` (Get Objects), `Ctrl+Alt+C` (Compare Objects) and `Ctrl+Alt+R` (Refresh Connection).
- A single connection shared by both features.
- SQL Server Authentication and Windows Authentication (through `sqlcmd`).
- Connection profiles read from the `mssql.connections` setting.
- Passwords stored in VS Code's secret storage.
- Compatible with VS Code 1.107.0 or later (and VS Code-based editors such as Antigravity IDE).

### Changed

- All settings now live under the `sqlScriptToolkit.*` prefix: `defaultPort`, `includeDatabase`, `useAlter` and `clearConnectionAfterGenerateScript` (shared by both features).
- The object list is now ordered by schema and then by name.