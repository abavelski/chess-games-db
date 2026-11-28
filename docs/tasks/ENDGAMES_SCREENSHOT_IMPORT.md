# EG-09 — Paste screenshot into Endgames setup

Status: **READY_FOR_REVIEW** (automated implementation and verification complete; manual platform checklist outstanding)
Depends on: EG-01–EG-08, already complete.  
Reviewed baseline: [master @ 019499c](https://github.com/abavelski/chess-games-db/commit/019499cfcd1328029741c25d9dbb1d9d8b4916d3).  
Related: [Endgames MVP](ENDGAMES_MVP_TASKS.md). This is an independent post-MVP task; do not reopen completed MVP tasks.

## Goal and exact scope

In **Endgames → New position / Play again → Set up position**, add a button **Paste screenshot** next to the Position FEN field. Copy an image of a chessboard from a book, PDF, Lichess or Chess.com (e.g. Windows Snipping Tool or macOS screenshot-to-clipboard), click the button, and see the recognized position on the existing editable board. The user can correct pieces, select side to move, change orientation and start practice exactly as before.

Use the open-source browser recognition library **@scoriiu/fenshot** (MIT), with ONNX Runtime Web. Recognition is local/offline; do not upload screenshots, introduce an API key, Python environment, cloud service or new chessboard. Only the existing FEN is saved, and only when the user clicks Start practice / Save for analysis. No DB/schema, engine, play, analysis or top-menu changes.

### Desired behavior (implement these, not a new design)

1. Put a secondary **Paste screenshot** button near Copy FEN / Position FEN. Also accept Ctrl+V / Cmd+V containing an image while this setup screen is active, including when the FEN textarea has focus. Normal text paste, including existing FEN paste, remains untouched. Do not intercept paste in other workspaces or after leaving setup.
2. Read image on explicit click (Electron clipboard) or use image Blob from paste event. Display "Recognizing position…" and prevent duplicate simultaneous scans. Provide Cancel. Keep existing board, FEN, title, settings and drawings unchanged during scan. Do not auto-start play.
3. On recognized result, show the screenshot preview (small, bounded), the detected placement on the **existing editable board**, and an explicit instruction: "Check the pieces and board orientation, then select the side to move. A screenshot does not contain move history." Keep the preview available until dismissed, replaced or setup closes. No separate modal/editor necessary.
4. Set detected placement as described below. If the read is uncertain, say "Some pieces may be incorrect. Check and correct the board." Still allow correction on the existing board even if it is illegal (e.g. missing king). Start remains disabled until existing validation accepts it. If recognition returns null, fails, receives no image, or image is too large, show a useful error and leave the entire previous draft unchanged.
5. Provide a **Screenshot orientation** control (White at bottom / Black at bottom) while the scan result is shown. Apply detected orientation as a suggestion, not a certainty. Changing this control rotates the recognized placement 180° (reverse ranks AND files; do not swap piece colors) and changes display orientation to match the source. Existing **Flip board** only changes view, never FEN. For clarity, after the user manually edits placement or types a new FEN, hide the screenshot-orientation control (or disable it with explanation); do not regenerate the board and lose corrections. Keep screenshot preview dismissible. For pawnless endgames orientation cannot reliably be inferred: the control is essential.
6. Turn: retain the current board's chosen side to move (fresh setup is White); user can change it via existing Side to move selector. Human color/followTurn, title, engine and Maia rating remain as configured. New screenshot is a new placement: reset castling and EP to "-", halfmove to 0 and fullmove to 1. Never infer castling merely from a king/rook on their home squares. Clear old manual drawings on successful replacement (not on error/cancel). Reset board still restores initial draft and clears screenshot-specific state.
7. Applying a scan is a draft edit: call onDirty; keep board and FEN textarea synchronized. The existing discard confirmation protects it. Cancel or leaving/starting/resetting/editing during scan invalidates pending work; a late result must never replace a newer draft or update a hidden/unmounted workspace.

## 1. Existing files (read these first)

| File | Relevant existing behavior / minimal change |
| --- | --- |
| [src/EndgameSetup.tsx](../../src/EndgameSetup.tsx) | Main target. Holds fen, text, title, followTurn, human, orientation, opponent, tool, shapes, notice; edit(value) changes both board FEN and textarea and calls onDirty. paste(value) only updates board on legally valid FEN, so **do not use paste for recognized incomplete/illegal placements**. |
| [src/endgame-position.mjs](../../src/endgame-position.mjs) | validateEndgameFen returns syntax, position (king-count issue possible), or valid; editEndgameBoard supports incomplete boards. Use its existing legality checks, not a new chess validator. |
| [src/EndgameBoard.tsx](../../src/EndgameBoard.tsx) | Chessground board reacts to fen/orientation props, supports manual palette and drawings. No changes expected. |
| [src/EndgamesWorkspace.tsx](../../src/EndgamesWorkspace.tsx) | Passes active, busy, initial, onDirty, onStart; setup leave/discard handling already works. No changes expected. |
| [electron/endgames.mjs](../../electron/endgames.mjs) | registerEndgames already receives clipboard and authorize. Add one narrow read-only action in existing authorized IPC. No DB access for image. |
| [electron/preload.cjs](../../electron/preload.cjs), [src/endgame-types.ts](../../src/endgame-types.ts) | Add corresponding typed endgames clipboard action to existing allowlist/interface. |
| [vite.config.ts](../../vite.config.ts), [index.html](../../index.html), [package.json](../../package.json) | Vite base './', Electron file-loaded dist, strict CSP; assets and WASM must work in both dev and packaged app. |
| [tests/endgames-ipc.check.mjs](../../tests/endgames-ipc.check.mjs), [tests/endgames-desktop-smoke.mjs](../../tests/endgames-desktop-smoke.mjs) | Follow existing authorized fake clipboard, temporary userData, real Electron test pattern. Existing test:desktop includes endgames smoke. |

## 2. Implementation steps (do in order, keep changes small)

### Step A — Add the recognizer and local assets

**Status: DONE**

Upstream sources: [package README / API](https://github.com/scoriiu/fenshot/tree/main/packages/fenshot), [package manifest](https://github.com/scoriiu/fenshot/blob/main/packages/fenshot/package.json), [recognizer source](https://github.com/scoriiu/fenshot/blob/main/packages/fenshot/src/recognize.ts), [orientation source](https://github.com/scoriiu/fenshot/blob/main/packages/fenshot/src/fen.ts).

The inspected upstream manifest is version 0.1.6 and tests against onnxruntime-web 1.26.0. First verify published versions with `npm view @scoriiu/fenshot@0.1.6 version` and `npm view onnxruntime-web@1.26.0 version`. If available, use `npm install --save-exact @scoriiu/fenshot@0.1.6 onnxruntime-web@1.26.0` and commit package.json + package-lock.json. If unavailable, choose the nearest published compatible version, inspect installed types/README and record actual version here. Do not guess an API or install a Git branch. Keep upstream MIT license/required dependency notices with redistribution.

Create a small renderer-only module `src/endgame-screenshot.ts`. Use one lazily initialized recognizer (no model initialization until first scan); the library supports Blob/File and returns a result or null. Shape of integration (adapt to installed typings; not a second recognition algorithm):

```ts
import { createRecognizer, resolveOrientation, flipPlacement } from '@scoriiu/fenshot';
// Obtain these URLs from Vite-bundled LOCAL assets, see below.
const recognizer = createRecognizer({
  modelUrl,
  wasmPaths: { mjs: wasmModuleUrl, wasm: wasmBinaryUrl },
});
const result = await recognizer.recognize(imageBlob);
if (!result) throw new Error('No chessboard found. Try a clearer screenshot of a complete 2D board.');
const suggestion = resolveOrientation(result.placement);
// result.placement is raw white-at-bottom reading, not necessarily correct orientation.
// suggestion.placement is the corrected guess, suggestion.orientation is white or black.
// Use result.reliable and confidence for warnings. Do not reject solely for low confidence.
// Keep raw placement for a later explicit orientation override.
```

The upstream 0.1.6 source supports exact per-file wasmPaths URLs and imports onnxruntime-web/wasm. Use the installed package export for the model (`@scoriiu/fenshot/model/chess-tiles-v2.onnx?url`) if Vite resolves it. Locate the matching `ort-wasm-simd-threaded.mjs` and `ort-wasm-simd-threaded.wasm` from that same installed ONNX version (verify package export paths). Prefer ?url asset imports, using Vite-resolvable relative node_modules paths if exports block imports. If that does not work, add a tiny deterministic Vite plugin/script to copy these three assets from pinned node_modules into dist and serve them in dev. Do not copy arbitrary files, commit binary dependencies, use absolute /models paths or CDN URLs. Use base-relative URLs resolving to the emitted assets. Ensure mjs and wasm are emitted unchanged, not split/mismatched; check dist after build. Existing electron-builder includes dist/**/*.

Important: packaged Electron uses file:// and index.html has restrictive CSP. Test actual inference in built Electron, not just dev server. If WASM compilation is refused, add only `'wasm-unsafe-eval'` to script-src (retain 'self' and existing dev-only React refresh rule). If preview uses object URLs, allow blob: only in img-src, or use bounded data URL preview already supported. If ORT requests workers, use single-thread WASM where supported or narrow worker-src to required local sources; do not add broad unsafe-eval, wildcard sources, remote hosts, disable webSecurity, nodeIntegration or sandbox. If local file fetch fails, diagnose first; use narrow local asset loading (e.g. fixed-name trusted IPC bytes and locally scoped Blob URLs, with required CSP only) only if necessary. Avoid global Electron protocol/refactor. Do not mark complete on dev-only success. No remote fallback. If packaged runtime is genuinely blocked, stop and document the exact error, environment and attempted fix here.

### Step B — Clipboard transport

**Status: DONE**

Add `readClipboardImage(): Promise<Uint8Array | null>` on window.endgames in endgame-types.ts and preload action allowlist. Implement it in existing electron/endgames.mjs registerEndgames actions using clipboard.readImage(), isEmpty(), getSize(), toPNG(). It must use current authorize guard, not call store.open(), not read clipboard text/paths or write to disk.

- Return null for empty/non-image clipboard. Bound decoded dimensions (each <= 4096 and area <= 16 megapixels) before encoding; bound PNG bytes <= 16 MiB after encoding; throw clear user-facing message asking for a smaller crop if exceeded. Return Uint8Array from Buffer; use owned ArrayBuffer/Uint8Array copy when building Blob in TS (avoid BlobPart generic typing errors with ArrayBufferLike).
- For Ctrl/Cmd+V, use an active setup-scoped paste handler. Find first image/png or image/jpeg clipboard item (getAsFile or files); accept only supported image MIME, apply same byte/dimension limits before recognition. Only preventDefault when an actual supported image is consumed; text-only paste into textarea/input must still work. Prevent duplicate event listeners and scans. Do not call IPC on every keyboard event. Restrict to active && !busy; use cleanup. No global listener in WorkspaceRoot.
- Do not persist or log screenshots, image contents, or clipboard data. Release object URLs/ImageBitmaps created by our code when replaced/unmounted. Library-internal lifetime is its responsibility.

### Step C — Recognized placement → existing editor

**Status: DONE**

Add a tiny pure helper to endgame-position.mjs (+ its .d.mts), e.g. `screenshotFen(placement, turn)`. Validate only the *syntactic* placement: eight ranks expanding to eight squares using standard piece symbols and 1–8; reject malformed output; turn w/b. Compose `placement + ' ' + turn + ' - - 0 1'`. Use existing validateEndgameFen for start eligibility; do NOT require legal position to display a scan, and do NOT use fenshot placementToFen (it infers castling). Add helper tests to tests/endgame-position.test.mjs or new tests/endgame-screenshot.test.mjs.

In EndgameSetup:
- Use current edit(value) path for recognized syntactically valid placement (sets fen + text and onDirty); clear drawings, reset tool to move, set orientation from suggestion, set screenshot metadata/warning only after current request accepted. Notice ordering matters: edit clears existing notice, so set success status afterward. Use explicit full FEN so both board and text agree. Missing king is normally suppressed by showError; add explicit scan warning when validation is invalid, including missing king. Never send invalid FEN to engine or storage.
- Keep raw placement separate from guessed orientation. When switching source orientation use raw for White or flipPlacement(raw) for Black, call edit with current turn and neutral metadata, adjust orientation; never rotate twice. This is distinct from view-only Flip board. Disable/hide source orientation after manual placement/FEN changes; keep corrections. Manual Side to move should still work. Use existing controls rather than add a second editor.
- Minimal scan lifecycle: ref generation + mounted/active/current draft guard, scanning state, small preview and error. Increment generation synchronously on cancel, draft edits (including clear/reset), start/leave or any invalidating control; cleanup on active/busy change/unmount. Compare generation and active guard after every await before setState/edit/onDirty, including clipboard read. If user changes settings during scan, either cancel scan or use current values, never stale captured values. Prevent overlapping calls even on rapid click; while underlying inference runs after cancel, disable retry until it settles or serialize the next scan. No need to terminate ONNX runtime.
- Apply screenshot result once only. On failure/cancel preserve previous FEN, shapes and settings. When leaving active setup clear preview and invalidate scan, with existing discard behavior unchanged. Add accessible status/alert text and styles only in endgames.scss as needed. Keep usable at 920x650 window; screenshot thumbnail should not force scrolling horizontally or cover board controls.

### Step D — Tests and release verification

**Status: READY_FOR_REVIEW**

1. Unit tests (node test runner; no DOM needed for pure helper): valid and malformed placement, Black turn, default metadata even for home-square kings/rooks, missing king still displayable and Start invalid, rotation of asymmetric placement (including pawnless case), no color swapping. Use `8/8/8/3k4/8/3K4/4P3/8` as known asymmetric fixture.
2. Extend tests/endgames-ipc.check.mjs: fake NativeImage clipboard read empty, valid bytes, oversize dimensions/bytes, unauthorized sender. Verify no DB created by read action. Existing PGN export assertions remain. Fake only IPC boundary, not entire feature.
3. Add a deterministic **actual recognition** Electron test using a local PNG fixture with known FEN (e.g. render a clean 2D board with app's existing licensed chess pieces and contrasting squares, or use a permitted upstream golden fixture with attribution). Include fixture source/license/expected placement. Prefer a white-bottom and rotated/pawnless fixture; use known actual piece placement, not merely "recognizer returned something". No external screenshot downloading in tests. Use Electron clipboard.writeImage(nativeImage.createFromPath(...)) then click Paste screenshot; wait for correct FEN + board data-fen. Real inference must run on CPU/WASM without external engines or network. Check normal text FEN paste, image paste event, no-board image/error, source orientation override, view-only Flip, manual correction, legal Start and persistence through existing flow, no draft mutation when no image. Test low confidence and stale result via a small injectable scan helper/fake deferred promise if actual scan is nondeterministic; do not expose a production global test hook. Check leave/reset during scan does not resurrect draft. Use tests/fixtures/desktop-test.mjs and temporary userData.
4. Run `npm test`, `npm run build`, `node scripts/start-electron.mjs tests/endgames-desktop-smoke.mjs` and any new smoke; register new smoke in package.json test:desktop if separate. Run full `npm run test:desktop`. Run `npm run dist:dir` and actually scan a known fixture with packaged binary offline, verifying no missing model/WASM/CSP errors. If packaging or platform clipboard access cannot be tested in agent environment, record that precisely and mark READY_FOR_REVIEW, not DONE. Do not modify real databases. No external engine needed for scan.
5. Manual checklist (human if agent cannot use real system clipboard): Snipping Tool / macOS screenshot-to-clipboard → Endgames New position → Paste screenshot; screenshot from book or Lichess; flipped/pawnless board → orientation override; set Black to move, correct one piece with palette, Start; invalid screenshot → error and previous draft intact; Ctrl+V text FEN still works; offline packaged app on intended platform.

## 3. Definition of done / agent instructions

- [x] A: Pinned, licensed local recognizer and assets work in built Electron.
- [x] B: Authorized bounded clipboard image read plus scoped image paste; no storage or text-paste regression.
- [x] C: Recognized position on existing editable board, orientation correction, neutral history fields, warnings, cancel/stale guards; no automatic save/start.
- [ ] D: Tests pass and actual fixture/packaging are verified; manual platform checklist remains for review.

Keep this one task small. Do not rewrite Endgames MVP, implement screenshot capture, add camera/file upload/drag-drop, build a crop UI, train a model, add automatic move-history recognition, or add screenshot OCR elsewhere. If the board is not recognized tell user to crop to a full straight 2D board; manual/FEN workflow is always available. Prefer Fenshot; only propose a replacement if the pinned library is demonstrably incompatible, document why before introducing another dependency.

Start by marking task and Step A IN_PROGRESS. Update each step status to DONE only after its checks pass; use BLOCKED with concrete error or READY_FOR_REVIEW for missing manual checks. Keep exact versions, test commands/results, commits and limitations below. Commit implementation and updated status together. No implementation or tests were performed when writing this plan.

### Evidence (fill in during implementation)

- Dependencies / versions: `npm view @scoriiu/fenshot@0.1.6 version` → `0.1.6`; `npm view onnxruntime-web@1.26.0 version` → `1.26.0`; installed exact versions in `package.json` and `package-lock.json`. Redistribution notices are in `public/licenses/fenshot-MIT.txt` and `public/licenses/onnxruntime-web-MIT.txt`.
- Asset locations / CSP changes: `src/endgame-screenshot.ts` uses Vite `?url` imports for the local model and matching ONNX Runtime WASM pair. `npm run build` emitted `dist/assets/chess-tiles-v2-Dyx0_xzq.onnx`, `dist/assets/ort-wasm-simd-threaded-Blof5Tg3.mjs` and `dist/assets/ort-wasm-simd-threaded-CDsxkEtH.wasm`; hashes match the pinned `node_modules` sources byte-for-byte. Production CSP adds only `'wasm-unsafe-eval'` to `script-src` and `blob:` to `img-src` for the bounded preview.
- Test commands, results and actual fixture FEN: `npm test` passed (184 unit tests; 103 archive checks, 5 expected skips); `npm run build` passed; `node scripts/start-electron.mjs tests/endgames-desktop-smoke.mjs` passed; `node scripts/start-electron.mjs tests/endgames-screenshot-desktop-smoke.mjs` passed; `npm run test:desktop` passed. The deterministic local fixture is `tests/fixtures/endgame-screenshot.png`, with expected placement `8/8/8/3k4/8/3K4/4P3/8` and imported FEN `8/8/8/3k4/8/3K4/4P3/8 w - - 0 1`. The smoke covers native clipboard read, image paste event, text FEN paste, orientation override, view-only flip, manual correction, no-image preservation, reset/cancel stale-result protection, and persistence.
- Packaged offline verification (OS): On Windows 10.0.19045, `npm run dist:dir` completed and produced `release/win-unpacked`. `node scripts/start-electron.mjs tests/endgames-screenshot-desktop-smoke.mjs --packaged` loaded `resources/app.asar` via `file://` and recognized the fixture offline with no renderer/preload model, WASM or CSP errors; the packaged `Annotated Games Explorer.exe` was present. The harness exercises packaged ASAR resources using the Electron test host, not a separately launched installer executable.
- Manual verification / outstanding limitations: Automated native clipboard coverage uses `clipboard.writeImage(nativeImage.createFromPath(...))` and a real Electron paste event. Human review remains for Windows Snipping Tool and macOS screenshot-to-clipboard, book/Lichess/Chess.com samples, flipped/pawnless screenshots on the intended target platforms, and the final offline packaged-app checklist. No screenshot data is logged, uploaded or stored.
- Implementation commit(s): `661dec0` — Implement EG-09 screenshot import.
