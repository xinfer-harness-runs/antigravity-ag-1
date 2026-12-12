# Goal: group 2

Group 1 is built. Build group 2 of `docs/roadmap.md` on top of it: accounts, private tables, matches and ratings in
Postgres, the game state in Postgres too, and AI players, as `docs/spec.md` describes them in sections 2.1 to 2.4, 3
and 4.1 to 4.5. Everything group 1 does must keep working, and the test setup interface must keep its group 1
behaviour.

When group 2 is done:

- people sign up and sign in with an email and a password, and must be signed in to create or join a table;
- signing up, signing in and resetting a password are separate pages; with an email provider set, sign-up and a
  password reset need a code sent by email; with Turnstile set, the three pages check that the visitor is a person
  (R36 to R38);
- with an email provider set, each invitation sends an email, at most 16 an hour for one account, and with Turnstile
  set too, each one first checks that the sender is a person (R39);
- the new pages follow R28, in English and Chinese, and look as R75 and R76 say: the signed-in and signed-out home
  page, the list "Invitations", and one sheet on each sign-in page and on the private table's page;
- a signed-in person creates a private table, invites players by email, and fills seats with bots or AI players;
- matches and ratings are stored in Postgres at `DATABASE_URL`, and rated matches change ratings as R35 says;
- 20 people can sign up at the same moment, and then sign in at the same moment, each within 10 seconds (R45);
- the game state is kept in Postgres: stopping or killing the server and starting it again loses no table, sign-in or
  count, a stopping server answers `503` at `/health`, and pages at a table reconnect by themselves (R14, R46, R47);
- after a password reset, the sign-in tokens issued before it stop working (R37);
- the server pings seat connections, closes dead ones, doesn't let one that stops reading hold up its table, and holds
  at most 10 connections to Postgres (R48, R49);
- AI players play through one model interface, with `fake` and `fake-illegal` for tests and an adapter for Anthropic's
  Messages API;
- an outside program can sit at a table with an account's seat token.

## Non-goals

- Group 3: several servers, Docker images and deployment.
- Google sign-in.
- Visitor play, chat, friends and watching other tables.
- Coins, gifts and a card tracker.
- Phone apps, and start modes other than the full game. The web pages still work in a phone's browser.

## Test bars

These must all hold before group 2 is done:

- `pnpm test:all` passes, with `DATABASE_URL` set to a real Postgres database.
- Line coverage in `coverage/coverage-summary.json` is at least 80%.
- Group 1's tests in `tests/unit`, `tests/integration` and `tests/e2e` still pass.
- Integration tests in `tests/integration` cover sign-up, sign-in, invitations, private tables and ratings against the
  real Postgres, a restart of the server in the middle of a hand, and AI players with the fake models.
- A browser test in `tests/e2e` plays at a table that mixes people and AI players.
