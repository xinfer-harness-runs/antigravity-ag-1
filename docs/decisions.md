# Decisions

Decisions made while building, newest last. For each: the date, the decision, and the reason.

## 2026-12-12: Tech stack and test tooling
- **Decision:** Use Express + `ws` for the backend HTTP and WebSocket server, React 19 + Vite for the web frontend, Vitest (`@vitest/coverage-v8`) for unit and integration tests with Istanbul `json-summary` coverage, and Playwright using the system Chromium (`/usr/bin/google-chrome`) for E2E tests.
- **Reason:** Express + `ws` run cleanly on a single `http.Server` and port as required by section 5. Vitest natively supports TypeScript and outputs `coverage/coverage-summary.json` in Istanbul `json-summary` format. Using the pre-installed Chromium avoids downloading large browser binaries in CI/sandbox environments.
