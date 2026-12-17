<p align="center">
  <img src="src/shared/logo.svg" alt="QueryFox logo" width="112">
</p>

<h1 align="center">QueryFox Desktop</h1>

A desktop database client for **PostgreSQL** and **MySQL**, built with Tauri: a Rust backend and a React interface. It is the desktop version of the self-hosted QueryFox web app.

There is no server to run and no account to sign in to. Saved database passwords are kept in Windows Credential Manager and are never sent back to the interface.

> **Status:** in development (0.1), Windows only. Try it on non-critical data first.

## Features

- Saved connections with TLS options, a read-only mode and development / staging / production labels
- SQL editor with syntax highlighting, autocomplete, formatting and `:name` parameters
- Confirmation before statements that change data, row and time limits, and cancel
- An editor for a whole connection or for a single schema
- Explorer for schemas, tables and routines
- Data grid with filtering and sorting, and editing on writable connections (the table needs a primary key)
- Table structure, DDL and ER diagram views

### Not available yet

Some of these are still visible in the interface and answer "not available".

- Query history and saved queries
- SSH tunnel
- AI assistance
- Installer

## Requirements

- Windows 10 or 11 with the WebView2 runtime (included in Windows 11)
- [Rust](https://rustup.rs) 1.92 or newer, with the MSVC toolchain
- Visual Studio Build Tools with the "Desktop development with C++" workload
- [Node.js](https://nodejs.org) and [pnpm](https://pnpm.io) 12

## Getting started

```sh
pnpm install
pnpm tauri dev
```

To build the executable without an installer:

```sh
pnpm tauri build --debug --no-bundle
```

The result is `src-tauri/target/debug/queryfox-desktop.exe`.

## Checks

```sh
pnpm typecheck
pnpm test
cd src-tauri
cargo fmt --check
cargo clippy --all-targets
cargo test
```

## Project layout

```
src/                 React interface
  app/               application shell
  features/          one folder per screen or feature
  shared/            API client, common components, logo
test/                interface tests
src-tauri/src/
  commands/          everything the interface is allowed to ask for
  db/                drivers, query execution and metadata
  sql/               working with SQL text, no database access
  store/             saved connections and passwords
```

## Where data is stored

| What | Where |
| --- | --- |
| Saved connections | `%APPDATA%\cloud.kojidev.queryfox\queryfox.db` |
| Database passwords | Windows Credential Manager, service `cloud.kojidev.queryfox` |

## Security

- **TLS:** `verify-full` checks the certificate and the host name. `require` encrypts but does not verify the server, and `disable` does not encrypt.
- **Read-only mode:** statements that could write are rejected, and the database session is also set to read-only.
- **One statement per run:** several statements in one request are rejected. A consequence is that MySQL `CREATE PROCEDURE` or trigger bodies containing `;` cannot be run yet.
- **Schema editors** are a guard rail, not a permission system. Use database grants to enforce access.
- **Limits:** a query returns at most 1,000 rows and is stopped after 30 seconds.
