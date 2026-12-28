<p align="center">
  <img src="src/shared/logo.svg" alt="QueryFox logo" width="112">
</p>

<h1 align="center">QueryFox</h1>

A desktop client for SQL databases, built with Tauri: a Rust backend and a React interface.
There is no server to run and no account to sign in to. Saved passwords and API keys are kept in the operating system's credential store and are never sent back to the interface.

> Available for Windows and Linux: [download the latest release](https://github.com/kojidev-io/queryfox/releases/latest). Before changing data in an important database, keep a backup. New connections are read-only by default.

<p align="center">
  <img src="docs/screenshots/query-editor.png" alt="SQL editor with ten open connections labelled development, staging and production, and a query result">
</p>

| Table data | ER diagram |
| --- | --- |
| ![Rows of an orders table with filters and export](docs/screenshots/table-data.png) | ![ER diagram of six related tables](docs/screenshots/er-diagram.png) |

![Editing rows of an orders table: one changed cell, two rows marked for deletion, and the details of the selected value](docs/screenshots/editing.png)

<p align="center">
  <img src="docs/screenshots/dark-mode.png" alt="The SQL editor in the dark theme">
</p>

## Download

1. Open the [latest release](https://github.com/kojidev-io/queryfox/releases/latest).
2. Download one file for your system.

### Windows

Run it: `x64` for 64-bit Windows (almost every PC), `x86` for 32-bit Windows.
   - `-setup.exe` installs for your own account and needs no administrator rights.
   - `.msi` installs for the whole computer (for IT deployment) and needs administrator rights.

Install only one of the two; uninstall the other first. It needs Windows 10 or 11. The installer is not code-signed yet: if Windows SmartScreen appears, choose **More info**, then **Run anyway**.

### Linux (64-bit)

- `.AppImage` runs on most distributions without installing: `chmod +x QueryFox_*.AppImage`, then run it.
- `.deb` for Debian, Ubuntu and derivatives: `sudo apt install ./QueryFox_*.deb`
- `.rpm` for Fedora and derivatives: `sudo dnf install ./QueryFox-*.rpm`

Saving passwords needs a running Secret Service provider such as GNOME Keyring or KWallet. Desktop environments like GNOME and KDE Plasma include one; a bare window manager may not.

## Features

- Connects to database servers and local database files
- Saved connections with TLS options, a read-only mode and development / staging / production labels
- A sidebar grouped by environment, with favorite connections and tables, and menus to open, query, export or copy them
- Duplicate a connection, or copy its connection string (without the password)
- Connections through an SSH tunnel, signing in with a password or a private key
- An editor for a whole connection or for a single schema
- Explorer for schemas, tables and routines, with table structure, DDL and ER diagram views
- Optional AI assistance: turn a question into SQL, explain a statement or fix one that failed, with the chat kept per connection
- Checks for a new version at start-up, and installs a signed update only after you agree
- Interface scale with `Ctrl` `+`, `-` and `0`
- Windows installers (setup `.exe` and MSI, 64-bit and 32-bit; the setup `.exe` is in English or Indonesian) and Linux packages (AppImage, `.deb` and `.rpm`, 64-bit)

## Writing and running SQL

- Syntax highlighting, autocomplete, formatting and `:name` parameters
- Short words expand to a statement: `sel`, `selw`, `selc`, `ins`, `upd`, `del`, `joi` and `cte`
- `Ctrl+K` finds tables, also by column name; `Ctrl`+click a table name in the editor opens it
- Confirmation before statements that change data, row and time limits, and cancel
- Query plans with **Explain**, without running the statement
- Query history and saved queries

## Working with table data

- Infinite scroll, filters, a typed `WHERE` condition, sorting (the primary key in both directions) and counting all rows on request
- A details panel for the selected value or the whole row
- **Copy as** CSV, a Markdown table, an `IN (…)` list or `INSERT` statements
- Export results as CSV, JSON or SQL `INSERT` statements to a file you choose
- On writable connections, edit cells, add rows and delete the rows of the selected cells with `Delete`. Nothing is written until **Save changes** is confirmed. The table needs a primary key.

## Transactions

On a writable connection, **Begin** holds your changes until you press **Commit** or **Rollback**. The confirmation of a changing statement also offers **Run, wait for Commit**.

- After 5 minutes without a statement the banner warns, and after 30 minutes the transaction is rolled back.
- Plain **Run** outside a transaction commits immediately.
- On MySQL and MariaDB, statements that commit on their own, such as `CREATE` or `TRUNCATE`, are refused while a transaction is open. Changes to MyISAM tables cannot be rolled back.

## AI assistance

![The AI assistant beside the SQL editor: a question, the suggested statement and the rows it returned](docs/screenshots/ai-assistant.png)

AI is off until you add a provider under **AI settings** (also in `Ctrl+K`). Use Claude, or any OpenAI-compatible server (OpenAI, Google Gemini, OpenRouter, a local Ollama). You bring your own API key; an API key is billed separately from a chat subscription. Answers can be in English or Indonesian and are never run for you.

Sent to the provider: table and column names with their types and foreign keys, your question, the SQL you ask about, and database error messages with quoted values removed. Row data is never sent. With **Mask values** on (the default), text values, comments, numbers of four or more digits, and emails or quoted values in questions are replaced with stand-ins before sending and restored in the answer; **See what is sent** shows the exact text. Masking is pattern-based: a name typed into a question without quotes is not recognised. Table names alone can be sensitive: use a local model if they must not leave your network.

## Where data is stored

| What | Windows | Linux |
| --- | --- | --- |
| Connections, history, saved queries, AI settings | `%APPDATA%\cloud.kojidev.queryfox\queryfox.db` | `~/.local/share/cloud.kojidev.queryfox/queryfox.db` |
| Database passwords, SSH secrets, AI API key | Credential Manager, service `cloud.kojidev.queryfox` | Secret Service keyring, service `cloud.kojidev.queryfox` |

Favorites and the AI chat of each connection (the last 50 exchanges) are kept in the application's web storage on the same computer. **Clear** in the AI panel removes a chat, and deleting a connection removes both.

Query history and the drafts of open editors keep the text of your statements, including values typed into them. Passwords that QueryFox recognises, as in `PASSWORD '…'`, `IDENTIFIED BY` or a connection string, are written as `<hidden>`. Recognition is pattern-based, entries stored by versions up to 1.6.0 are not rewritten, and queries you save yourself are kept as typed. You can clear the history from its dialog.

## Security

- **SQLite:** a connection is a file on your computer, so it has no password, TLS or SSH tunnel. In read-only mode the file is opened so that nothing can be written.
- **TLS:** `verify-full` checks the certificate and the host name. `require` encrypts but does not verify the server, and `disable` does not encrypt.
- **SSH:** the server's host key is remembered on the first connection, and a changed key is refused until you enter the SSH password or key again.
- **Read-only mode:** statements that could write are rejected, and the database session is also set to read-only.
- **Writable connections:** statements that change data ask first. A statement that looks like a read but turns out to write is rolled back and asks too. On a production connection, a high-risk statement such as `DELETE` without a real condition asks you to type the connection name.
- **Table filters:** a typed `WHERE` condition and table browsing keep nothing they change.
- **What cannot be undone:** effects outside the database session, for example through `dblink`, are not covered by any of the above.
- **One statement per run:** several statements in one request are rejected. A consequence is that MySQL `CREATE PROCEDURE` or trigger bodies containing `;` cannot be run.
- **Schema editors** are a guard rail, not a permission system. Use database grants to enforce access.
- **Limits:** by default a query returns at most 1,000 rows and is stopped after 30 seconds. Both can be changed under **Query limits**, up to 100,000 rows and 600 seconds; a result also stops at about 20 MB.

## Supported databases

PostgreSQL 12 or newer, MySQL 5.7 or newer, MariaDB 10.6 or newer, and SQLite (database files; the SQLite library is built into the app).

## Build from source

For development only. To use the app, [download a release](#download).

### Requirements

- [Rust](https://rustup.rs) 1.94 or newer
- [Node.js](https://nodejs.org) and [pnpm](https://pnpm.io) 12

On Windows:

- Windows 10 or 11 with the WebView2 runtime (included in Windows 11)
- The MSVC Rust toolchain
- Visual Studio Build Tools with the "Desktop development with C++" workload

On Debian or Ubuntu (22.04 or newer):

```sh
sudo apt install build-essential curl wget file pkg-config libwebkit2gtk-4.1-dev libssl-dev libdbus-1-dev libxdo-dev libayatana-appindicator3-dev librsvg2-dev patchelf xdg-utils
```

On Arch and derivatives:

```sh
sudo pacman -S --needed base-devel curl wget file webkit2gtk-4.1 openssl dbus xdotool libappindicator-gtk3 librsvg patchelf xdg-utils
```

### Getting started

```sh
pnpm install
pnpm tauri dev
```

To build the installers or packages for the system you are on:

```sh
pnpm tauri build
```

The results are in `src-tauri/target/release/bundle/`, under `msi/` and `nsis/` on Windows, or `appimage/`, `deb/` and `rpm/` on Linux. A Linux build only runs on systems with the same glibc or newer, so publish the ones from GitHub Actions (built on Ubuntu 22.04). On Arch-based systems the AppImage step can fail while stripping libraries; run it as `NO_STRIP=true pnpm tauri build`. For 32-bit Windows installers, run `rustup target add i686-pc-windows-msvc` once, then `pnpm tauri build --target i686-pc-windows-msvc`; they land under `src-tauri/target/i686-pc-windows-msvc/`. Pushing a `v*` tag builds Windows and Linux on GitHub Actions and attaches the files to a draft release.

### Checks

```sh
pnpm typecheck
pnpm test
cd src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

### Project layout

```
src/                 React interface
  app/               application shell
  features/          one folder per screen or feature
  shared/            API client, common components, logo
test/                interface tests
src-tauri/src/
  ai/                providers, prompts, value masking and schema context
  commands/          everything the interface is allowed to ask for
  db/                drivers, SSH tunnel, query execution and metadata
  sql/               working with SQL text, no database access
  store/             saved connections, history, saved queries and secrets
```

## License

© 2026 kojidev-io. All rights reserved.
