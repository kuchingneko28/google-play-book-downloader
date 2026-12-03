# ACSM decryption

Some purchased Google Play Books are delivered as Adobe ACSM licenses instead of direct PDF/EPUB files. `playbook` can fulfill those licenses and decrypt the result with libgourou.

Direct publisher files and reader rebuilds (`--rebuild`) do not use this path.

## Release bundle

Download `playbook-linux-x64.zip` or `playbook-windows-x64.zip` from the latest release. Each bundle contains `playbook`, `libgourou/`, and its runtime libraries; the Linux bundle also includes the cookie hook. Extract it and run `playbook` / `playbook.exe`.

Activate Adobe DRM once. Anonymous activation is the most reliable option:

```bash
# Linux
./libgourou/adept_activate --anonymous --random-serial --output-dir "$HOME/.config/adept"

# Windows (PowerShell)
New-Item -ItemType Directory -Force "$env:USERPROFILE\.config\adept" | Out-Null
libgourou\adept_activate.exe --anonymous --random-serial --output-dir "$env:USERPROFILE\.config\adept"
```

If you have a supported Adobe ID, `-u <AdobeID>` can be used instead of `--anonymous --random-serial`.

Then download normally:

```bash
playbook download <book-id>
```

## Source checkout

`bun run setup` automatically downloads `libgourou-linux-x64.zip` or `libgourou-windows-x64.zip` from the latest release and installs it into `bin/libgourou/`.

If you prefer a system package or a custom build:

- Arch/CachyOS: `yay -S libgourou-utils`
- Linux build: install `build-essential libcurl4-openssl-dev libssl-dev libzip-dev libpugixml-dev`, apply `patches/libgourou-cookie.patch`, then `make BUILD_STATIC=1 STATIC_UTILS=1`.
- Windows build: use MSYS2 with the `MSYS` runtime, install `git patch make cmake zip curl gcc libcurl-devel openssl-devel zlib-devel pkg-config`, build `libzip` and `pugixml` from source, apply the patch, then `make BUILD_STATIC=1 STATIC_UTILS=1`. See `.github/workflows/libgourou.yml` for the exact steps.
- Or set `LIBGOUROU_URL` to a release archive and run `bun run setup`.

Activate once:

```bash
./bin/libgourou/adept_activate --anonymous --random-serial --output-dir "$HOME/.config/adept"
```

If libgourou is already on your `PATH`, use `adept_activate` instead of the local path.

## How it works

1. The tool downloads the `.acsm` license.
2. `acsmdownloader` fulfills it into the encrypted publisher file.
3. `adept_remove` removes Adobe DRM.
4. Only the final `.pdf` / `.epub` is kept; temporary files are deleted.

The tool passes Google cookies to `acsmdownloader` through `ADEPT_COOKIE_FILE`. Linux source installs also build `libadeptcookie.so` so unpatched libgourou binaries load those cookies. This avoids Google's HTTP 429 throttling.

If decryption is unavailable or fails, the small `.acsm` license is kept. It is not a standalone ebook; it needs an Adobe Digital Editions installation that can open it, normally the same Adobe activation used here.

## Troubleshooting

**`E_AUTH_FAILED ... User does not exist`**

Adobe moved ebook services to ByteBooks. Older Adobe ID accounts are no longer accepted by `adept_activate`. Use an anonymous activation instead (`./libgourou/adept_activate` in a release bundle, `./bin/libgourou/adept_activate` in a source checkout):

```bash
./libgourou/adept_activate --anonymous --random-serial --output-dir "$HOME/.config/adept"
```

**`E_GOOGLE_DEVICE_LIMIT_REACHED`**

Google limits devices per Adobe identity. Reuse the existing `~/.config/adept`; do not create a new anonymous activation for every run.

**`OpenSSL legacy provider not available`**

Bundles before v2.3.2 did not include OpenSSL's legacy provider. Use a current release bundle, or point `OPENSSL_MODULES` at a directory containing `legacy.so` (Linux) / `legacy.dll` (Windows) that matches the bundled OpenSSL version.

**`mkstemp error` on Windows**

Use the v2.3.3+ bundle, which includes `libgourou\tmp`, and create the activation directory first:

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.config\adept" | Out-Null
```

**HTTP 429**

Google throttles ACSM fulfillment without Google cookies. Run `bun run setup` to build the cookie hook, or use a release bundle. Optional retries:

```bash
PLAYBOOK_ACSM_RETRIES=2 playbook download <book-id>
```

## Environment variables

| Variable | Description |
| --- | --- |
| `LIBGOUROU_URL` | Release archive URL used by `bun run setup` |
| `ADEPT_REMOVE_PATH` | Path to `adept_remove` |
| `ADEPT_ACTIVATE_PATH` | Path to `adept_activate` |
| `ACSM_DOWNLOADER_PATH` | Path to `acsmdownloader` |
| `ADEPT_COOKIE_HOOK` | Path to `libadeptcookie.so` (Linux only) |
| `ADEPT_DIR` | Directory with `device.xml`, `activation.xml`, and `devicesalt` (supports `~`) |
| `PLAYBOOK_ACSM_RETRIES` | Retry 429 responses (default: `0`) |
