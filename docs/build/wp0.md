# WP0: Spikes (printToPDF, tagging, footer, page sizes, nativeImage, safeStorage)

The spec row names this file `wp0-spike.md`; the build brief names it `wp0.md`. This is the one file.

Measured on Electron **44.4.5** (Chrome 152.0.7977.130, PDF producer "Skia/PDF m152"), macOS, 30 Nov 2026. Synthetic HTML only, no network, isolated temp profile. Windows not measured.

## Built (throwaway, dev only, not shipped: `build.files` is `src/**`)
- `scripts/spike-pdf.js`: run with Electron; writes PDFs, cleaned images and `results.json` to `.qa/wp0/` (git-ignored).
- `scripts/spike-pdf-inspect.py`: PyMuPDF read-back of those PDFs (catalog, roles, `/Artifact` marks, footer spans, "Page N of M", AC-23 bad words). WP10's AC-23 smoke can reuse its calls.

How to run (outside the Claude Code Bash sandbox, see "Running Electron here"):
```
node_modules/electron/dist/Electron.app/Contents/MacOS/Electron scripts/spike-pdf.js -ApplePersistenceIgnoreState YES
python3 scripts/spike-pdf-inspect.py .qa/wp0
```
Env switches: `SPIKE_DESTROY=1` reproduces the crash below; `SPIKE_JSPROBE=1` tries `executeJavaScript` in the JS-off window; `SPIKE_KEYCHAIN=1` does a real `safeStorage` round trip (creates a keychain item, so it was **not** run).

## Findings

### 1. Hidden, script-free print window: works
- `new BrowserWindow({ show:false, webPreferences:{ sandbox:true, contextIsolation:true, nodeIntegration:false, javascript:false } })`, `will-navigate` prevented, `setWindowOpenHandler` deny, `loadFile(<mkdtemp>/report.html)` (written with mode 0600, confirmed `600`), then `printToPDF`. Load takes 80–100 ms for a 7-page document with two embedded Lato weights.
- `loadFile` resolves after `did-finish-load`, and the `data:` URI fonts were already applied at print time in every run (Lato-Regular and Lato-Bold embedded in every PDF). No extra delay was needed.
- With `javascript:false`, `webContents.executeJavaScript` **rejects** ("Script failed to execute…"), so `document.fonts.ready` cannot be awaited. Keep fonts as `data:` URIs (no external fetch) and print straight after `loadFile` resolves.
- **A `data:` URL of about 3 MB fails** with `ERR_INVALID_URL (-300)`. The same HTML from a temp file prints fine. Use the temp file (as the spec says), never `loadURL('data:…')`.
- The main process's existing `will-navigate` guard (WP2) does not fire for a main-initiated `loadFile`, so the print window can load from the temp folder.

### 2. Crash: never `destroy()` the print window straight after printing
- `win.destroy()` right after `printToPDF` resolves: the **next** print window's `loadFile` fails with `ERR_FAILED (-2)`, and the window after that **kills the main process** (SIGTRAP; macOS crash report, then "No rendezvous client" in the helpers). Reproduced twice (`SPIKE_DESTROY=1`).
- Fix that worked for 10 prints in a row: `await new Promise(r => { win.once('closed', r); win.close(); })` in `finally`.
- WP10: close and await `closed`, and run one export at a time (queue or refuse a second export while one is in flight).

### 3. Tagging (`generateTaggedPDF:true`, `generateDocumentOutline:true`)
Catalog (A4 and Letter identical):
```
/MarkInfo << /Marked true >>   /StructTreeRoot   /Outlines   /Lang (en-GB)   /ViewerPreferences << /DisplayDocTitle true >>
```
- `/Lang` comes from `<html lang>`. Also `/Lang` on the `Document` struct element.
- **No `/Title` in the catalog and no XMP `/Metadata` stream.** The title (from `<title>`) is in the Info dictionary only. `DisplayDocTitle true` makes viewers show it. **AC-24 gap, recorded here:** check the title via the Info dictionary (`doc.metadata['title']` in PyMuPDF), not the catalog. Missing XMP `dc:title` is one of the reasons this is not PDF/UA; never claim it.
- Without the two flags the catalog has none of these keys and no outline (file 64 KB instead of 270 KB for 7 pages: tagging roughly quadruples size).
- Structure roles produced from the test page: `Document, H1, H2, H3, P, Table, Caption, TR, TH, TD, L, LI, Lbl, Link, Figure, NonStruct`.
  - `TH` carries `/A << /O /Table /Scope /Column >>` (or `/Row` for `th scope=row`) and an `/ID`; every `TD` carries `/Headers`. `caption` → `Caption` inside `Table`.
  - `img alt="Northwind Demo logo"` → `Figure /Alt (Northwind Demo logo)`. **`alt=""` produces no `Figure`** (correct for a decorative image; it is not an `/Artifact` either).
  - `a href` → `Link` with an `OBJR` to the link annotation.
  - `section`/`div` → `NonStruct` (581 of them); there is no `Sect`. Harmless, but headings carry the structure.
