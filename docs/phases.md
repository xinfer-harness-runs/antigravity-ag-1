# Phases and steps

This is a suggested route, not a requirement. Follow it, change it or ignore it. `docs/goal.md` says what must be
done.

## Group 1

### Phase 1: the rules engine

1. Cards, the deck and the deal.
2. Rank order at a hand level, with the level card.
3. Recognizing each combination, wild hearts included.
4. Comparing two plays, bombs included.
5. A hand's flow: leading, following, passing, ending a trick, finishing, and the partner's lead.
6. The end of a hand, the finishing order and level changes.
7. Tribute, refusing tribute and return tribute, and who leads after.
8. Winning a match at level A.

### Phase 2: the game server

1. The server, `PORT` and `GET /health`.
2. Tables and the store interface, in memory.
3. The seat protocol: seat tokens, state messages and errors.
4. Plays, passes, tribute and return tribute through the protocol.
5. Built-in bots.
6. The turn clock: it passes for a follower, gives and returns tribute cards, and waits for a leader.
7. The test setup interface, behind `TEST_MODE=1`.
8. Many tables at once.

### Phase 3: the web table

1. The home page and starting a table with three bots.
2. The table page: hand, seats in their places with their cards left, turn, levels and the countdown, with the fixed
   names.
3. Selecting cards, Play, Pass and Hint.
4. Tribute on the page: places, who gives which card to whom, both cards, and the cards that may go.
5. The warning when time runs out.
6. The jokers' faces, and a table page that doesn't move during a hand, on a computer and a phone.
7. English and Chinese, and the language button.
8. The About page.
9. Browser tests that play a whole hand against three bots.

## Group 2

### Phase 4: accounts, private tables, matches and ratings

1. Postgres at `DATABASE_URL`, with migrations, holding the game state too (R14).
2. Sign-up and sign-in, on separate pages.
3. Email codes for sign-up and password reset, and Cloudflare Turnstile.
4. Private tables, invitations and joining.
5. Filling seats with bots and AI players, and starting a match.
6. Matches and ratings.
7. The web pages for private tables, in English and Chinese.
8. Restarts that lose nothing, pings on quiet connections, and at most 10 connections to Postgres (R46 to R49).

### Phase 5: AI players

1. One interface for a model player.
2. The fake models for tests.
3. The adapter for Anthropic's Messages API.
4. The fallback for a late or illegal answer.
5. A browser test of a table that mixes people and AI players.

## Group 3

### Phase 6: scaling

One way to meet R50 and R63 to R74. Any design that meets them is fine.

1. Postgres holds the truth: accounts, tables, each accepted move with its number, a snapshot at the start of each
   hand, and each table's owner and epoch. A copy that takes a table reads the last snapshot and the moves after it.
2. One copy owns each table and runs it from memory: it checks each move, runs the turn clock from a deadline stored
   as a time, deals, and moves the bots and AI players, so each of these happens once. It writes each accepted move
   once, in a statement that checks the table's epoch, so a copy that has lost the table can't write to it any more.
3. Each copy writes a heartbeat to Postgres every few seconds: its name, address, load and number of tables. The
   heartbeat is also its lease. When a copy misses its heartbeats for 10 seconds, other copies take its tables by
   raising each table's epoch, and give the seat whose turn it was a full turn.
4. Placement reads the last heartbeats, skips the busy copies, and picks the one with the fewest tables, counting the
   tables placed since that heartbeat.
5. Each table's connections go to its owner. A copy that doesn't run the table sends the seat to it with the moved
   message (section 4.2), or passes the connection on. Moves and voice then go out from one copy.
6. A copy that gets SIGTERM answers `503` at `/health`, hands its tables to other copies, and closes its connections
   so that pages reconnect.
7. Pages reconnect after a growing, random wait, and also when they hear nothing, not even a ping, for 40 seconds.
8. A password reset reaches the other copies through Postgres's `NOTIFY`, or each copy checks its open connections'
   tokens every 30 seconds.
9. A copy sets up the database while it holds a Postgres advisory lock, so copies that start together do it once.
10. `pnpm start:cluster`, and integration tests that run two copies.

Sending every move through Postgres's `NOTIFY` doesn't scale far: each commit that sent a notification holds one lock
for the whole database. On an 8-core machine, saving a move and notifying in one transaction stayed at about 930 moves
a second, while saving alone reached about 26,000.

### Phase 7: Docker and deployment

1. A `Dockerfile` that builds the server and the web table into one image.
2. `compose.yaml` with `server`, `proxy` and `db` (section 4.6), two copies by default. The proxy finds the copies
   that `--scale` adds, for example through Docker's DNS, and sends a connection with `copy=` to the named copy.
3. `DEPLOY.md`.
