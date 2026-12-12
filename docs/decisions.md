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