- `thead { display: table-header-group }` repeats the header row on continuation pages visually; the tree has no duplicate `TH` (189 = 3 tables × (3 + 60)). The repeated copy is not marked as an artifact.
- Outline: one bookmark per `h1`–`h3`, nested by level (10 entries for 1 + 3 + 6 headings), pointing at the right pages.

### 4. Header and footer templates: not tagged, not artifacts
- Zero `/Artifact` marks in any PDF. The footer is drawn **after the last `EMC`, outside any marked-content sequence**: it is neither in the tag tree nor marked as an artifact. PAC/veraPDF will report it as untagged content.
- So the accessibility reviewer's inference holds: anything essential (provenance line, report ID and version, client, classification) must also be in the body (cover and Compliance basis), as D9/D22 already require. A screen reader will not read the footer.
- `pageNumber` / `totalPages` work; "Page N of M" is in the text layer on every page, cover included (D9 accepts the footer on the cover). `title` class was not tested.
- Escaping: the footer was given `esc('<img src=x onerror=alert(1)> & "MSP"')` and the text layer shows it literally. Templates are HTML, so `esc()` is mandatory (AC-16).

### 5. Footer fonts, sizes and colour
| Template style | Result in the PDF |
|---|---|
| `font:10px Arial` | ArialMT, **7.5 pt** (CSS px × 0.75) |
| `font:11px Arial` | ArialMT, 8.25 pt |
| no `font-size` | Times-Roman **0.75 pt** (invisible): always set a size |
| `@font-face{src:url(data:font/woff2;base64,…)}` inside the template, `font:10px LatoF` | Lato-Regular embedded, 7.5 pt: web fonts **do** work in templates as `data:` URIs |
| `color:#5B6B82` (on the div, on a span, or via a `<style>` class) | rendered **#20252E**: Chromium's default "economy" colour adjust darkens light text in templates. Saturated colours (e.g. `#C00000`) survive. |
| `color:#5B6B82` plus `-webkit-print-color-adjust:exact;print-color-adjust:exact` | rendered **#5B6B82** as asked |
- The body is not affected: `color:#5B6B82` in page content stays `#5B6B82` without `exact`.
- Darkening only raises contrast, so 4.5:1 is never at risk, but the designed colour is lost without `exact`.
- Size: D9's "10px" is met, but it prints at 7.5 pt. **Recommend 11px (8.25 pt)** to the PM and accessibility reviewer; it still fits one line with the 0.7 in bottom margin.

