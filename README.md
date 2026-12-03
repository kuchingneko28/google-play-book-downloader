# playbook

A CLI tool to download and decrypt purchased Google Play Books into PDF or EPUB.

`playbook` saves the original publisher file when Google provides one, decrypts Adobe ACSM licenses with libgourou, and can rebuild a book from the reader as a last resort. Built with Bun and TypeScript.

![License](https://img.shields.io/badge/license-MIT-blue)
![Version](https://img.shields.io/github/package-json/v/kuchingneko28/google-play-book-downloader)
![CI](https://github.com/kuchingneko28/google-play-book-downloader/actions/workflows/ci.yml/badge.svg)

## Features

- **Your shelf** — list your library and pick a book interactively.
- **Original files** — save publisher PDF/EPUB files untouched.
- **ACSM decryption** — fulfill and decrypt Adobe licenses automatically.
- **Reader fallback** — rebuild a PDF/EPUB from the reader with `--rebuild`.
- **High-quality output** — largest page images, original covers, native page sizing.
- **Scriptable** — `--json`, `--quiet`, `--verbose`, and `--non-interactive`.

## Requirements

- [Bun](https://bun.sh) 1.4 or newer
- A Google account with the book in your library
- Optional: `unzip` (Linux) and a C compiler (`cc`/`gcc`) for `bun run setup`
- Optional: libgourou for ACSM books

Release bundles are built for **Linux x64** and **Windows x64**. Source installs work anywhere Bun runs; automatic libgourou installation is supported on Linux and Windows.

## Quick start

### From source

```bash
git clone https://github.com/kuchingneko28/google-play-book-downloader.git
cd google-play-book-downloader
bun install
bun run setup   # optional: build the binary and install libgourou
# add cookies.txt (see Cookies below)
bun run start doctor
bun run start shelf
```

### Release bundle

Download `playbook-linux-x64.zip` or `playbook-windows-x64.zip` from [Releases](https://github.com/kuchingneko28/google-play-book-downloader/releases/latest), extract it, add `cookies.txt` (see Cookies), then run:

```bash
# Linux
./playbook doctor
./playbook shelf

# Windows
playbook.exe doctor
playbook.exe shelf
```

For ACSM books, activate libgourou once:

```bash
# Linux
./libgourou/adept_activate --anonymous --random-serial --output-dir "$HOME/.config/adept"

# Windows (PowerShell)
New-Item -ItemType Directory -Force "$env:USERPROFILE\.config\adept" | Out-Null
libgourou\adept_activate.exe --anonymous --random-serial --output-dir "$env:USERPROFILE\.config\adept"
```

Older Adobe IDs can also work with `-u <AdobeID>` in place of `--anonymous --random-serial`; see [docs/acsm.md](docs/acsm.md) if activation fails.

## Cookies

Export cookies for `play.google.com` in Netscape format—for example with a cookie-export browser extension—and save them as `cookies.txt`, or pass them explicitly:

```bash
playbook --cookies ./cookies.txt download <book-id>
```

You can also pass a raw cookie header:

```bash
export GOOGLE_COOKIES="SID=...; HSID=...; SSID=..."
```

Cookies expire. Treat the file like a password; on Linux/macOS use `chmod 600 cookies.txt`.

Cookie-Editor’s Netscape export is supported, including `#HttpOnly_` lines. If `shelf` returns `HTTP 401 Unauthorized`, sign in at `https://play.google.com/books`, open your library, then export fresh cookies. For multiple Google accounts, set `PLAYBOOK_AUTHUSER` to the correct account index.

`playbook doctor` performs a live library check, so expired or rejected cookies are reported as a failure instead of just checking that the file exists.

The examples below use the `playbook` binary. In a source checkout, use `bun run start` instead:

```bash
bun run start shelf
```

## Usage

```bash
# Interactive shelf
playbook shelf

# Download a book
playbook download ABC123XYZ
playbook download https://play.google.com/books/reader?id=ABC123XYZ
playbook download ABC123XYZ --format epub

# Inspect without downloading
playbook info ABC123XYZ

# Metadata and table of contents only
playbook metadata ABC123XYZ

# Rebuild from the reader instead of using an original/ACSM file
playbook download ABC123XYZ --rebuild

# Health check
playbook doctor
```

The book ID comes from the reader URL:

```text
https://play.google.com/books/reader?id=ABC123XYZ
```

## Commands

| Command | Description |
| --- | --- |
| `download [book-id]` | Download a purchased book as PDF or EPUB |
| `shelf` | Browse your library and pick a book |
| `info [book-id]` | Show book details and detected format |
| `metadata [book-id]` | Save metadata and table of contents only |
| `doctor` | Check cookies, account access, libgourou, and paths |

## Options

| Option | Description |
| --- | --- |
| `--verbose` | Show debug details |
| `--quiet` | Warnings and errors only |
| `--json` | Print one JSON result to stdout |
| `--non-interactive` | Never show prompts |
| `--cookies <path>` | Cookies file or raw cookie header |
| `--output <dir>` | Where books are saved (default: `./downloads`) |
| `--temp <dir>` | Where temporary files go (default: `./temp`) |

Download options:

| Option | Default | Description |
| --- | --- | --- |
| `-f, --format <format>` | `auto` | `pdf`, `epub`, or `auto` |
| `-n, --concurrency <n>` | `2` | Parallel downloads when rebuilding |
| `-p, --pace <ms>` | `300` | Delay between sequential rebuild requests |
| `--keep-temp` | | Keep temporary rebuild files |
| `--force`, `--overwrite` | | Overwrite an existing download |
| `--rebuild` | | Reconstruct from reader pages/segments |
| `--interactive` | | Run the prompt wizard |

## Environment

Copy `.env.example` for all options. Cookies are resolved in this order: `--cookies` / `PLAYBOOK_COOKIES` → `GOOGLE_COOKIES` → `GOOGLE_COOKIES_PATH` → `./cookies.txt`.

| Variable | Description |
| --- | --- |
| `PLAYBOOK_COOKIES` | Cookies file path or raw header |
| `GOOGLE_COOKIES` | Raw cookie header |
| `GOOGLE_COOKIES_PATH` | Cookies file path |
| `PLAYBOOK_OUTPUT_DIR` | Download directory |
| `PLAYBOOK_TEMP_DIR` | Temp directory |
| `PLAYBOOK_FORMAT` | Default format |
| `PLAYBOOK_CONCURRENCY` | Default concurrency |
| `PLAYBOOK_PACE` | Default request delay |
| `PLAYBOOK_NO_INPUT` | Force non-interactive mode |
| `PLAYBOOK_AUTHUSER` | Google account index for the library API (default `0`) |

Advanced: `PLAYBOOK_LIBRARY_API_HOST` and `PLAYBOOK_LIBRARY_API_KEY` override the private library endpoint, and the `ADEPT_*` variables are listed in [docs/acsm.md](docs/acsm.md#environment-variables).

## Output

```text
downloads/
└── Book Title/
    ├── Book Title.pdf        # or .epub
    ├── Book Title_metadata.json
    └── Book Title.pdf.acsm   # only when decryption is unavailable
```

Direct publisher files are saved untouched. ACSM books are decrypted when libgourou is available; otherwise only the `.acsm` license is kept. A kept license is not a standalone book: it needs an Adobe Digital Editions installation that can open it (normally the same Adobe activation). Reader-only books need `--rebuild`.

Release downloads include `SHA256SUMS.txt`; verify with `sha256sum -c SHA256SUMS.txt` after downloading all four archives.

## ACSM / libgourou

ACSM decryption is optional. Release bundles and `bun run setup` include libgourou, plus the cookie hook on Linux.

- Setup and activation: [docs/acsm.md](docs/acsm.md)
- Troubleshooting and environment variables: [docs/acsm.md#troubleshooting](docs/acsm.md#troubleshooting)

## Development

```bash
bun test               # unit tests
bun run check          # typecheck + fmt + tests
bun run build          # bin/playbook
bun run build:all      # Linux + Windows binaries in dist/
```

Tests run offline and never call Google. Release steps are in [RELEASING.md](RELEASING.md).

## Disclaimer

Use only with books you purchased. Respect copyright laws and the Google Play Books terms of service.
