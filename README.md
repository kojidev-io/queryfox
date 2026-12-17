<p align="center">
  <img src="src/shared/logo.svg" alt="QueryFox logo" width="112">
</p>

<h1 align="center">QueryFox</h1>

A desktop database client for **PostgreSQL** and **MySQL**, built with Tauri: a Rust backend and a React interface. It is the desktop version of the self-hosted QueryFox web app.

There is no server to run and no account to sign in to. Saved passwords and API keys are kept in Windows Credential Manager and are never sent back to the interface.

> **Status:** in development (0.1), Windows only. Try it on non-critical data first.

## Download

1. Open the [latest release](https://github.com/kojidev-io/queryfox-desktop/releases/latest).
2. Download one file and run it: `x64` for 64-bit Windows (almost every PC), `x86` for 32-bit Windows.
   - `-setup.exe` installs for your own account and needs no administrator rights.
   - `.msi` installs for the whole computer (for IT deployment) and needs administrator rights.

Install only one of the two; uninstall the other first. It needs Windows 10 or 11. The installer is not code-signed yet: if Windows SmartScreen appears, choose **More info**, then **Run anyway**.

## Features

- Saved connections with TLS options, a read-only mode and development / staging / production labels
- Connections through an SSH tunnel, signing in with a password or a private key
- SQL editor with syntax highlighting, autocomplete, formatting and `:name` parameters
- Confirmation before statements that change data, row and time limits, and cancel
- Query history and saved queries
- An editor for a whole connection or for a single schema
- Explorer for schemas, tables and routines
- Data grid with filtering and sorting, and editing on writable connections (the table needs a primary key)
- Table structure, DDL and ER diagram views
- Optional AI assistance: turn a question into SQL, explain a statement or fix one that failed
- Windows installers (setup `.exe` and MSI, 64-bit and 32-bit)

## AI assistance

AI is off until you add a provider under **AI settings** (also in `Ctrl+K`). Use Claude, or any OpenAI-compatible server (OpenAI, Google Gemini, OpenRouter, a local Ollama). You bring your own API key; an API key is billed separately from a chat subscription. Answers are never run for you.

Sent to the provider: table and column names with their types and foreign keys, your question, the SQL you ask about, and database error messages with quoted values removed. Row data is never sent. With **Mask values** on (the default), text values, comments, numbers of four or more digits, and emails or quoted values in questions are replaced with stand-ins before sending and restored in the answer; **See what is sent** shows the exact text. Masking is pattern-based: a name typed into a question without quotes is not recognised. Table names alone can be sensitive: use a local model if they must not leave your network.

## Roadmap

Not in the web version either:

- Run a script of several statements
- Follow-up questions in the AI panel
- CSV import

## Where data is stored

| What | Where |
| --- | --- |
| Connections, history, saved queries, AI settings | `%APPDATA%\cloud.kojidev.queryfox\queryfox.db` |
| Database passwords, SSH secrets, AI API key | Windows Credential Manager, service `cloud.kojidev.queryfox` |

Query history keeps the full text of your statements, including any values typed into them. You can clear it from the history dialog.

## Security

- **TLS:** `verify-full` checks the certificate and the host name. `require` encrypts but does not verify the server, and `disable` does not encrypt.
- **SSH:** the server's host key is remembered on the first connection, and a changed key is refused until you enter the SSH password or key again.
- **Read-only mode:** statements that could write are rejected, and the database session is also set to read-only.
- **One statement per run:** several statements in one request are rejected. A consequence is that MySQL `CREATE PROCEDURE` or trigger bodies containing `;` cannot be run yet.
- **Schema editors** are a guard rail, not a permission system. Use database grants to enforce access.
- **Limits:** a query returns at most 1,000 rows and is stopped after 30 seconds.

## Build from source

For development only. To use the app, [download the installer](#download).

### Requirements

- Windows 10 or 11 with the WebView2 runtime (included in Windows 11)
- [Rust](https://rustup.rs) 1.92 or newer, with the MSVC toolchain
- Visual Studio Build Tools with the "Desktop development with C++" workload
- [Node.js](https://nodejs.org) and [pnpm](https://pnpm.io) 12

### Getting started

```sh
pnpm install
pnpm tauri dev
```

To build the installers:

```sh
pnpm tauri build
```

The results are in `src-tauri/target/release/bundle/`, under `msi/` and `nsis/`. For 32-bit installers, run `rustup target add i686-pc-windows-msvc` once, then `pnpm tauri build --target i686-pc-windows-msvc`; they land under `src-tauri/target/i686-pc-windows-msvc/`. Pushing a `v*` tag builds both on GitHub Actions and attaches them to a draft release.

### Checks

```sh
pnpm typecheck
pnpm test
cd src-tauri
cargo fmt --check
cargo clippy --all-targets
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
