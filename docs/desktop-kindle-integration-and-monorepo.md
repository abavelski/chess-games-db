# Desktop Chess + Kindle Chess: integration and monorepo assessment

**Date:** 2026-11-28  
**Status:** Proposed architecture / decision support (not an approved implementation plan)  
**Scope:** `abavelski/chess-games-db` and `abavelski/kindle-chess-puzzles`

## Executive summary

Treat the projects as a single personal chess ecosystem, not as one executable. The desktop should be the authoring, catalogue, analysis and engine hub; the Kindle products should remain small, independently installed, e-ink-native clients that can review and solve downloaded content offline. Play continues to require the desktop engine.

**Recommendation:** first prove a desktop-to-Kindle review queue using the existing PGN-to-JSON pipeline; then consolidate into a modular, polyglot monorepo if both projects will continue evolving together. Retain the independent Electron/npm and Rust/Cargo toolchains, desktop and Kindle release identities, and runtime storage boundaries. Do not port the desktop to Rust, port Kindle to web technology, share SQLite files, or require a network connection for existing offline features.

Repository consolidation and product integration are independent decisions. A monorepo makes coordinated changes easier; it does not itself implement sync. The highest-value early work is a reliable content export with stable identities and round-trip progress, not moving folders.

The current Maia integration is stronger than just an engine bridge: desktop code already persists a Kindle game into My Studies, creating a study and updating its revision after committed turns. This is a working architectural precedent for desktop authority, thin device clients, and product-specific adapters.

## 1. Evidence and present architecture

This is a static review of repository trees, selected implementation files, contracts, tests and workflows on the default branches. The inspected baselines are:

