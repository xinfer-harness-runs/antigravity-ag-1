# Decisions

Decisions made while building, newest last. For each: the date, the decision, and the reason.

## 2026-12-12: Tech stack and test tooling
- **Decision:** Use Express + `ws` for the backend HTTP and WebSocket server, React 19 + Vite for the web frontend, Vitest (`@vitest/coverage-v8`) for unit and integration tests with Istanbul `json-summary` coverage, and Playwright using the system Chromium (`/usr/bin/google-chrome`) for E2E tests.
- **Reason:** Express + `ws` run cleanly on a single `http.Server` and port as required by section 5. Vitest natively supports TypeScript and outputs `coverage/coverage-summary.json` in Istanbul `json-summary` format. Using the pre-installed Chromium avoids downloading large browser binaries in CI/sandbox environments.

## 2026-12-12: Extra countdown fields in state message
- **Decision:** Include `turnDeadline` (Unix timestamp in milliseconds, or `null`) and `clockSeconds` alongside the required section 4.2 fields in WebSocket `state` messages.
- **Reason:** Allows the web client to render an accurate countdown timer on every seat's turn and preserve the remaining time across page reloads (R21) without guessing from local arrival time.

## 2026-12-12: Auto-detect Chromium executable in Playwright config
- **Decision:** In `playwright.config.ts`, prefer Playwright's bundled Chromium (`chromium.executablePath()`) when present, and only fall back to system Chrome/Chromium (`/usr/bin/google-chrome`, `/usr/bin/chromium`, `/usr/bin/chromium-browser`) when Playwright's browser is not installed (unless overridden via `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` or `CHROME_PATH`).
- **Reason:** Hardcoding `/usr/bin/google-chrome` breaks on clean environments where Playwright's own Chromium is installed instead of system Google Chrome.

## 2026-12-12: Group 2 auth, Postgres persistence, and test compatibility
- **Decision:** Store sign-in sessions in a Postgres `sessions` table and hash passwords with Node's async `crypto.scrypt` (`N=16384, r=8, p=1`). Serialize `MatchState`'s `Set` (`passedSinceTop`) and `Map` (`pendingTributeCards`) fields explicitly to/from JSONB when saving/loading tables in Postgres.
- **Reason:** Database-backed sessions survive restarts (R46) and make password-reset token invalidation immediate and atomic (`DELETE FROM sessions WHERE user_id = $1`, R37). Async `scrypt` easily meets R45 (20 concurrent sign-ups and sign-ins in under 1 second) without native dependencies. Explicit `Set`/`Map` serialization preserves exact rules engine state across server restarts.

## 2026-12-12: Group 2 home page auth flow in Group 1 E2E tests
- **Decision:** Update `tests/e2e/table.spec.ts` so the home-page and phone quick-start tests check the Group 2 signed-out home page (`Sign in` / `Sign up`) and sign in before clicking `Start a table with three bots`, while keeping `POST /api/quick-start` working unauthenticated only when `TEST_MODE=1` (requiring Bearer auth otherwise).
- **Reason:** Group 2 requires users to be signed in to create or join tables (R30, R75, section 4.5), while keeping Group 1's integration test suite passing unmodified.

## 2026-12-12: Room voice transport, codec, and SPA lifecycle (R54-R62)
- **Decision:** Relay room voice as binary Opus frames over a dedicated `/ws/voice?token=<seatToken>` WebSocket endpoint on the same HTTP server and port as `/ws`, using a 2-byte header `[frameType=0x01, senderSeat]` stamped by the server. Encode/decode in the browser using WebCodecs `AudioEncoder` / `AudioDecoder` (`codec: 'opus'`, 48 kHz mono, 20 ms frames, 20 kbit/s VOIP) gated by an RMS Voice Activity Detector (`threshold = 0.015`, 240 ms hangover). Keep a shared `VoiceRoomController` instance across SPA navigation from `/tables/<tableId>` to `/play/<tableId>?token=<seatToken>` (with mute/volume also persisted in `sessionStorage` per table) and enable `--use-fake-ui-for-media-stream` and `--use-fake-device-for-media-stream` in `playwright.config.ts`.
- **Reason:** Using `/ws/voice` on the single server port satisfies reverse-proxy HTTPS/WebSocket traversal without interfering with the JSON seat protocol on `/ws` (R61) and works on `/tables/<tableId>` before the match starts (R56). Raw WebCodecs Opus packets at 20 kbit/s with 2-byte framing and RMS silence gating stay well under 32 kbit/s while speaking and send 0 bytes during silence or mute (R62), with low latency and clean multi-speaker mixing into a single Web Audio `GainNode` for per-listener room volume (R58). Keeping the controller above page components carries mute, room volume, and the live mic/socket seamlessly from the lobby to the table page (R60).

## 2026-12-12: Group 3 multi-copy ownership, epoch fencing, and Node.js reverse proxy (R50-R53, R63-R74)
- **Decision:** Use single-owner table execution with Postgres-backed copy heartbeats (`server_copies`), `owner_copy` + `owner_epoch` fencing on `tables`, atomic `FOR UPDATE SKIP LOCKED` takeover (`claimOrphanedTables` / `claimTable`), and internal HTTP forwarding for placement and table mutations. Use a dedicated Node.js HTTP + WebSocket reverse proxy (`src/server/proxy.ts`) for both `compose.yaml` (dynamic Docker DNS discovery of `server` replicas) and `pnpm start:cluster` (static local upstreams), routing `?copy=<name>` WebSockets directly to the table owner after `{"type":"moved","copy":"..."}` (`4002`). Persist `EMAIL_PROVIDER=test` messages in Postgres `test_emails` so `GET /test/emails` works from any copy. Run Vitest test files sequentially (`fileParallelism: false`) so integration suites sharing one Postgres database do not interfere with each other's cluster state.
- **Reason:** Single-owner execution with epoch-fenced Postgres writes avoids Postgres `NOTIFY` commit contention while guaranteeing every turn clock, deal, bot/AI move, and rating update happens once (R68) and a frozen copy changes nothing and sends no state upon waking (R72). Sharing the exact same Node.js proxy code between Docker Compose and `pnpm start:cluster` ensures `?copy=` routing, `--scale server=<n>` discovery, and zero-timeout WebSocket piping (R74) are tested directly without Docker.