### 6. Page sizes
- `pageSize:'A4'` → 595.92 × 842.88 pt (Chromium rounds A4 to whole device pixels, not ISO's 595.28 × 841.89; fine for print, but a test must allow ±1 pt); `'Letter'` → 612 × 792 pt; `{ width: 8.5, height: 11 }` (inches) → Letter. All three with the same 7 pages and the footer on each.
- An unknown name throws `Invalid pageSize A9000` (synchronously surfaced as a rejected promise): validate `pageSize ∈ {'A4','Letter'}` before calling.
- With `preferCSSPageSize:false`, `pageSize` wins over any `@page { size }` in `report.css`.

### 7. `nativeImage` re-encode (D13 / security I2)
Source: a 2400 × 800 bitmap encoded to PNG and JPEG, then contaminated: PNG with a `tEXt` "GPS" chunk and a trailing `<script>` payload; JPEG with an APP1 `Exif` segment and the same trailer. `createFromBuffer` → `resize` (long side ≤ 1200, `quality:'best'`) → `toPNG()`:
| Input | Output | GPS/EXIF text | Trailer | Text chunks | Time |
|---|---|---|---|---|---|
| PNG 7.6 KB | 1200 × 400 PNG, 2.4 KB, ends at `IEND` | gone | gone | none | 17 ms |
| JPEG 78 KB | 1200 × 400 PNG, 62 KB | gone | gone | none | 19 ms |
- `isEmpty()` is **true** for: an SVG with `<script>`, a GIF89a, a truncated PNG (first 200 bytes), and plain text. Keep the magic-bytes check first anyway (it gives the user the right message: "Export your logo as PNG").
- A photographic JPEG re-encoded to PNG can get bigger than the JPEG. The ~300 KB stored target (security I2) may be exceeded for a 1200 px photo; WP13 may want `toJPEG(85)` for JPEG input (not measured for metadata stripping) or a smaller long side for the footer/header copy (the template copy should be ≤ 40 KB, UI §3.7).
- `nativeImage.createFromBitmap` on macOS expects BGRA.

### 8. `safeStorage`
- Before `app.ready`: `isEncryptionAvailable()` returns **false**. Only ever ask after `ready` (WP2's creds module does).
- After `ready` on macOS: `isEncryptionAvailable()` true; `isAsyncEncryptionAvailable()` exists and resolves true. Methods present: `isEncryptionAvailable, isAsyncEncryptionAvailable, setUsePlainTextEncryption, encryptString, decryptString, encryptStringAsync, decryptStringAsync`.
- `getSelectedStorageBackend` is **absent on macOS** (Linux only): guard with `typeof … === 'function'` (WP2 already does).
- `decryptString` of bytes that are not ciphertext throws `Error while decrypting the ciphertext provided to safeStorage.decryptString.` Treat any throw as "cannot decrypt" (AC-03 move-to-another-machine case).
- A real "unavailable" state cannot be produced on this Mac, so AC-03 must mock it: unavailable = `isEncryptionAvailable() === false`, or `encryptString` throwing. `encryptString` was not called (it creates a "<app name> Safe Storage" keychain item and can prompt).
- `setUsePlainTextEncryption` exists: never call it (no plaintext fallback, security K1/R6).

## Working option set for WP9/WP10
```js
// report/pdf.js (WP10). pageSize is validated to 'A4' | 'Letter' first.
const win = new BrowserWindow({ show: false, backgroundColor: '#ffffff',
  webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
win.webContents.on('will-navigate', e => e.preventDefault());
win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
try {
  await win.loadFile(tmpHtml);                       // mkdtemp + 0600; never a data: URL (fails at ~3 MB)
  return await win.webContents.printToPDF({
    pageSize, landscape: false, printBackground: true, preferCSSPageSize: false,
    margins: { top: 0.6, bottom: 0.7, left: 0.55, right: 0.55 },          // inches
    displayHeaderFooter: true, headerTemplate: '<span></span>',
    footerTemplate:
      '<div style="-webkit-print-color-adjust:exact;print-color-adjust:exact;font:11px Arial,Helvetica,sans-serif;' +
      'color:#5B6B82;width:100%;padding:0 40px;display:flex;justify-content:space-between;gap:12px">' +
      `<span>${esc(provenance)} · ${esc(reportIdVersion)}</span>` +
      '<span style="white-space:nowrap">Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>',
    generateTaggedPDF: true, generateDocumentOutline: true,
  });
} finally {
  if (!win.isDestroyed()) await new Promise(r => { win.once('closed', r); win.close(); });   // never destroy(): see §2
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
```
WP9 (`report.css` / `render-html.js`):
- `<html lang>` and `<title>` are required: they become `/Lang` and the Info title.
- Exactly the headings you want as bookmarks at `h1`–`h3`; anything deeper is not in the outline.
- Real `th scope` and `caption`: they map straight to `/Scope` and `Caption`. Decorative images use `alt=""`.
- Fonts as `data:` URIs inside the HTML (CSP `font-src data:`), since nothing can wait for `document.fonts.ready`.
- Muted grey body text keeps its colour without `print-color-adjust`, but status chips with backgrounds need `printBackground:true` (set) and, to be safe, `print-color-adjust:exact` on the chip.

## AC-23 / AC-24 notes for WP10's smoke
- `/MarkInfo /Marked true`, `/StructTreeRoot`, `/Lang`: present in the catalog. `/Title`: in the Info dictionary, **not** the catalog (recorded gap). No XMP.
- "Page N of M" is in the text layer on every page; PyMuPDF `page.get_text()` finds it. Footer spans sit in the bottom 50 pt.
- The footer is untagged content (not an artifact). Do not claim PDF/UA; say "Tagged PDF. For the most accessible version, use the HTML export."

## Running Electron here (QA notes for later WPs)
- The Claude Code Bash sandbox denies Electron's Mach-port rendezvous (`bootstrap_look_up … Permission denied (1100)`), so renderers die. Electron runs must be outside the sandbox.
- After any Electron crash, macOS shows a modal "reopen windows?" prompt for the dev bundle (`com.github.Electron`) on the next launch and `app.ready` never fires (seen in a `sample` of the main thread: `NSPersistentUIRestorer promptToIgnorePersistentStateWithCrashHistory`). Pass `-ApplePersistenceIgnoreState YES` on the command line (per run; no defaults written).
- `timeout` does not stop a hung Electron; kill by path (`pkill -f "<project>/node_modules/electron"`). Never kill the Ops Portal's Electron.

## Tests
None added (spike WP; the spec row names no tests). Full suite: `node --test "test/**/*.test.js"` → **71 pass, 0 fail**.

## Left / deferred
- Windows: not measured (printToPDF and safeStorage/DPAPI behaviour on win32).
- `safeStorage.encryptString` round trip not run (keychain side effect); AC-03 is a mocked test anyway.
- No PAC/veraPDF run (not installed); findings come from the PDF objects.
- `@page :first` / cover-only margins not tested (D9 accepts the footer on the cover).
- `toJPEG` metadata stripping not measured.

## Touched outside my WP
- `scripts/spike-pdf-inspect.py` (new, throwaway, beside the spike script).
- `docs/build/contracts.md`: added a short WP0 section (print-window and PDF option shape for WP9/WP10).
