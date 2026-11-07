# google-play-book-downloader

Downloads books from your Google Play Books library as PDF or EPUB. It's a Bun/TypeScript CLI with an interactive mode if you don't want to remember flags.

It works with books your account can already open in the web reader. You need valid Google cookies, and they do expire.

## What it does

- **PDF**: downloads the page images the reader serves, decrypts them, and merges them into one PDF. Right-to-left books keep their page order. Metadata is written into the PDF where possible.
- **EPUB**: downloads the book's text segments, decrypts them, and builds an EPUB 3 file (with an NCX fallback). Inline images and the cover are included, and fixed-layout pages stay as page images.
- **Format detection**: with `--format auto` (the default), it looks at the manifest and picks PDF or EPUB.
- **Resume**: downloaded and decrypted temp files are reused if a run is interrupted. EPUB segments are refreshed after 10 minutes because their image links expire.
- **Retries**: failed requests are retried with backoff. Requests are also paced to avoid hammering the server.
- **Filenames**: book titles keep their original characters instead of being flattened to ASCII.

## Requirements

- [Bun](https://bun.sh) 1.0 or newer
- A Google account with the book in your library

## Setup

```bash
git clone https://github.com/kuchingneko28/google-play-book-downloader.git
cd google-play-book-downloader
bun install
```

### Cookies

Export your Google Play Books cookies in Netscape `cookies.txt` format and put the file in the project folder, or pass its path with `--cookies`.

You can also pass the cookie header directly:

```bash
export GOOGLE_COOKIES="SID=...; HSID=...; SSID=..."
```

Treat the cookie file like a password. It's already ignored by git, but don't share it.

## Usage

Run it without arguments for the interactive prompt:

```bash
bun start
```

Or pass a book ID:

```bash
bun start BOOK_ID
bun start BOOK_ID --format epub
bun start BOOK_ID --format pdf
bun start BOOK_ID --concurrency 4
bun start BOOK_ID --info
bun start BOOK_ID --metadata-only
bun start BOOK_ID --force
```

You can get the book ID from the reader URL:

```text
https://play.google.com/books/reader?id=ABC123XYZ
```

`ABC123XYZ` is the ID. Pasting the whole URL works too.

## Options

| Option                   | Short | Default         | Description                            |
| ------------------------ | ----- | --------------- | -------------------------------------- |
| `--format <format>`      | `-f`  | `auto`          | `pdf`, `epub`, or `auto`               |
| `--cookies <path>`       | `-c`  | `./cookies.txt` | Cookies file path or raw cookie string |
| `--output <dir>`         | `-o`  | `./downloads`   | Where finished books go                |
| `--temp <dir>`           | `-t`  | `./temp`        | Where partial downloads are cached     |
| `--pace <ms>`            | `-p`  | `300`           | Delay between sequential requests      |
| `--concurrency <n>`      | `-n`  | `2`             | Number of downloads to run at once     |
| `--info`                 | `-i`  |                 | Show book details without downloading  |
| `--metadata-only`        | `-m`  |                 | Save only metadata and TOC             |
| `--force`, `--overwrite` |       |                 | Overwrite an existing output file      |
| `--keep-temp`            |       |                 | Keep decrypted temp files after a run  |
| `--verbose`              | `-v`  |                 | Show debug logging                     |
| `--interactive`          |       |                 | Force the interactive prompt           |
| `--help`                 | `-h`  |                 | Show help                              |
| `--version`              | `-V`  |                 | Show version                           |

## Output

Each book gets its own folder:

```text
downloads/
└── Book Title/
    ├── Book Title.pdf        # or .epub
    ├── Book Title_metadata.json
    └── Book Title_TOC.txt    # only when the book has a TOC
```

Temp files are removed after a successful run. Use `--keep-temp` if you want to inspect them.

If some pages or segments can't be found, the tool warns you. That usually means the cookies are no longer valid.

## Development

```bash
bun test          # unit tests
bun run check     # TypeScript check
bun run build     # bundle to dist/
```

## Project layout

```text
src/
├── cli.ts              # argument parsing and signal handling
├── app.ts              # shared run logic
├── wizard.ts           # interactive prompts
├── book.ts             # loads the reader page and manifest
├── metadata.ts         # metadata normalization
├── artifacts.ts        # metadata JSON and TOC output
├── types.ts
├── errors.ts
├── client/
│   └── play-books.ts   # HTTP client
├── downloader/
│   ├── base.ts         # shared download lifecycle
│   ├── pdf.ts
│   └── epub.ts
├── epub/
│   └── builder.ts      # EPUB 3 package builder
└── utils/
    ├── async.ts        # concurrency, pacing, retries
    ├── cookie.ts
    ├── crypto.ts
    ├── logger.ts
    └── text.ts
```

## Notes

This is meant for backing up books you've purchased. Don't use it to distribute someone else's work.
