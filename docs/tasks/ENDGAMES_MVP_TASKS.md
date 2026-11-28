# Endgames workspace — implementation tasks

Status: **COMPLETE (8/8 implementation tasks complete)**

Repository baseline: [master @ d92a6a6f](https://github.com/abavelski/chess-games-db/commit/d92a6a6f8c179182383d640cb2fea0c13608a9a4).  
This is the single source of truth for the Endgames MVP backlog, design and verification.

## 1. Product contract

Add **Endgames** as a separate top-level workspace beside Games, Openings, My Studies and Maia. It is a local practice notebook, not another archive filter or Kindle game. It must work without a games database, opening library, network service or tablebase.

- Opening Endgames shows saved practice attempts (newest updated first), with starting-position preview or piece summary, title, last played date, side played, result/in-progress status, moves count and last opponent/strength. Empty state offers **New position**. Each attempt has **Analyse**, **Resume** (if unfinished), **Play again** (new independent attempt from the same root) and **Delete** with confirmation. Opening a saved row defaults to analysis, not an automatic engine move.
- New position: paste a complete six-field standard-chess FEN or compose the position using a board and palette of all 12 pieces. Add, move, replace and remove pieces of either color, clear board, reset, flip, choose side to move and human color independently. Include advanced FEN fields (castling, en passant, halfmove and fullmove counters); common endgame defaults are no castling/en passant, 0 and 1. Provide copy FEN. Keep invalid drafts editable with actionable validation, and never start a game from an invalid setup. A valid terminal root may be saved for analysis but must not start an engine search.
- Start versus Stockfish or Maia. Default human color is the side to move; default Maia rating 1500, selectable 600–2600 in 100-point increments (reuse existing selector conventions). Stockfish uses the configured local engine and its existing time/threads/hash settings; no fabricated Stockfish Elo. When engine is to move at the root, it moves first after the attempt has been saved. Human moves are legal chess only, including all four promotions. Show turn, thinking, errors, opponent, move list and game result.
- Change engine or Maia rating at any time, even while the opponent is thinking. The new setting applies from the next uncommitted engine move, immediately re-requesting that same position if necessary. Never clear the game, reset the board or silently substitute a different engine. Keep actual opponent and rating per engine move for mixed-engine history.
- During practice, **Take back** returns to the position before the latest player move. It cancels a pending opponent reply or removes a saved one, and can reopen a practice that just ended. Each take-back saves immediately. Drawings and notes on retained positions stay with those positions.
- Save the initial position on Start and every committed ply (human and engine separately), as well as changes of opponent, annotations and termination. Closing/returning to list must preserve completed plies; unfinished attempts resume only on explicit action. Claim eligible draws, resign or end practice (unfinished PGN result for an abandoned/non-resigned session). Finished attempts remain available for review; playing again never overwrites the original.
- Analyse from root or any played ply, with move navigation, Stockfish evaluation/PV, Maia candidates and probabilities, optional engine arrows/evaluation bar, board flip/resize, and exploring alternative lines without altering the recorded attempt. Return to the played line, and resume the saved game only from its actual last ply. No engine opponent moves in analysis mode.
- Interpret "errors on the board" as likely "arrows on the board"; support right-drag arrows, right-click square marks, colors and clear, in setup/play/analysis. Persist play/analysis manual drawings by position; also provide manual mistake/blunder glyphs (?/??) and notes in analysis. Show engine suggestions on demand in analysis, not during practice by default. Automated whole-game mistake grading is a separate potential enhancement, not a requirement for this MVP.

### Navigation / state transitions

```
Endgames -> Attempts list -> New position -> Setup -> Start -> Play
                |                                  (autosave)
                +-> Analyse saved attempt <----------+
                |          |                         |
                |          +-> Resume (tail only) -> Play
                +-> Play again -> Setup (copy root) -> new attempt
                +-> Delete (confirm) -> Attempts list
```

Explicit states: list, setup (possibly invalid), playing (human turn, promotion, engine turn, saving, retryable error, paused/ended), analysis (selected recorded ply or temporary variation). Switching workspaces pauses live play and all endgame engine work; on return present the saved tail and explicit Resume. Do not let a hidden pane intercept keyboard input or append a move.

## 2. Repository audit and reuse decisions

The repository is Electron + React/TypeScript + chessops + Lichess Chessground and PGN Viewer + better-sqlite3. Existing source references below are relative to this file; review them again before implementation if master has moved.

| Existing code | What to reuse / limitation |
| --- | --- |
| [WorkspaceRoot.tsx](../../src/WorkspaceRoot.tsx) | Lazy-mounted workspace panes, active flag, focus/scroll restoration, VITE_HIDE_MENU. Current workspace union is games/openings/studies/maia; extend it rather than adding another router. |
| [PieceMode.tsx](../../src/PieceMode.tsx), [piece-game.mjs](../../src/piece-game.mjs) | Existing Chessground sandbox, legal Maia play, promotion, drawings, weighted legal candidate selection, repetition/50/75-move handling, epoch-based invalidation. Modal is deliberately transient; it has neither full piece palette nor Stockfish nor storage. Extract reusable logic/controls, preserve modal behavior and tests. |
| [PositionSearchBoard.tsx](../../src/PositionSearchBoard.tsx), [position-search-board.mjs](../../src/position-search-board.mjs) | FEN draft/validation, legal destinations, promotion and flip; reuse helpers, not the archive search workflow. Its setup accepts legal moves, not arbitrary piece placement. |
| [analysis.mjs](../../src/analysis.mjs) | replayPosition, appendMove, sourcePosition, linePreview, analysisKey; these already replay arbitrary initialFen + UCI histories. Use as the common rules contract. |
| [engines.mjs](../../electron/engines.mjs), [engine-ipc.mjs](../../electron/engine-ipc.mjs), [engine-types.ts](../../src/engine-types.ts), [useEngineAnalysis.ts](../../src/useEngineAnalysis.ts) | Local process management, arbitrary FEN validation, UCI castling conversion, Maia policy, settings and cache. EngineManager currently owns one latest request per engine per webContents, and stop(engine) is global for that engine. Completion drops the actual UCI bestmove. Fix these two contracts before live Stockfish play; do not introduce a second engine installation or renderer subprocess. |
| [EnginePanel.tsx](../../src/EnginePanel.tsx), [PgnBoard.tsx](../../src/PgnBoard.tsx), [ReviewMoves.tsx](../../src/ReviewMoves.tsx), [useBoardResize.ts](../../src/useBoardResize.ts), [pgn.mjs](../../src/pgn.mjs) | Reuse review panel, preferences, evaluation bar, PGN viewer, transcript, line preview, orientation and resizing. pgn.mjs already uses chessops startingPosition; verify arbitrary-root behavior with fixtures. |
| [GameReview.tsx](../../src/GameReview.tsx), [OpeningGameReview.tsx](../../src/OpeningGameReview.tsx), [PersonalStudyEditor.tsx](../../src/PersonalStudyEditor.tsx) | Existing examples of composing review UI, keyboard navigation, annotation shapes, drawing brushes, temporary lines and engine suspension. Do not fabricate archive IDs or call archive personal/favourite APIs; don't copy the full review screen. Extract a small shared review/drawing adapter where useful. |
| [PersonalStudiesWorkspace.tsx](../../src/PersonalStudiesWorkspace.tsx), [electron/personal-studies.mjs](../../electron/personal-studies.mjs), [storage.mjs](../../lib/personal-studies/storage.mjs), [validation.mjs](../../lib/personal-studies/validation.mjs), [pgn.mjs](../../lib/personal-studies/pgn.mjs) | Reuse local SQLite lifecycle/IPC authorization, revisions, list UX, save failures and backup pattern. **Not** a direct storage fit: validation rejects SetUp=1 and noninitial FEN, storage hardcodes root_fen and the edit tree starts Chess.default(). Keep their standard-root contract intact in this release; do not send custom-FEN PGN through these APIs. |
| [annotations.mjs](../../lib/personal-studies/annotations.mjs), [edits.mjs](../../lib/personal-studies/edits.mjs) | Existing CAL/CSL drawing, comments and NAG rules; extract root-agnostic shape/note validation/codec if appropriate. Do not invoke the standard-root study tree for an endgame. |
| [kindle-play-game.mjs](../../electron/kindle-play-game.mjs), [kindle-play-studies.mjs](../../electron/kindle-play-studies.mjs) | Precedent for validating engine replies, persist-before-publish, result and revision conflict handling. Kindle is standard-start, Maia-only and has its own controller; no HTTP/server dependency in Endgames. |
| [main.mjs](../../electron/main.mjs), [preload.cjs](../../electron/preload.cjs) | Main-process storage registration and shutdown, narrow contextBridge APIs, authorize sender; renderer never reads SQL/files directly. |

### Architecture and storage contract (proposed)

Use a dedicated app-owned SQLite file under Electron userData, e.g. `endgames.sqlite3` (lazy open, application_id and version 1, bounded input, integrity check, explicit future migrations). Not part of archive migrations 001–009, opening library, or My Studies DB. This isolates practice while avoiding breaking Personal Studies' explicit standard-start assumptions. Reuse its store/service patterns and installed dependencies; do not introduce a new framework. Plan names are proposed, adjust to repository conventions and record deviations here.

One row per played attempt, no parent-position table or deduplication for MVP. Root is immutable once started. A repeated root is a new row.

- `attempts`: UUID id, title, initial_fen (six fields), human_color, selected_engine, maia_rating, revision, created_at, updated_at, state (unfinished/finished/abandoned), result (*/1-0/0-1/1/2-1/2), termination_reason (nullable). Derived tail FEN, SAN and ply count may be cached transactionally but must agree with replay.
- `attempt_moves`: attempt_id FK ON DELETE CASCADE, ply (1-based, unique per attempt), normalized UCI, actor (human/engine), opponent_engine and opponent_rating nullable, created_at. For human moves engine metadata is null; for Maia moves rating required; for Stockfish rating null. Derive SAN from replay, not from untrusted renderer text. Use one documented chessops-normalized castling representation internally and convert at engine boundary as today. Keep full history so repetition works.
- `attempt_annotations`: attempt_id, ply (0=root), validated drawings (bounded array of brush/orig/dest), note, NAGs; FK cascade, unique attempt/ply. Only annotate existing plies; NAGs refer to the move that reached the position and are invalid at root. Separate manual shapes from transient engine autoShapes. Setup drawings may transfer to ply 0. Reuse annotation codecs for PGN export.
- Index updated_at/id and move/annotation lookups. No user-created database path input. Store all related writes transactionally with expectedRevision and, for append, expectedPly. Persist authoritative row before acknowledging a move. On conflict, missing row, corrupt DB or disk failure, retain draft/failed move in memory, pause engine, display error and explicit retry/reload; never silently overwrite or duplicate. Disable concurrent user moves while commit pending, serialize setting changes and saves. Bound title, FEN, moves, notes, shapes and list paging. Do not automatically replace a damaged store.
- Narrow typed `window.endgames`: status, list({offset,limit}), get({id}), create({title,initialFen,humanColor,engine,rating,...}), appendMove({id,expectedRevision,expectedPly,uci,actor,engine?,rating?}), setOpponent({id,expectedRevision,engine,rating}), setAnnotations({id,expectedRevision,ply,...}), finish({id,expectedRevision,reason}), delete({id,expectedRevision}), copyPgn/exportPgn and backup. Names/shape can follow existing APIs; no renderer SQL. Validate fields and replay in main process, including turn, legal move, result/claim eligibility, settings and actor. Auto-terminal result must be committed with the final ply. Return typed fresh snapshots; list returns summaries only. Never accept arbitrary PGN as the authoritative played score.
- Export one standard PGN with SetUp "1", FEN, Result (header and movetext agree), SAN numbered from FEN's fullmove and turn, and optional notes, NAGs and CAL/CSL. Use chessops makePgn/startingPosition and test reparse; do not use Kindle's start-at-move-1 string generator. Include per-move opponent changes as comments or documented headers without misrepresenting a mixed opponent as one fixed Elo. Preserve root counters and Black-to-move numbering. No import of whole PGNs in MVP. Backup uses SQLite online backup with verification/no overwrite, not a raw copy of a live DB.
- In analysis, generate PGN from saved replay, use PgnBoard/reviewPgn and map recorded path to ply (root 0). Temporary branches are session-only; clear branch or return to recorded line without changing original moves or metadata. For MVP, persist annotations on recorded plies only; explicitly show when on an unsaved variation. Do not attach drawings to a different position or ply. No automatic annotation/glyph evaluation job.

### Engine ownership and lifecycle contract

Use current EngineManager, chessEngine settings, engine IPC, UCI bridge and legal Maia candidate sampling. Stockfish must choose the final legal UCI bestmove (not a guessed PV from an intermediate update). Add an optional bestMove field to the existing matching complete event, capturing the drained bestmove line only for the currently active request; handle 0000/(none), illegal or missing move with a clear retryable failure unless terminal. Existing analysis consumers may ignore the field. For Maia reuse chooseMaiaMove on final validated candidates, and record chosen move/rating, not merely latest selected configuration.

Add request-scoped cancellation (e.g. stop(engine,id) conditional on latest ID) while retaining legacy compatibility, and migrate desktop consumers' cleanup to scoped cancellation where applicable. Audit all chessEngine callers, including useEngineAnalysis and PieceMode. Keep per-engine UCI stop/drain queue and latest checks; an old cleanup must never stop a newer search. Do not use analysis cache for choosing an opponent move; analysis can keep existing cache. Limit to one opponent request per active attempt, subscribe before analyze, collect matching events, commit at most once on completion. Track attempt ID, generation, requested ply, FEN/history, opponent and rating; reject stale events and rejected promises before any state mutation or persistence. Invalidate on switch engine/rating, pause, hide, analysis, restart, delete, terminal result, close and unmount. If setting change races with save, serialize; a reply already committed retains the old metadata. Engine starts only when active, explicitly playing, not saving/promotion/terminal and engine's turn. Changing settings during human turn does not start a request. Retry uses current saved tail and current settings. When switching to analysis, cancel play first, then permit analysis requests; on Resume stop analysis first. Keep any hidden workspace review paused. Kindle engine provider remains independent and its regression tests must pass.

## 3. Codex execution protocol and task ledger

Implement in dependency order. One task = one reviewable increment; keep app buildable. Before starting, check current branch/files, read relevant code and tests, update this ledger to IN_PROGRESS. On success run specified gates, record commands/results and implementation commit(s) in Evidence, then mark DONE only if acceptance criteria are met. Use BLOCKED with a precise reason and next action for genuine blockers; do not mark unrun tests passing. If manual verification is outstanding use READY_FOR_REVIEW, not DONE. Do not create a separate backlog document. Do not change real user DBs or require live Maia/Stockfish/network in deterministic tests.

| ID | Task | Depends on | Status | Evidence |
| --- | --- | --- | --- | --- |
| EG-01 | Root setup, replay and outcome contract | — | DONE | `571505d`; analysis, Piece Mode and endgame position tests (14 passed); npm.cmd run build passed. |
| EG-02 | Isolated persistence, IPC and PGN/backup | EG-01 | DONE | `78b3670`; archive suite passed (102 passed, 5 fixture skips), including 4 Endgames storage and IPC tests; build passed. |
| EG-03 | Safe shared engine move/cancellation contract | EG-01 | DONE | `f1d61c5`; 27 targeted engine, opponent, analysis and Piece Mode tests passed; build, engine desktop smoke and Piece Mode desktop smoke passed. |
| EG-04 | Workspace list and position editor | EG-01, EG-02 | DONE | `df664f5`; build and Endgames setup desktop smoke passed with no archive, including keyboard editing, invalid FEN correction, Black root, duplicate, delete confirmation and workspace navigation. |
| EG-05 | Live engine play and autosave | EG-02, EG-03, EG-04 | DONE | `a1b7b42`; 4 session controller tests, build, engine desktop smoke and Endgames desktop smoke passed; verified engine switching, per-ply provenance, markings and underpromotion. |
| EG-06 | Saved attempt analysis and annotations | EG-02, EG-03, EG-05 | DONE | `036a52c`; build, Endgames review/export smoke, personal studies desktop smoke, Games desktop smoke and engine desktop smoke passed. |
| EG-07 | Lifecycle, error and accessibility hardening | EG-04–06 | DONE | `ee305ea`; build, targeted storage/engine/controller tests, Endgames and Personal Studies desktop smoke, and VITE_HIDE_MENU=endgames build/smoke passed. Verified reload, hidden input/play, minimum dimensions and archive/studies isolation. |
| EG-08 | End-to-end release verification | EG-01–07 | DONE | EG-08 commit; all release gates and the guided Windows executable walkthrough passed. See Release verification. |

### EG-01 — Root setup, replay and outcome contract

**Status: DONE.** Proposed modules src/endgame-position.mjs (+ .d.mts) and reusable functions in analysis.mjs / piece-game.mjs.

- Create a pure immutable draft setup model (piece placement, turn, castling, EP and counters); allow temporarily illegal boards in setup only. Validate six fields, standard chess, one king each, no adjacent kings, back-rank pawns, invalid check/side, castling/EP coherence and integer counters; distinguish syntax error, impossible setup, legal terminal. Normalize consistently with chessops; if chessops normalizes EP or castling explicitly document/confirm behavior, don't silently reset meaningful fields. Manual changes clear stale EP and castling rights when appropriate; preserve imported counters unless user changes/reset them. Never use a four-field search hash as the game root.
- Reuse replayPosition/appendMove and pieceGameResult, extract machine-readable terminal and claim outcome while preserving existing Piece Mode text/behavior. Derive result from legal replay, prioritize checkmate, handle stalemate, insufficient material, fivefold and 75-move automatic draws; explicit threefold/50-move claims at current position (prospective claims out of scope), resignation, abandoned practice. Root history starts at root, so no pre-FEN repetitions can be inferred. Reject moves after termination; support arbitrary root with Black to move and non-1 fullmove number.
- Tests: valid rook/pawn endgames, black-to-move counter FEN, invalid syntax/kings/pawns/turn, invalid rights, manual editing/add/remove, underpromotion, castling/EP, SAN numbering, mate/stalemate, repetition, claim and automatic draw, immutable original. Include existing piece-game and analysis tests.

**Acceptance:** pure model independently testable, valid FEN replay matches chessops, no regression to search/Piece Mode. Gate: targeted node --test and npm run build.

### EG-02 — Isolated persistence, IPC, PGN and backup

**Status: DONE.** Proposed lib/endgames/{storage,validation,pgn}.mjs, electron/endgames.mjs, src/endgame-types.ts; wire main/preload.

- Implement schema, parameterized CRUD, paging, transactional append/terminal/metadata/annotations, revision and ply CAS; validate complete history at boundaries and enforce immutable root/actor/side. Test with disposable DB paths. Follow PersonalStudiesStore lifecycle and authorization; lazy opening means no unrelated startup failure. Close on app quit. No archive, personal study or opening schema changes.
- Serialize deterministic PGN from canonical history and annotations including Black start and all six FEN fields. Test zero-ply, unfinished, finished, mixed-engine and export/import via chessops. Add safe copy/export/verified backup handlers; backup includes all attempts, annotations and provenance. Ensure electron-builder includes added runtime modules (lib/**/*.mjs and src/*.mjs are currently packaged; update patterns if structure changes).
- Tests: tests/endgames-storage.check.mjs and tests/endgames-ipc.check.mjs; cover persistence after reopen, stale revisions, duplicates, rollback/disk error, invalid arguments, invalid moves, terminal/claim checks, cascade, paging and unauthorized sender; verify no writes to archive or studies fixture. Test corrupted/unknown schema non-destructive behavior.

**Acceptance:** working typed IPC API without UI; saved FEN/moves round-trip exactly under documented normalization. Gate: npm run test:archive, targeted tests and npm run build.

### EG-03 — Safe shared engine move and cancellation contract

**Status: DONE.** Files electron/engines.mjs, engine-ipc.mjs, preload.cjs, src/engine-types.ts, useEngineAnalysis.ts, PieceMode.tsx and a pure endgame opponent adapter.

- Expose final bestMove in complete events as above; validate UCI and convert to normalized chessops move before append. Keep score sign, MultiPV, Maia candidate parsing and existing analysis APIs. Use existing configuration/settings UI, no additional subprocess or engine protocol.
- Implement scoped cancellation and ownership tests, keeping compatibility with old stop(engine) if needed. Refactor only shared logic needed by both Piece Mode and Endgames. Validate Maia rating range/step for Endgames. Test Stockfish selection from final bestmove when last PV differs, Maia weighted sampling with injected RNG, illegal/missing moves, promotion and castling, failed start, timeout, stopped and late replies. Do not use fake-uci's hardcoded e2e4 on arbitrary roots; extend/add a deterministic legal-position-aware fake Stockfish fixture based on fake-playing-maia.mjs.
- Test stop old ID after newer same-engine analyze, switch Maia rating during search, switch Stockfish/Maia, ignore delayed stopped bestmove, duplicate complete, no move for terminal, both engine analysis consumers and Piece Mode unchanged. Keep Kindle untouched except any essential shared-contract adjustment.

**Acceptance:** correct legal move from either configured engine, old request cannot publish or cancel newer request. Gate: node --test tests/engines.test.mjs tests/analysis.test.mjs tests/piece-game.test.mjs plus new tests, build, engine and Piece Mode desktop smoke.

### EG-04 — Workspace list and manual/FEN setup

**Status: DONE.** Files src/WorkspaceRoot.tsx, proposed EndgamesWorkspace.tsx/EndgameSetup.tsx, styles.

- Lazy-mount Endgames with active prop, aria-pressed navigation, focus/scroll, optional VITE_HIDE_MENU=endgames, no change to persisted Games/Openings startup choice. List first, independent of archive and engines; display loading/error/empty states and bounded paging. Implement create/setup, delete confirmation, opening saved row as analysis entry (wire full analysis in EG-06; clearly label unavailable actions until implemented), Play again from copied root.
- Reuse Chessground lifecycle from PieceMode, FEN draft UX from PositionSearchBoard, existing flip/resize, accessible palette buttons (color + piece), click-to-place/remove in addition to drag/drop. Clear/reset, side to move, human color, FEN fields, paste/copy, inline error. Board and FEN share one draft; invalid FEN keeps last displayed valid arrangement while draft remains invalid. Provide persistent user arrows/squares in setup; distinguish brush mode from piece placement.
- Start validates canonical setup, creates persisted attempt, and opens play shell; no request until EG-05. Saved list/return works even with engines unavailable. Test start after invalid correction, clearing, adding/deleting pieces, black root, duplicate position, list delete and workspace navigation. Keep hidden workspace inert.

**Acceptance:** compose and save custom root from either input method, reopen from list, delete only confirmed target; no archive needed. Gate: build and focused endgame desktop smoke.

### EG-05 — Live play and autosave

**Status: DONE.** Proposed EndgamePlay.tsx and useEndgamePlay.ts or small reducer/controller, shared legal board/promotion components from PieceMode/PositionSearchBoard.

- Wire real opponent selector, Maia rating, engine availability, legal destinations only for human side; flip independent of player color. SAN transcript and counters, status/thinking/errors, retry, claim/resign/end/pause and clear manual drawings. Reuse board instance on engine switch; never remount or discard history on rating changes.
- On start/resume load authoritative snapshot; append and acknowledge each legal human ply before asking engine. Commit engine move only with expected id/revision/ply/generation. Keep one request and one mutation outstanding; queue/serialize settings changes, wait for durable write, then restart same tail when needed. Do not roll back a successfully saved human move when engine fails. Recovery/retry after uncertain acknowledgement fetches snapshot first to avoid duplicate move. Persist user drawing changes using annotation API (bounded, avoid one write per drag frame).
- Leave to list or Analyse cancels pending reply, drains writes or retains draft with error; never save a stale reply. Finish immediately at terminal, no extra engine request. Resume after app restart explicitly from saved tail and settings, including engine-to-move. New attempt from original root is independent. Use safe defaults, reuse settings panel rather than duplicate external engine configuration.
- Tests: Stockfish both colors, Maia both colors, engine-first black/white roots, switching mid-search both directions and Maia strength, switch on human turn, promotion/cancel, terminal root/final move, failed request/retry, disk failure/retry, reload after human move before engine reply, annotations, no late move after leaving/reset/deleting.

**Acceptance:** full play loop with persisted per-ply provenance; one response maximum per turn; no history loss across strength/opponent changes. Gate: new controller tests, build, endgame and engine desktop smoke.

### EG-06 — Analyse saved attempts and annotations

**Status: DONE.** Proposed EndgameAnalysis.tsx; use PgnBoard, ReviewMoves, reviewPgn, useBoardResize, EnginePanel, EvaluationBar, useEngineAnalysis, shared drawing configuration.

- Build review PGN from saved history and annotations. Open root by default (show jump to latest); move navigation first/prev/next/last and keyboard when active, correct Black-start move numbers, board orientation, FEN copy. Keep selected recorded ply separate from saved tail. Reuse Stockfish and Maia lines/probabilities and independently toggled analysis options. Engine rating in analysis is independent of saved opponent; changing analysis rating never rewrites history. Scope review preferences if required so unrelated workspace defaults remain unchanged.
- Use existing engine preview mechanism/extendReviewLine or an equivalent root-aware temporary tree for exploring candidate lines and legal alternatives on the board; clear/return to played line. Do not overwrite played PGN, persist exploratory moves or resume from variation. No archive favourites, study-stops, book/search buttons unless explicitly relevant. Keep review tool options scoped; hide irrelevant toolbar items via small optional props, no change to other review defaults.
- Persist manual arrows and square marks (green/red/blue/yellow), clear, notes, ?/?? (and existing NAG choices where practical) on recorded plies only, including root drawings. Restore marks after navigation/reopen, and separate engine autoShapes and manual shapes. Add PGN copy/export and backup UI. No forced Stockfish/Maia availability to review saved moves.
- Tests: reopen at root with correct FEN, navigate final ply, terminal attempt, zero moves, review as black, both engines, flip/resize, temporary variation then restore original, drawing/mark persistence, clear, manual NAGs, no archive API, no opponent auto-move; unchanged immutable mainline after analysis.

**Acceptance:** saved attempts are useful for full interactive review, analysis does not mutate actual game history, review works with no engine. Gate: build, endgame review smoke, existing personal study and game review smoke.

### EG-07 — Lifecycle, errors, UX and isolation

**Status: DONE.** Files WorkspaceRoot.tsx, main/preload close handling, endgame UI/controller, styles, shared engine callers.

- Audit every transition for cancellation, focus and write ordering (hidden pane, list, setup, analysis, resume, delete, app close, renderer reload, engine configuration changed). Reuse/generalize existing personal-studies:leave and beforeunload pattern if needed; don't break My Studies unsaved change dialog. Guard pending writes/dirty annotation or setup drafts on close/navigation with retry/save/discard as applicable. Cancel search before switching owner; hidden panes have no keyboard shortcuts or engine requests. Late cancellation cannot cancel another workspace's active analysis.
- Accessible labels, visible focus, status/alerts, keyboard piece placement, promotion focus, board responsive sizing at minimum Electron window (920×650), no clipped controls, no interference with archive filters/review. Error paths: storage unavailable, conflicting revision, missing/unconfigured engine, invalid FEN, timeout/invalid response, deletion conflict. No secrets/paths leaked in logs beyond existing policy. No new background service.
- Add deterministic multi-workspace integration coverage for Games, Openings, My Studies and Maia/Kindle while Endgames exists, including hide menu and no archive loaded. Keep userData isolated per test and verify archive/studies DB bytes or semantic snapshots unchanged.

**Acceptance:** safe app/workspace exit and reopen, no stale replies or hidden keyboard/engine activity, accessible layout and graceful failures. Gate: targeted smoke, npm run build.

### EG-08 — Release verification and handoff

**Status: DONE.** No new feature scope.

- Register tests/endgames-desktop-smoke.mjs (or focused split suites) in package.json test:desktop, matching tests/fixtures/desktop-test.mjs and scripts/start-electron.mjs conventions. Add new *.test.mjs and *.check.mjs to existing glob suites. Fake engines only in CI; position-aware UCI fixture must return legal moves from arbitrary FEN. Use temporary userData and no real DB/checkpoints.
- Run npm test (includes test:archive), npm run build, npm run test:desktop; verify packaging via npm run dist:dir and appropriate packaged smoke if environment supports. Record platform, commands, exit codes and any limitations here. Optional manual real-engine checks with configured Stockfish and Maia (npm run engines:verify, npm run test:engines:local as appropriate); no real-engine requirement for CI. Do not claim manual tests run if unavailable.
- Manual walkthrough: start Endgames without archive; paste e.g. `8/8/8/3k4/8/3K4/4P3/8 w - - 0 1`; compose another position from empty board; set Black to move and human White; change Maia 1500->2200 and Stockfish while thinking; draw arrows/marks; play several plies; quit/reopen; analyse all moves and temporary alternative; confirm original score; resume unfinished, play again, delete one attempt, copy PGN and backup. Check a terminal position and underpromotion. Verify other workspaces as before.
- Document user-facing feature in README/product features as appropriate during implementation, but keep tasks/status/evidence in this document. Confirm feature remains offline and isolated, no schema migration or writes to archive, opening library or existing studies; confirm no new dependency without demonstrated need.

**Acceptance:** all required automated gates pass, manual checklist recorded, no outstanding critical blockers; update overall status and all individual tasks/evidence.

### Release verification

Windows 10 x64 (10.0.19045), Node.js 22.17.0, Electron 38.8.6.

| Command | Result |
| --- | --- |
| `npm.cmd test` | Exit 0. 182 JavaScript tests and 103 archive tests passed. Five archive symlink cases skipped because Windows symlink privileges were unavailable. |
| `npm.cmd run build` | Exit 0. TypeScript and Vite passed. |
| `npm.cmd run test:desktop` | Exit 0. All 15 Electron smoke suites passed with disposable profiles and fake engines, including Kindle and Endgames. |
| `npm.cmd run dist:dir -- --win --x64` | Exit 0. Unpacked Windows x64 application built. |
| `node scripts/start-electron.mjs tests/packaged-desktop-smoke.mjs` | Exit 0. Shipped ASAR started and saved a terminal Endgames attempt without an archive. |

Guided walkthrough of the unpacked executable in a disposable profile using DevTools and the native Windows save dialog:

- Started without an archive. Composed a position from the empty board with the piece palette. Created a separate Black-to-move attempt by pasting six-field FEN and playing White.
- Started Maia at 1500, changed it to 2200 while thinking, then switched to Stockfish on the same ply. Only Stockfish's reply committed. Switched back to Maia, played a legal human move, and verified a real Maia 2200 reply with all three plies and their provenance saved.
- Quit and relaunched. Reviewed the saved root and each ply. Drew an arrow and a square mark and saved a note. Checked the evaluation bar, board resize and flip, real Stockfish lines, and real Maia probabilities. Explored a candidate, returned to the played line, and compared the saved moves before and after.
- Copied PGN, resumed from the saved tail, played again from the same root, and confirmed deletion of the new attempt. Saved a checkmated root for analysis and underpromoted to a knight in a separate attempt. Saved a backup through the native Windows dialog and verified the SQLite integrity check and stored counts. Opened Games, Openings, My Studies, and Maia while Endgames remained available.
- Desktop fixtures also verified PGN export, annotation persistence, close and reload guards, hidden pane isolation, and archive and My Studies preservation. Release verification caught a false archive alias report on Windows. Opening publication now compares exact file IDs to avoid NTFS rounding.

### Implemented conventions

- The root keeps coherent en passant targets even when no capture is legal, and keeps the imported counters. Castling rights must match the standard king and rook squares. Moves use chessops king-to-rook UCI internally and standard UCI at the Stockfish boundary. Repetition compares legal en passant rights and starts at the saved root.
- Review uses `reviewPgn` and `ReviewMoves` for the recorded score and the same Chessground component as setup and play for the board. Exports include move-by-move Stockfish or Maia provenance comments, CAL/CSL, NAGs, and the app's lossless brace-escaping convention for notes.
- Endgames uses the existing local engine configuration file and does not require an archive, opening library, tablebase, or local HTTP listener.
- Practice take-backs use the existing revision checks and save the shortened score and its annotations in one transaction. Verified with `npm.cmd test`, `npm.cmd run build`, and `node scripts/start-electron.mjs tests/endgames-desktop-smoke.mjs`.

## 4. Explicit non-goals and decisions to revisit

No Syzygy/Lichess tablebases, curated endgame curriculum, puzzle scoring, cloud sync, external imports/automatic archive extraction, engine Elo calibration for Stockfish, timed games, automated mistake grading or persistent review variations in MVP. These can build on the saved-root/history contract later. No need to generalize Personal Studies custom-FEN support now; revisit only if user asks for unified study collections. Maia's modeled rating is not a guarantee of endgame strength. If user meant automatic error markers rather than arrows, confirm desired grading/thresholds before that follow-up.
