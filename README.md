# playbook

A CLI tool to download and decrypt purchased Google Play Books into PDF or EPUB.

`playbook` saves the original publisher file when Google provides one, fulfills Adobe ACSM licenses, decrypts Adobe ADEPT EPUB/PDF files with a built-in TypeScript backend, and can rebuild a book from the reader as a last resort. Built with Bun and TypeScript.

![License](https://img.shields.io/badge/license-MIT-blue)
![Version](https://img.shields.io/github/package-json/v/kuchingneko28/google-play-book-downloader)
![CI](https://github.com/kuchingneko28/google-play-book-downloader/actions/workflows/ci.yml/badge.svg)

## Features

- **Your library** — list your books and pick one interactively.
- **Original files** — save publisher PDF/EPUB files untouched.
- **Built-in ACSM fulfillment** — sign, fulfill, and download Adobe licenses in pure TypeScript.
- **Built-in ADEPT decrypt** — remove Adobe DRM from EPUB/PDF in pure TypeScript.
- **Reader fallback** — rebuild a PDF/EPUB from the reader when no download is offered.
- **High-quality output** — largest page images, original covers, native page sizing.
- **Scriptable** — `--json`, `--quiet`, `--verbose`, and `--non-interactive`.

## Requirements

- [Bun](https://bun.sh) 1.4 or newer
- A Google account with the book in your library
- An Adobe activation (`./.playbook/adept`, created by `playbook setup`)

ACSM fulfillment, device activation, and ADEPT decryption are all built in, so downloads do **not** need external Adobe binaries, Adobe Digital Editions, or a C compiler. This project is distributed as source only; no compiled binaries are published.

## Quick start

No build or release binary is needed. Bun runs the TypeScript entry point directly.

```bash
git clone https://github.com/kuchingneko28/google-play-book-downloader.git
cd google-play-book-downloader
bun install

# optional: expose the `playbook` command globally
bun link

bun run start setup    # imports browser cookies and prepares Adobe
bun run start library
```

If you linked the package, use `playbook` instead of `bun run start`. `playbook setup` imports Google cookies from Chrome, Edge, or Firefox and creates an anonymous Adobe activation if needed. Everything runs in TypeScript. Cookie import also happens on demand; run `playbook setup` if the Adobe activation is missing.

To reuse an existing activation on another machine:

```bash
# on the first machine
playbook activation export activation.zip

# on the new machine
playbook activation import activation.zip
```

If the browser import cannot find a signed-in session, run `playbook auth --browser firefox` (or `chrome`, `edge`, `brave`) after signing in at <https://play.google.com/books>. See the troubleshooting section below.

## Cookies

The easiest path is browser import:

```bash
playbook auth
playbook auth --browser firefox
playbook auth --browser chrome --profile "Profile 2"
```

Cookies are saved to `./.playbook` (`playbook doctor` prints the exact path) with `0600` permissions on Linux/macOS. On first run, with no cookie file present, `playbook` imports them automatically. Managed cookies are refreshed from the same browser after 12 hours; tune that with `PLAYBOOK_COOKIE_REFRESH_HOURS`.

You can still use a manual Netscape `cookies.txt` or a raw header:

```bash
playbook --cookies ./cookies.txt download <book-id>
export GOOGLE_COOKIES="SID=...; HSID=...; SSID=..."
```

Cookies expire. Treat the file like a password. If `library` returns `HTTP 401 Unauthorized`, sign in at `https://play.google.com/books` and run `playbook auth` again. For multiple Google accounts, set `PLAYBOOK_AUTHUSER` to the correct account index.

`playbook doctor` performs a live library check, so expired or rejected cookies are reported as a failure instead of just checking that the file exists.

The examples below use the `playbook` command. In a checkout without `bun link`, use `bun run start` instead:

```bash
bun run start library
```

## Usage

```bash
# Interactive library
playbook library
playbook library --search "hadi"

# Prepare cookies and Adobe support on a new machine
playbook setup
playbook activation create
playbook activation export activation.zip
playbook activation import activation.zip

# Download a book (original file -> ACSM -> reader rebuild, automatically)
playbook download ABC123XYZ
playbook download https://play.google.com/books/reader?id=ABC123XYZ
playbook download ABC123XYZ --format epub

# Decrypt an Adobe ADEPT EPUB/PDF you already have
playbook decrypt book.epub
playbook decrypt book.pdf --output ~/Books/book.pdf

# Inspect without downloading
playbook info ABC123XYZ

# Force a rebuild from the reader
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
| `setup` | Import browser cookies and prepare Adobe support |
| `auth` | Import and verify Google cookies from a browser |
| `activation create` | Create a new anonymous Adobe activation |
| `activation export [file]` | Back up the Adobe activation |
| `activation import <file>` | Restore an Adobe activation on another machine |
| `download [book-id]` | Download a purchased book as PDF or EPUB |
| `library` (`shelf`) | Browse your library and pick a book |
| `decrypt <file>` | Decrypt an Adobe ADEPT EPUB/PDF with the built-in backend |
| `info [book-id]` | Show book details and detected format |
| `doctor` | Check cookies, Adobe activation, and paths |

## Options

| Option | Description |
| --- | --- |
| `--verbose` | Show debug details |
| `--quiet` | Warnings and errors only |
| `--json` | Print one JSON result to stdout |
| `--non-interactive` | Never show prompts |
| `--cookies <path>` | Cookies file or raw cookie header |
| `--output <dir>` | Where books are saved (default: `./downloads`) |
| `--temp <dir>` | Where temporary files go (default: `<playbook-home>/temp`) |
| `--home <dir>` | Playbook data directory (default: `./.playbook`) |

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

Copy `.env.example` for all options. Cookies are resolved in this order: `--cookies` / `PLAYBOOK_COOKIES` → `GOOGLE_COOKIES` → `GOOGLE_COOKIES_PATH` → managed cookies in `./.playbook` → `./cookies.txt`.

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
| `PLAYBOOK_HOME` | Override the project data directory (cookies, temp, activation; default `./.playbook`) |
| `PLAYBOOK_BROWSER` | Default browser(s) for cookie import, e.g. `chrome` or `brave,firefox` |
| `PLAYBOOK_COOKIE_REFRESH_HOURS` | Re-import managed cookies after this many hours (default `12`) |
| `PLAYBOOK_NO_BROWSER_COOKIES` | Set to `1` to disable automatic browser cookie import |
| `PLAYBOOK_ADEPT_KEY` | Adobe private key path (`.der`/PEM) or base64 key |

Advanced: `PLAYBOOK_LIBRARY_API_HOST` and `PLAYBOOK_LIBRARY_API_KEY` override the private library endpoint (must be an `https://*.google.com` host).

## Output

```text
downloads/
└── Book Title/
    ├── Book Title.pdf        # or .epub
    └── Book Title_metadata.json
```

Direct publisher files are saved untouched. ACSM books are signed, fulfilled, downloaded, and decrypted in-process by the built-in TypeScript backend. If fulfillment fails, reader rebuild is the final fallback.

## ACSM / Adobe activation

ACSM fulfillment, activation, and decryption are built in. An Adobe activation is the only requirement. `playbook setup` creates an anonymous one in TypeScript, or you can import an existing activation with `playbook activation import`.

Activation files live in `./.playbook/adept` by default. To reuse an existing activation, export it on the working machine and import it here. Set `ADEPT_DIR` or `PLAYBOOK_HOME` to use another location.

## Built-in ACSM / ADEPT

The `src/adept` module implements the parts Google Play Books needs:

- **ACSM fulfillment** — signs the Adobe fulfill request, downloads the encrypted book and license token, and attaches the rights.
- **EPUB** — RSA-unwraps the AES book key from `META-INF/rights.xml`, decrypts the resources listed in `META-INF/encryption.xml`, inflates them, and repacks the EPUB.
- **PDF** — reads the `EBX_HANDLER`/`ADEPT_LICENSE` object, unwraps the same book key, and RC4-decrypts every PDF object with its object-specific key.
- **Keys** — reads `<privateLicenseKey>` and the signing PKCS#12 from `<ADEPT_DIR>/activation.xml`, or a `.der`/PEM key via `PLAYBOOK_ADEPT_KEY`.

Use it directly on an existing file:

```bash
playbook decrypt book.epub
playbook decrypt book.pdf --key ~/adobe.der
```

Current PDF limits: only `EBX_HANDLER` version 4 is handled; PDFs with object streams fall back to a reader rebuild.

## Development

```bash
bun test               # unit tests
bun run check          # typecheck + fmt + tests
bun run start          # run from source
```

Tests run offline and never call Google. Releases are git tags; no compiled binaries are built.

## Troubleshooting

**`E_GOOGLE_DEVICE_LIMIT_REACHED`**

Google limits how many Adobe devices an account can use. Import the activation used by an existing device instead of creating a new one:

```bash
playbook activation export activation.zip   # working machine
playbook activation import activation.zip   # new machine
```

**Activation creation fails**

Adobe's activation service is occasionally unavailable. Try again, or import an activation from another machine. If a partial activation is left behind, run `playbook setup --force`.

**`E_AUTH_FAILED` / wrong activation**

The book belongs to a different Adobe activation. Import the activation that was used to download it, or download the book again.

**PDF falls back to a reader rebuild**

The PDF uses an object-stream layout the built-in PDF backend does not handle yet. The rebuilt book is still readable.

## Disclaimer

Use only with books you purchased. Respect copyright laws and the Google Play Books terms of service.
