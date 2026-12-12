# Goal: group 1

Build group 1 of `docs/roadmap.md`: the rules engine, the game server and the web table, as `docs/spec.md` describes
them in sections 1, 2.1, 2.2, 3 and 4.1 to 4.3 and 4.5 (group 1's names only).

When group 1 is done:

- the server plays whole matches by the rules in section 1, on many tables at once;
- every seat plays through the seat protocol, and built-in bots fill any seat;
- when a player's time runs out, the turn clock passes for a follower, gives or returns a tribute card, and waits for
  a leader, and the state message and every page say so;
- the test setup interface works when `TEST_MODE=1`;
- a person can start a table with three bots on the home page and play hands on the web table;
- the pages follow R21's seats, cards left, played cards, countdown and warning, R22's tribute and R25 to R29: the
  seats where they sit at a real table, each seat's cards left, every card of each seat's play in full, small side
  margins and space between cards on a phone, the warning when time runs out, every seat's place and each tribute card
  and returned card through the tribute, the row of buttons, the jokers' faces, a table page that doesn't move during
  a hand, English and Chinese, and the About page, in a desktop window and in a phone's browser;
- the pages look as R75 says: its colours and type, the nav bar on every page with `BUILD_LABEL` after "Guandan" when
  it is set, the home page's felt panel with its cards, and the About page's column.

## Non-goals

- Group 2: accounts, sign-in, private tables, matches stored in a database, ratings and AI players.
- Group 3: several servers, Docker images and deployment.
- Google sign-in.
- Visitor play beyond group 1's home page, chat, friends and watching other tables.
- Coins, gifts and a card tracker.
- Phone apps, and start modes other than the full game. The web pages still work in a phone's browser (R27, R28).

## Test bars

These must all hold before group 1 is done:

- `pnpm test:all` passes.
- Line coverage in `coverage/coverage-summary.json` is at least 80%.
- Unit tests in `tests/unit` cover every combination type, the level card and wild hearts, bombs, tribute and return
  tribute, and level changes.
- Integration tests in `tests/integration` drive the server through the seat protocol, with several tables at once and
  the turn clock.
- Browser tests in `tests/e2e` play a whole hand on the web table against three built-in bots.
