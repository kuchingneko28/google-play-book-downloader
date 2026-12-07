# Built-in ACSM / ADEPT

Small TypeScript implementation of the Adobe operations needed by `playbook`:

- create an anonymous Adobe device activation
- sign and fulfill an ACSM ticket
- attach the returned rights to EPUB or PDF
- unwrap the RSA-protected AES book key from `rights.xml`
- decrypt Adobe ADEPT EPUB resources (`aes128-cbc` and `aes128-cbc-uncompressed`)
- decrypt Adobe ADEPT PDFs (`EBX_HANDLER` v4, RC4 per object)
- load the private key from `activation.xml`, a `.der`, a PEM, or a base64 key

No native module, compiler, or Adobe Digital Editions is required.

## API

```ts
import {
  addRightsToEpub,
  addRightsToPdf,
  createAnonymousActivation,
  decryptAdeptEpub,
  decryptAdeptPdf,
  fulfillAcsm,
  loadAdeptActivation,
} from './index';

// One-time activation
await createAnonymousActivation({ directory: './.playbook/adept' });

// Fulfill and decrypt
const activation = loadAdeptActivation();
const fulfilled = await fulfillAcsm(acsmXml, activation, { cookieHeader });

const withRights =
  fulfilled.format === 'epub'
    ? addRightsToEpub(fulfilled.bookBytes, fulfilled.rightsXml)
    : await addRightsToPdf(fulfilled.bookBytes, fulfilled.rightsXml);

const book =
  fulfilled.format === 'epub'
    ? decryptAdeptEpub(withRights, activation.key)
    : await decryptAdeptPdf(withRights, activation.key);
```

Decrypt an existing file:

```ts
const input = new Uint8Array(await Bun.file('book.epub').arrayBuffer());
const output = decryptAdeptEpub(input, loadAdeptKey());
await Bun.write('book-decrypted.epub', output);
```

`loadAdeptKey` accepts:

```ts
loadAdeptKey({ directory: './.playbook/adept' });
loadAdeptKey({ keyPath: '~/adobe.der' });
// Set PLAYBOOK_ADEPT_KEY for a .der path or a raw base64 key
loadAdeptKey({ refresh: true }); // bypass the in-memory cache
```

## Limits

- PDF support currently handles classic `EBX_HANDLER` version 4 PDFs. PDFs with
  object streams are rejected so the download command can fall back to a reader
  rebuild.
- Only the two EPUB encryption algorithms Google Play Books emits are
  implemented.
- Fulfillment and decryption require the activation that was used to download
  the book.

## Protocol references

The implementation was written for this project and cross-checked against the
protocol behavior of:

- [libgourou](https://github.com/rledisez/libgourou) (LGPL-3.0)
- [DeDRM_tools](https://github.com/noDRM/DeDRM_tools) (GPL-3.0)
- [acsm-calibre-plugin / DeACSM](https://github.com/Leseratte10/acsm-calibre-plugin) (GPL-3.0)

No source code from those projects is copied. The EPUB test fixture is from
[ebook-freedom](https://github.com/Ken-B/ebook-freedom) (MIT); see
`../tests/fixtures/README.md`.