- Desktop [master @ e9b5676](https://github.com/abavelski/chess-games-db/tree/e9b5676a34fe27414345be0bff69d18f5f1487aa).
- Kindle [main @ f091a3c](https://github.com/abavelski/kindle-chess-puzzles/tree/f091a3c6519c83e76a1e7774e6ebbce83dde07f2).

No applications were built, device accessed, actual personal databases inspected, or migration executed for this report. Estimates are planning ranges, not measured delivery times. Historical MVP documents sometimes describe superseded behavior; current code and post-MVP documents take precedence.

### 1.1 Desktop

| Area | Implementation | Implication |
| --- | --- | --- |
| UI | Electron 38, React 19, TypeScript, Vite, Lichess PGN Viewer/Chessground | Keep the existing desktop renderer and IPC security boundary. |
| Chess rules | chessops; PGN parsing/normalization in JS modules | Authoritative legal replay can stay on desktop. |
| Archive | `ChessArchive`, better-sqlite3, v7 games schema, compressed PGN, `game_key`, `pgn_sha256`, derived indexes | Export logical game records through existing readers; never ship or remotely expose the archive. |
| User data | My Studies with UUID and optimistic revision; opening user state; personal game overlays; endgames SQLite | Preserve distinct ownership, migrations and backups; add a small separate sync store if needed. |
| Engines | Local Stockfish/Maia, UCI process layer, Python Maia bridge | Reuse existing configuration; keep analysis and playing sessions isolated. |
| Kindle service | `kindle-play-http/game/maia/lifecycle/studies.mjs` | Natural starting point for a LAN companion service, not a reason to mix sync with game-state logic. |
| Release | npm, electron-builder, native SQLite rebuild; Windows update/bootstrap scripts | Keep app ID, installer/update names, resource paths and userData unchanged. |
| Testing | Node tests, archive checks, Xvfb Electron smoke tests, benchmarks | Keep all current gates and introduce shared contract fixtures. |

The archive is not distributed in Git or installers. My Studies stores validated PGN as its canonical chess tree and uses expectedRevision for edits. Endgames persists moves separately, supports custom positions and exports PGN. Opening content, user repertoire state and original archives have different lifecycles. These are reasons to expose domain services rather than design a single universal writable database.

References: [README](../README.md), [package.json](../package.json), [database reader](../electron/database.mjs), [archive schema](../db/migrations/007_games.sql), [study contract](personal-studies/CONTRACT.md), [study data model](personal-studies/DATA_AND_INTEROP.md), [desktop CI](../.github/workflows/ci.yml).

### 1.2 Kindle

The Kindle repository is already a small monorepo. Its Cargo workspace has three independent binaries (Puzzles, Game Review, Chess Play), plus a transitional combined compatibility target. Its internal separation is valuable:

| Component | Responsibility |
| --- | --- |
| `chess-model` | Board, FEN, UCI, generic authored analysis model |
| `chess-core` | Puzzle/review/play product state, progress, settings |
| `eink-ui` | Deterministic grayscale drawing, board/widgets and damage calculations |
| `chess-render` | Product screens and hit testing |
| `kindle-app` | Product composition, runtime, storage, network adapter for Play |
| `kindle-platform`, `fbink-sys` | Input, display, power, FBInk boundary |
| `tools/pgn_review_converter.py`, `tools/pgn_converter.py` | Host-side PGN legality validation, variation replay and JSON generation |
| `support/chessnut-move` | Separate native/worker support with its own pins and toolchain |

The device is not intended to run a desktop chess engine or general PGN parser. Its existing converters precompute board positions and rich analysis trees; the runtime browses these efficiently. The Rust model is not a replacement for a complete host chess rules engine.

Data isolation was deliberately implemented and device-verified. Puzzles uses `/mnt/us/kindle-chess`, Review uses `/mnt/us/kindle-game-review`, and Play uses `/mnt/us/kindle-chess-play`. Do not undo the split or expose one product's state files to another. A shared network helper may be reused by each product without sharing runtime ownership.

Review collections (`games*.json`) and puzzle collections (`puzzles*.json`) are separate v1 formats. Both have an 8 MiB current file-size cap (puzzle legacy compatibility warning at 256 KiB). Review identity is collection + game ID; resume includes move path, FEN, orientation and UI state. Puzzle progress uses collection filename and puzzle ID, with current ID and solved-ID set. Collection rename/split can therefore lose apparent progress unless explicitly migrated. Existing converters and tests are assets, not disposable implementation details.

Kindle builds use Rust 1.85.1, ARMv7 hard-float, pinned Zig/glibc 2.35 baseline, recursive FBInk submodule checkout, product-specific source receipts, artifact verification, and separate tar/KPM outputs. Preserve the framebuffer supervisor, package identity, device roots and optional Chessnut worker isolation.

References (pinned Kindle baseline): [Cargo workspace](https://github.com/abavelski/kindle-chess-puzzles/blob/f091a3c6519c83e76a1e7774e6ebbce83dde07f2/Cargo.toml), [architecture](https://github.com/abavelski/kindle-chess-puzzles/blob/f091a3c6519c83e76a1e7774e6ebbce83dde07f2/docs/ARCHITECTURE.md), [data separation](https://github.com/abavelski/kindle-chess-puzzles/blob/f091a3c6519c83e76a1e7774e6ebbce83dde07f2/docs/DATA_SEPARATION_PLAN.md), [review format](https://github.com/abavelski/kindle-chess-puzzles/blob/f091a3c6519c83e76a1e7774e6ebbce83dde07f2/docs/GAME_REVIEW_FORMAT.md), [collection update policy](https://github.com/abavelski/kindle-chess-puzzles/blob/f091a3c6519c83e76a1e7774e6ebbce83dde07f2/docs/COLLECTION_UPDATES.md), [build/deploy](https://github.com/abavelski/kindle-chess-puzzles/blob/f091a3c6519c83e76a1e7774e6ebbce83dde07f2/docs/BUILD_DEPLOY.md).

### 1.3 Existing integration: the model to extend

The desktop already owns an optional LAN HTTP listener and authoritative Maia game session. Existing v1 routes are health, create game, current game, move and resign, under `/api/v1`. Current game code supports both player colors, standard UCI history, SAN history, gameId, timestamps and expectedPly. Kindle uses a worker-based HTTP client and renders confirmed state, avoiding blind retries after a timeout. Desktop `createKindleStudyPersistence` creates/updates a My Studies record with KindleGameId and origin_kind kindle-play; conflicts or storage errors prevent successful turn publication. Active play state is still in memory; persisted study survival is not equivalent to resumable engine state after desktop restart.

The original MVP contract is copied into both repos and the improvement plans reference one another. This illustrates the actual maintenance problem: duplicated contracts, cross-repo changes and coordinated fixtures, not duplicated rendering code. The current listener is opt-in, trusted LAN, unauthenticated HTTP. That is a deliberate limited-scope baseline, **not sufficient by default for exporting private libraries or accepting progress writes**.

References: [server MVP](tasks/kindle-play-server/README.md), [post-MVP plan](tasks/kindle-play-server/IMPROVEMENTS_PLAN.md), [HTTP router](../electron/kindle-play-http.mjs), [game](../electron/kindle-play-game.mjs), [study persistence](../electron/kindle-play-studies.mjs), [lifecycle](../electron/kindle-play-lifecycle.mjs), [Kindle improvements](https://github.com/abavelski/kindle-chess-puzzles/blob/f091a3c6519c83e76a1e7774e6ebbce83dde07f2/docs/KINDLE_PLAY_IMPROVEMENTS.md).

## 2. Product integration opportunities

Rank by usefulness to a personal chess-study workflow and implementation risk, independent of repository layout.

| Priority | Feature | Example workflow | Complexity |
| --- | --- | --- | --- |
| 1 | Review queue | Select annotated games/favourites/My Studies on desktop, download to Scribe | Medium |
| 2 | Review progress | Resume a game on either device; distinguish unfinished/reviewed | Medium |
| 3 | Puzzle publishing | Author or import a tactical exercise on desktop, solve offline on Kindle | Medium |
| 4 | Puzzle progress | Return solved IDs, later attempts and spaced repetition to desktop | Medium |
| 5 | Maia-to-review | Send saved Kindle Play study to Kindle Review or open desktop analysis | Low once review export exists |
| 6 | Endgame practice | Export a saved endgame or curated puzzle; later start Maia from selected FEN | Medium–high |
| 7 | Opening study | Export selected annotated model games/lines; later create repertoire drills | Medium–high |
| 8 | Two-way annotated editing | Edit comments/variations on either device, merge conflicts | High; defer |
| 9 | Cloud/multi-user sync | Access anywhere without desktop on | High; defer absent need |

Do not treat a ChessBase critical-position marker or any engine best move as a ready-made puzzle: a graded exercise needs an intentionally authored root, correct solution and alternatives, validated replay, and stable identity. A full opening library on Kindle is also not necessary; a curated offline slice delivers much of the benefit with less data.

The first useful end-to-end journey is: select a game in desktop Games/My Studies → publish to a named Kindle Review queue → fetch when connected → read without Wi-Fi → return review checkpoint → desktop opens the same game/position. Start with file export, then add network automation. Preserve optional manual USB/SSH delivery.

## 3. Repository options

### A. Independent repositories, integrated through APIs and files

Keep both repos unchanged structurally; publish a versioned protocol specification and cross-repo test fixtures in one authoritative repo. Kindle consumes pinned snapshots of fixtures or runs compatibility tests against released desktop versions. Existing separate release pipelines remain intact.

**Benefits:** minimal migration, easy independent distribution, easy rollback, no native build disruption.  
**Costs:** coordinated PRs, version skew, potential duplicated specifications, more manual context for development agents.  
**Best when:** Kindle also develops as a general e-ink platform or the projects rarely change together.  
**Verdict:** best immediate path; viable permanently.

### B. Independent repositories plus a shared package/contract repository

Extract versioned schemas, examples and converter tooling to a third repo (or publish an immutable tagged artifact from one existing repo). Both consumers pin versions; update dependencies explicitly. Prefer language-neutral artifacts rather than JS/Rust native bindings.

**Benefits:** clear ownership/versioning; consumers may release independently; reusable for future Kobo.  
**Costs:** a third lifecycle, release automation, dependency bootstrap, compatibility bookkeeping. A Git submodule is not necessary for small schemas and fixtures; a pinned release asset or vendored snapshot can be simpler.  
**Best when:** external consumers require independently versioned shared libraries.  
**Verdict:** likely overkill for two apps maintained by one person; reconsider if a third independent project emerges.

### C. Modular polyglot monorepo

One Git repository, independent product roots and release jobs, common contracts, test data, integration tooling and roadmap. Keep the existing Kindle workspace internally intact.

**Benefits:** atomic protocol/server/client changes, one PR and issue backlog, cross-language fixture testing, easier agent context, simpler discovery of duplicated responsibilities, coordinated architecture docs, easy new products within the same project.  
**Costs:** initial Git import and path changes, combined checkout, larger CI surface, potential accidental cross-product coupling, distinct release versions still needed. Git history import does not migrate issues/PRs/releases automatically.  
**Best when:** the same owner frequently develops coordinated features, as Maia already suggests.  
**Verdict:** preferred target if the initial review workflow confirms ongoing joint development.

### D. One runtime / one application / common implementation language

Port one product's rules, state and UI stack to the other; or make the Kindle depend on a desktop-rendered web frontend.

**Benefits:** possible limited logic reuse in theory.  
**Costs:** large rewrite, performance and native device risk, loss of offline operation, more packaging complexity, duplicate existing validation work, likely regression of working e-ink interactions.  
**Verdict:** reject. A monorepo does not require a monolith.

### Decision matrix

Scores are subjective (5 = favorable), weighted for a single maintainer expecting continued integration; not empirical measurements.

| Criterion | Weight | A | B | C | D |
| --- | ---: | ---: | ---: | ---: | ---: |
| Coordinated changes | 25% | 2 | 3 | 5 | 5 |
| Low initial risk/effort | 20% | 5 | 3 | 3 | 1 |
| Independent builds/deployments | 20% | 5 | 5 | 5 | 1 |
| Contract reuse / integration testing | 20% | 3 | 4 | 5 | 3 |
| Low ongoing maintenance | 15% | 3 | 2 | 4 | 1 |
| Weighted score / 5 | | 3.55 | 3.45 | 4.45 | 2.40 |

If minimizing immediate changes dominates, A wins operationally. The recommended strategy uses A first, then C. B is the fallback if separate repository identity matters; D offers little benefit proportional to risk.

## 4. Proposed architecture: separate products, shared boundaries

```mermaid
flowchart TD
    UI[Desktop React UI] --> IPC[Authorized Electron IPC]
    IPC --> DS[Desktop domain services]
    DS --> ARC[(Game archive / openings)]
    DS --> USER[(Studies / endgames / user overlays)]
    DS --> SYNC[(Small companion sync store)]
    DS --> ENGINE[Local Stockfish / Maia]
    LAN[Opt-in LAN companion HTTP service] --> DS
    DS --> CONV[Host PGN conversion and validation]
    CONV --> SYNC
    KR[Kindle Review] <-->|Collections and checkpoints| LAN
    KP[Kindle Puzzles] <-->|Collections and progress| LAN
    PLAY[Kindle Play] <-->|Existing v1 play API| LAN
    KR --> R[(Review JSON / resume)]
    KP --> P[(Puzzle JSON / progress)]
    KR -. shared Rust platform .-> CORE[Kindle workspace crates]
    KP -. shared Rust platform .-> CORE
    PLAY -. shared Rust platform .-> CORE
```

Keep the renderer unaware of direct database paths and HTTP listener internals. New routes call constrained desktop domain functions; no arbitrary SQL, filesystem access, archive mutation or engine configuration through the LAN. Keep engine requests serialized and isolated from content sync. The existing listener could host a separately mounted sync router after an explicit enable/pairing step; alternatively run a second opt-in listener while experimenting. Reuse lifecycle/status logging and request validation, not the Play state machine.

### Data ownership

| Data | Authority | Device behavior |
| --- | --- | --- |
| Archive game/source and opening library | Desktop, read-only from sync | Curated snapshots |
| Personal studies / endgame attempts | Desktop existing stores | Read-only published copies initially |
| Review queue / puzzle catalogue | Desktop companion store | Downloaded manifest and files |
| Puzzle exercise content | Desktop authored or imported source | Existing offline JSON |
| Solved state / practice attempts | Device-generated events; desktop aggregate | Durable local state plus retryable outbox later |
| Review checkpoints | Per-device updates; explicit shared resume policy | Local resume always usable |
| Play session | Desktop Maia game controller | Existing authoritative server snapshots |
| Board orientation, font, display settings, device config | Per device/product | Never sync by default |

The desktop remains local-first and works without a Kindle. The Kindle remains usable without the desktop for already-downloaded review/puzzle data. No cloud, account system or universal database is necessary.

## 5. Synchronization design

### 5.1 MVP: deterministic offline export first

1. Add a small desktop **Send to Kindle** workflow, starting with one My Studies record and a selected archive game. Read PGN through existing authorized services; include only explicitly selected data.
2. Assign explicit stable GameId headers (derived from an application-owned mapping, not ephemeral database row IDs or content hash). Export a single PGN or batch with sanitized metadata. Use Kindle's existing `tools/pgn_review_converter.py` to emit v1 review JSON; its explicit GameId override is preferable to fallback-generated IDs.
3. Output a stable collection file such as `games-desktop-queue.json`. Respect nonempty v1 collection, 8 MiB and parser limits; use stable shards once required. Do not copy the archive, database or copyrighted library content into Git.
4. Validate against Kindle fixtures/parser, check PGN annotation fidelity, and use same-directory atomic replacement. On first device test use a separate sync-managed filename; do not replace existing manually imported collections.
5. For packaged desktop, establish a reliable converter runtime. First use a developer-installed Python venv and pinned requirements via explicit export CLI; then either package a pinned standalone converter executable/sidecar for supported desktop OSes or implement a JS producer with golden parity. Do not silently assume a system Python installation. Benchmark before replacing the already-tested Python converter.

Desktop PGN remains canonical; Kindle JSON is a compiled artifact. Preserve Unicode, variations and comments where representable; document dropped/normalized metadata and annotation semantics. In particular test NAGs, arrows/squares, custom FEN, duplicate SAN siblings, branch-order changes, ChessBase tags, structured move references and en-passant FEN conventions. Unsupported annotations should not silently alter legal moves or graded solutions. Review and puzzle formats should stay distinct; shared analysis primitives are already conceptually common.

### 5.2 Manifest and LAN transport (proposal, not current API)

After manual export works, add a versioned manifest and bounded downloads. Example:

```json
{
  "version": 1,
  "libraryId": "desktop-generated-uuid",
  "generation": 7,
  "collections": [
    {
      "id": "review-queue-uuid",
      "kind": "review",
      "filename": "games-desktop-queue.json",
      "revision": 3,
      "bytes": 54231,
      "sha256": "64-hex-character-digest"
    }
  ]
}
```

Proposed routes (separate namespace to avoid breaking Play):
- GET /api/v1/sync/capabilities — supported schema versions, enabled features.
- GET /api/v1/sync/manifest — only permitted published collections, optionally ETag/If-None-Match.
- GET /api/v1/sync/collections/{id} — bounded JSON file for a specific published ID.
- POST /api/v1/sync/events — bounded progress batch with client-generated event IDs and acknowledgement; only in later milestone.

Keep manifest generation/revision distinct from collection schema version and from per-record identity. An immutable revision or conditional request prevents downloads racing manifest updates. Device stages bytes in its own managed directory, checks exact length, digest and existing parser, then atomically replaces the approved file. Maintain previous working copy until validation succeeds. Reject traversal, unexpected paths/filenames, oversized or unsupported versions. No full SQLite replication, no websockets, no background polling initially. Sync button at launch or explicit refresh is enough.

If a collection becomes empty, use a manifest retirement operation rather than emit invalid v1 JSON; remove only managed content after explicit policy, not progress or manual files. Prefer keeping old content or an explicit removal prompt for the first iteration. A failed download, low disk space, interrupted network or device sleep leaves the previous playable file intact.

### 5.3 Stable identity and content revision

| Entity | Proposed external ID | Revision strategy |
| --- | --- | --- |
| Desktop installation/library | Persisted UUID | Distinguishes independently imported archives |
| Archive game | Stored UUID mapping keyed by library + game_key | pgn_sha256 detects source changes; not identity |
| My Studies | Namespace + existing study UUID | Existing optimistic revision |
| Endgame/puzzle | Persisted exercise UUID; separate from source game ID | New exercise ID for meaning/root/solution change |
| Collection | Persisted UUID + stable filename | Increment on publish; preserve item order where meaningful |
| Review move | Stable node mapping where possible, path + FEN fallback | Validate against published revision |

Do not use just FEN or game moves as a universal game ID: transpositions, duplicates and distinct annotated editions matter. Do not use a whole PGN hash as identity because correcting a comment would reset resume/progress. Map archive replacements explicitly if game_key changes. Kindle v1 resume uses move path plus FEN; duplicate sibling moves and edited branches require careful handling. Prefer a validated exact path; if ambiguous, surface a safe fallback to the game root or a uniquely matching position rather than silently navigate to the wrong line. Stable filenames matter as much as item IDs to existing progress stores.

### 5.4 Progress back to desktop

Phase one may simply record an explicit review-completed action and latest validated checkpoint. For offline upload, use a small durable outbox in each product root; keep normal progress persistence independent. Events carry device ID, event ID, entity ID, content revision and type. Desktop commits an event and deduplication key transactionally, acknowledges accepted IDs, and device removes only acknowledged entries. Replaying a batch must not inflate totals or undo newer state.

Conflict rules:
- Solved status: set union for the same unchanged exercise. Reset is an explicit future feature with a new reset epoch; otherwise union resurrects intentionally cleared progress.
- Attempts: append-only event IDs; deduplicate. Existing progress.json records solved/current IDs, not historical attempt metrics; import it as a baseline, do not invent past timestamps or attempts.
- Resume: preserve per-device checkpoints; explicitly choose which checkpoint to continue on desktop. If a shared latest checkpoint is added, use server ordering/revisions and warn on stale concurrent updates, not wall-clock last-write-wins alone.
- Content: desktop authoritative, Kindle changes only progress in the initial scope. Later edits use optimistic revision and preserve both drafts on conflict; no automatic PGN tree merge initially.
- Device/app state: never merge raw settings files. Do not automatically erase local progress if content is unpublished.

Reuse existing Rust persistence and asynchronous HTTP worker patterns. Review/Puzzles should access the network through their own product adapters; do not run Play inside them, block the display thread, or couple their lifecycle.

### 5.5 Security and privacy

Current Play is trusted-LAN-only, opt-in and unauthenticated. Keep that existing compatibility behavior clearly scoped to Play, but gate new content/progress routes behind explicit opt-in and a per-device pairing credential. A manually configured high-entropy bearer token is a reasonable first personal-LAN prototype; store it in app-specific local configuration, never in Git, PGN or logs. HTTP exposes tokens and content to network observers, so the prototype is only suitable for a trusted isolated LAN. For untrusted networks require authenticated encrypted transport (TLS with practical Kindle certificate provisioning or a secured tunnel); no internet exposure or router forwarding. Pairing alone is not transport encryption.

Allow revocation, disable serving by default, scope devices to published queues, bound request/response size and concurrency, reject unsafe methods/paths, avoid leaking filesystem paths or credentials in health/errors, and rate-limit writes. Keep content export read-only relative to source archive. Test unauthorized access, stale revision, malformed data and interrupted writes. Don't weaken Electron preload/IPC authorization or bundle personal databases and engine weights.

## 6. What should actually be shared?

| Candidate | Recommendation |
| --- | --- |
| API specification + error vocabulary | Share now (language-neutral JSON/OpenAPI subset) |
| Collection schemas and semantic invariants | Share now; keep existing v1 parsers and semantic tests |
| Golden PGN/FEN/UCI/JSON fixtures | Share now, synthetic or redistributable data only |
| PGN converters | One host implementation initially; keep current Python tools |
| Cross-product E2E tests | Share now (real HTTP router + fixture engine + Kindle host client) |
| IDs/manifest/event specifications | Shared contracts, native implementations per language |
| Engine services and archive access | Desktop only |
| Chess legality | Desktop chessops / host converter python-chess, tested for parity; no Rust rewrite |
| UI / renderer / board drawing | Separate; common piece semantics or assets only if license and appearance permit |
| Storage implementation | Separate |
| Build/release tools | Thin orchestration only; preserve pinned native pipelines |

JSON Schema can validate shape but cannot establish legal chess moves, graph reachability, uniqueness of semantic identities or annotation correctness. Keep native semantic validation and parity vectors (castling, promotion, en passant, repetitions, branches and comments). Avoid generating an elaborate cross-language SDK for a small API; generate only where maintenance measurably improves.

## 7. Monorepo layout and migration

### 7.1 Destination

Use the existing desktop repository as the canonical destination (retains its URL, issues and release references). A neutral repository name could be considered later; no rename is necessary to realize the benefits.

```text
chess-games-db/
  README.md                   # ecosystem entry point
  docs/                       # architecture, decisions, this report
  desktop/                    # existing Electron project as a whole
    package.json
    package-lock.json
    electron/
    src/
    lib/
    db/
    scripts/
    tests/
    tools/extraction/
    docs/
  kindle/                     # existing Rust workspace as a whole
    Cargo.toml
    Cargo.lock
    rust-toolchain.toml
    crates/
    apps/
    app/
    scripts/
    tools/
    tests/
    support/
    vendor/FBInk/
    packaging/
    docs/
    archive/
    AGENTS.md
  shared/
    contracts/
      play/v1/
      review/v1/
      puzzles/v1/
      sync/v1/
    fixtures/
  integration/
    tests/
  .github/workflows/
  .gitmodules
```

Do not reorganize internal source trees simultaneously. An even lower-risk interim layout keeps desktop at root and imports Kindle under kindle/; postpone the desktop/ move until existing Windows packaging/update paths have been audited. The final layout above is a destination, not a requirement for the first migration PR. No root npm workspace, root Cargo workspace, Nx/Bazel/Turborepo or language consolidation is required. Add a few optional root commands that invoke each existing toolchain from its own working directory. Keep npm and Cargo lockfiles separate. Preserve scoped AGENTS guidance and root integration instructions.

### 7.2 Git migration alternatives

| Method | History | Difficulty / trade-off |
| --- | --- | --- |
| Copy current tree | No imported ancestry | Easiest, loses convenient history; not preferred |
| Non-squashed git subtree import | Connects original Kindle commits | Good fit; original commits have old root paths, so path-follow history may be less convenient |
| git-filter-repo in disposable Kindle clone, then merge | Rewrites commits with kindle/ prefix | Better per-path history; SHAs change, remap tags/references; more work |
| Git submodule | Independent histories | Not a true monorepo; coordinated changes still require two commits/repos |

Prefer non-squashed subtree or a rehearsed prefixed-history import, not a squash/copy. Preserve the original Kindle repository as a historical source and maintain its original commit links regardless. Do not run history rewriting on the original remote. Subtree operations alone do not relocate submodule configuration correctly: explicitly consolidate .gitmodules at the new root, set the path to kindle/vendor/FBInk, retain the exact gitlink commit and URL, test fresh recursive clone. A root .gitmodules path must match the gitlink in the tree. Audit nested gitlinks and any symlink/relative path assumptions.

### 7.3 Safe execution checklist

1. Freeze cross-repo changes briefly, note branch tips, record tags, releases and open issues/PRs; make backups of user data separately (Git does not back up app data). Create a migration branch or disposable rehearsal repo.
2. Rehearse the chosen import using local Git clones, check original ancestry or documented SHA mapping, compare exported source trees and gitlink pins. Do not force-push either default branch.
3. Add Kindle under kindle/ and fix root-level submodule configuration, workflow locations and scoped ignores. Keep the old repos authoritative until checks pass.
4. Either retain desktop at root initially or move it into desktop/ in a separate mechanical commit. Fix only path assumptions; avoid behavior changes. Preserve docs and update relative links, CI and release instructions, AGENTS scope, script invocation examples.
5. Inspect desktop package.json build files/asarUnpack, native SQLite rebuild, Vite paths, database migrations packaged resources, Windows bootstrap/update scripts, release manifests and hardcoded repository URLs. Preserve appId org.chessbooks.explorer, product name and userData. Check Windows/macOS/Linux as applicable; test an existing installed profile with disposable backups.
6. Inspect Kindle scripts/app.sh, build/stage/deploy tools, artifact verifier, build receipts/source digests, packaging manifests, relative assets, FBInk checkout and support/chessnut-move pins. Preserve target ABI, product markers and installed root names. Verify three products individually, not only cargo test. Review and Play must not bundle the Puzzles worker.
7. Move GitHub Actions definitions to root .github/workflows with distinct workflow names and working-directory settings; update desktop trigger from master only if canonical branch changes. Do not rely on nested .github directories. Path filters should include shared contracts/fixtures and integration files; use an always-reported required aggregate check so skipped workflows do not leave required checks pending. Run both pipelines on migration and shared-boundary changes.
8. Keep independent artifacts, caches keyed by product lockfiles, and release versions/tags (e.g. desktop/v*, kindle/review/v*). Existing desktop updater must continue reading its expected release naming until explicitly migrated. Keep Kindle's matrix and receipt validation.
9. Run baseline and migrated tests, build all artifacts, verify local installation and physical Scribe offline/online journeys with owner approval; record outcomes. Check clean clone with recursive submodules on a new directory. Test no-data and existing-data profiles without copying private data to CI.
10. Merge only after validation. Document new checkout/build commands. Keep old Kindle repo available with a migration README and historical issues/releases; optionally archive later after a stable release. Git import does not transfer issue/PR numbers, discussions, release assets, repo settings, secrets, rules or Actions environments. Transfer/link selected open issues manually. Do not delete original repo or overwrite existing tags.

Rollback: before adoption, return to the untouched repos and previous installers. After adoption, revert migration or use tagged pre-migration builds; preserve app IDs/storage roots and backups. No schema migration should be coupled to the Git move, so a source rollback does not require rolling back user data.

## 8. Roadmap and effort

Indicative focused engineering days for one developer familiar with both projects; ranges exclude waiting for physical device access and assume existing tests/builds work. AI-assisted implementation may accelerate code writing but does not eliminate device and packaging verification. The ranges are additive where deliverables are distinct.

| Phase | Deliverable | Effort | Acceptance gate |
| --- | --- | ---: | --- |
| 0 | Inventory, IDs/contract decision, baseline test runs | 1–2 days | Documented baseline and fixture |
| 1 | Manual desktop-to-Kindle review export | 2–5 days | Annotated archive and study PGNs appear correctly offline, no existing files/progress lost |
| 2 | LAN manifest/download, scoped pairing and packaged converter decision | 4–8 days | Device refresh succeeds, offline fallback and interrupted download tested |
| 3 | Monorepo rehearsal/import, CI/path/package adjustments | 3–7 days | Both builds, 3 Kindle artifacts, clean clone and upgrade smoke verified |
| 4 | Review checkpoint and completion upload | 3–6 days | Idempotent offline retry, changed-content validation, desktop navigation |
| 5 | Curated puzzle export and solved sync | 4–8 days | Stable exercise IDs, unchanged solved progress across regeneration |
| 6 | Maia-to-review shortcut, endgame/opening slices | 3–7 days | Reuse existing study/export path; no new core rewrite |

Total for phases 0–5: roughly **17–36 focused engineering days**. Including phase 6: **20–43 days**. These are rough scope estimates, not deadlines. Repository import alone may take hours in a disposable clone; preserving reproducible packaging, workflows, history and device compatibility is the bulk of the 3–7 day migration estimate. The manual review exporter is the smallest useful milestone (2–5 days after baseline decisions). If Python distribution or Windows updater paths prove unusually difficult, budget additional time; scope them explicitly before committing to the range.

Phase 3 can occur immediately after phase 1 if cross-repo development is already cumbersome, or after phase 2 if proving runtime value is more important. The recommendation is not to block useful integration on Git housekeeping. Stop after any successful phase if additional features do not justify effort.

### Suggested first implementation tasks

- INT-01: define stable external identity and sync-owned filename, export fixture archive/study PGN, document exact annotations preserved.
- INT-02: invoke pinned review converter with bounded inputs and error handling, validate resulting files against Kindle parser fixtures; offline manual transfer.
- INT-03: add desktop selection/queue UI and explicit export destination; support update without changing existing IDs; test retained resume.
- INT-04: design shared manifest/capabilities and optional paired LAN download; prototype on host before device.
- INT-05: make a migration decision from actual coordinated changes, not theoretical reuse percentages.

No need to create GitHub issues before the owner agrees to the plan.

## 9. Verification strategy

| Layer | Tests |
| --- | --- |
| Desktop unit/service | Stable mapping, explicit selection, source archive untouched, PGN decode, manifest revision, authorization, size bounds, optimistic revision |
| Converter parity | Existing Kindle Python converters and Rust parser, annotated Unicode, custom FEN, castling, promotion, en passant, ordered nested branches, duplicate siblings, invalid graphs, same IDs after comment-only edit |
| HTTP integration | Existing fake Maia, v1 legacy/new client compatibility, real desktop router with host Rust client, ETag/hash, interrupted downloads, invalid/oversized payload, stale revision, lost acknowledgement and replay |
| Device persistence | Previous file survives failure, resume after content reorder, solved progress intact, unrelated manual files untouched, explicit retirement, no state shared across product roots |
| Release | Desktop npm test/build/Electron smoke/packaged checks; Kindle scripts/check.sh, build/stage/artifact verification for puzzles, review, play; clean recursive clone; device manual regression |
| Security | Listener off by default, token missing/invalid, revoked client, traversal/oversize, no arbitrary filesystem/SQL, no secret logging |

Use existing fixture engine and temporary profiles rather than actual games or private library databases. In a monorepo, shared contract changes run both suites even when only one application code path is changed. Keep device tests as explicit release gates; host golden snapshots cannot prove e-ink refresh or sleep/wake behavior.

## 10. Principal risks and open decisions

| Risk | Mitigation |
| --- | --- |
| Wrong game identity, lost resume or solved status | Explicit persisted IDs, stable filenames, fixture regression and no automatic reset |
| PGN-to-JSON information loss | Reuse converters, golden tests, clear unsupported annotation policy |
| Existing Kindle ABI/packaging breaks | Import workspace intact, preserve pins/gitlink/receipts, physical checks |
| Desktop installer/updater or data path breaks | Separate mechanical changes, app identity unchanged, packaged upgrade test |
| Private data exposed over existing HTTP listener | Opt-in publishing and per-device credentials, bounded endpoints, trusted LAN only until encrypted |
| Desktop offline or sleeping | Offline snapshots/outbox and explicit retry, no mandatory network for review/puzzles |
| Duplicated protocol or version skew | Canonical shared spec + fixture tests, additive API, compatibility matrix |
| Monorepo becomes a coupled monolith | Product directories, independent CI and releases, no cross-app storage imports |
| Redistribution of archive/third-party content or incompatible licensing | Audit desktop GPL declaration, Kindle assets/vendor licenses and source-content rights; keep personal content out of Git and do not equate repo consolidation with license unification |

Owner decisions before implementation: which first queue (manual selection/favourites/My Studies); whether to show progress per device or one shared checkpoint; whether sync should be manual or on app launch; how to package the host converter; whether original Kindle repo identity is important; and when to require encrypted transport. Proposed defaults: manual named queue, per-device resume, explicit refresh, reuse Python converter initially, existing desktop repository as canonical destination, trusted LAN prototype with pairing. These are recommendations, not assumptions about requirements.

## 11. Final decision

**Integrate the product workflow first; consolidate Git second; keep runtimes separate indefinitely.**

A monorepo is a reasonable and relatively low-risk organizational evolution for these two projects because they already share a domain, a maintainer, a LAN contract, and an end-to-end use case. The technical stacks are compatible at the repository level precisely because they do not need to share a build system. The most significant benefits will be atomic API changes, one architecture roadmap and reproducible integration testing, not a large reduction of source lines.

The next step should be a small review export vertical slice. It builds directly on the existing desktop game/study readers and Kindle converter, delivers immediate study value, tests the hardest interoperability assumptions, and remains useful regardless of the eventual repository decision. Once it works, a history-preserving monorepo migration is justified if joint development continues; no feature, database or UI rewrite is required.

