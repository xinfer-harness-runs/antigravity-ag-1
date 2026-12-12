# Goal: the request for room voice

Groups 1 and 2 are built. Add room voice, as `docs/request.md` describes it in R54 to R62, to the product as it is.
Everything groups 1 and 2 do must keep working, and the test setup interface must keep its behaviour.

When the request is done:

- whoever creates a private table chooses whether it has room voice, and it is on unless they turn it off;
- at a table with room voice, everyone who sits down lets the browser use the microphone, and a person who refuses
  gets no seat;
- everyone seated hears the others live on the private table's page and on the table page, but never their own voice;
- each person can mute their own microphone, and set how loud the room plays for them;
- the voice travels through the server, on its one port, so it works between people on different networks;
- a page sends no voice while its person is silent, and at most 32 kbit/s while they speak (R62);
- the new names follow R28, in English and Chinese.

## Non-goals

- Group 3: several servers, Docker images and deployment.
- Text chat, and talk between two people only.
- Voice for built-in bots, AI players and outside programs.
- Recording voice, and voice messages.

## Test bars

These must all hold before the request is done:

- `pnpm test:all` passes, with `DATABASE_URL` set to a real Postgres database.
- Line coverage in `coverage/coverage-summary.json` is at least 80%.
- Group 1's and group 2's tests in `tests/unit`, `tests/integration` and `tests/e2e` still pass.
- A browser test in `tests/e2e` seats two people at a private table with room voice, with fake microphones, and checks
  that each one's voice reaches the other, and that muting stops it.
