# google-play-book-downloader

Download purchased Google Play Books as PDF or EPUB. Bun/TypeScript CLI with an interactive shelf, original-file downloads, and optional ACSM decryption.

![License](https://img.shields.io/badge/license-MIT-blue)
![Version](https://img.shields.io/github/package-json/v/kuchingneko28/google-play-book-downloader)
![CI](https://github.com/kuchingneko28/google-play-book-downloader/actions/workflows/ci.yml/badge.svg)

## Features

- **Shelf** — list your library and pick a book to download.
- **Original files** — save publisher PDF/EPUB files directly when Google offers them.
- **ACSM decryption** — fulfill and decrypt Adobe ACSM books automatically with libgourou.
- **Rebuild fallback** — reconstruct PDF/EPUB from the reader with `--rebuild`.
- **High-resolution output** — largest page images, original covers, native page sizing.
- **Automation-friendly** — `--json`, `--quiet`, `--verbose`, `--non-interactive`.

## Requirements

- [Bun](https://bun.sh) 1.4 or newer
- A Google account with the book in your library
- Optional: `unzip` (Linux) and a C compiler (`cc`/`gcc`) for `bun run setup`
- Optional: libgourou for ACSM books

Release bundles are built for **Linux x64** and **Windows x64**. Source installs work anywhere Bun runs; automatic libgourou installation is supported on Linux and Windows.

## Quick start

From source:

```bash
git clone https://github.com/kuchingneko28/google-play-book-downloader.git
cd google-play-book-downloader
bun install
# optional: build the binary and install libgourou for ACSM books
bun run setup
# add cookies.txt (see Cookies below)
bun run start doctor
bun run start shelf
```

Or use a release bundle from [Releases](https://github.com/kuchingneko28/google-play-book-downloader/releases/latest):

- `playbook-linux-x64.zip`
- `playbook-windows-x64.zip`

Extract and run `./playbook` or `playbook.exe`. For ACSM books, activate libgourou once:

```bash
# Linux
./libgourou/adept_activate --anonymous --random-serial --output-dir "$HOME/.config/adept"

# Windows
libgourou\adept_activate.exe --anonymous --random-serial --output-dir "%USERPROFILE%\.config\adept"
```

Older Adobe IDs can also work with `-u <AdobeID>` in place of `--anonymous --random-serial`; see [docs/acsm.md](docs/acsm.md) if activation fails.

See [docs/acsm.md](docs/acsm.md) for details.

## Cookies

Export Google Play Books cookies as Netscape `cookies.txt` and put it next to the project, or pass it explicitly:

```bash
bun run start --cookies ./cookies.txt download <book-id>
```

You can also use a raw header:

```bash
export GOOGLE_COOKIES="SID=...; HSID=...; SSID=..."
```

Cookies expire. Treat the file like a password; on Linux/macOS use `chmod 600 cookies.txt`.

## Usage

```bash
# Interactive shelf
bun run start shelf

# Download a book
bun run start download ABC123XYZ
bun run start download https://play.google.com/books/reader?id=ABC123XYZ
bun run start download ABC123XYZ --format epub

# Inspect without downloading
bun run start info ABC123XYZ

# Metadata and TOC only
bun run start metadata ABC123XYZ

# Rebuild from the reader instead of using an original/ACSM file
bun run start download ABC123XYZ --rebuild

# Health check
bun run start doctor
```

The book ID comes from the reader URL:

```text
https://play.google.com/books/reader?id=ABC123XYZ
```

## Commands

| Command | Description |
| --- | --- |
| `download [book-id]` | Download a purchased book |
| `shelf` | List your library and choose a book |
| `info [book-id]` | Show book details without downloading |
| `metadata [book-id]` | Save metadata and TOC only |
| `doctor` | Check cookies, paths, libgourou, and runtime |

## Options

| Option | Description |
| --- | --- |
| `--verbose` | Show debug logging |
| `--quiet` | Only warnings and errors |
| `--json` | One JSON result on stdout |
| `--non-interactive` | Disable prompts |
| `--cookies <path>` | Cookies file or raw cookie string |
| `--output <dir>` | Output directory (default: `./downloads`) |
| `--temp <dir>` | Temp directory (default: `./temp`) |

Download options:

| Option | Default | Description |
| --- | --- | --- |
| `-f, --format <format>` | `auto` | `pdf`, `epub`, or `auto` |
| `-n, --concurrency <n>` | `2` | Parallel downloads |
| `-p, --pace <ms>` | `300` | Delay between sequential requests |
| `--keep-temp` | | Keep decrypted temp files |
| `--force`, `--overwrite` | | Overwrite an existing download |
| `--rebuild` | | Reconstruct from reader pages/segments |
| `--interactive` | | Force the interactive prompt |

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

ACSM handling is optional. Release bundles and `bun run setup` include the needed libgourou build (and the cookie hook on Linux).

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

For educational and archival use only. Respect copyright laws and the Google Play Books terms of service. Download only books you purchased.
