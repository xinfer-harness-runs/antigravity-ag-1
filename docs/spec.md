# Spec: the Guandan platform

Status: approved for groups 1 and 2.

The Guandan platform lets people and AI players play Guandan (掼蛋) online, four to a table, in two teams. This spec
covers the whole product. `docs/goal.md` says which part is the current goal.

## 1. The rules

The platform plays the full game: levels from 2 up through A, with tribute and return tribute. Every rule below is
fixed. Where common house rules differ, this spec picks one; the column "Source" says which points come from the
national competition rules and which are this product's choice.

### 1.1 Cards, seats and teams

- **R1.1** Two standard decks of 54 cards: 108 cards in all. Each player gets 27.
- **R1.2** Four seats, numbered 0 to 3. Play goes 0, 1, 2, 3, 0 and so on. Seats 0 and 2 are team 0. Seats 1 and 3 are
  team 1. Partners sit opposite each other.
- **R1.3** Each team has a level: 2, 3, 4, 5, 6, 7, 8, 9, 10, J, Q, K or A. Both teams start at 2.
- **R1.4** Each hand is played at one level, the **hand level**. The first hand is played at level 2. Every later hand is
  played at the level of the team whose player finished first in the hand before, after its level change.
- **R1.5** The cards of the hand level's rank are the **level cards**. The two hearts of that rank are **wild hearts**.

### 1.2 Rank order

- **R2.1** For singles, pairs, triples, full houses and bombs, the order from low to high is: 2, 3, 4, 5, 6, 7, 8, 9,
  10, J, Q, K, A, then the level card, then the small joker, then the big joker. The level card leaves its usual place
  and sits above the ace.
  - At hand level 2: 3 is the lowest single, A beats K, a 2 beats an A, and a small joker beats a 2.
  - At hand level 8: 7 beats 6, 9 beats 7, A beats K, and an 8 beats an A.
- **R2.2** Suits never matter for order, except in a straight flush, whose cards share a suit.
- **R2.3** In straights, three consecutive pairs, two consecutive triples and straight flushes, every card, the level
  card included, keeps its usual place: 2, 3, ..., K, A. The ace may also sit below the 2, as in A-2-3-4-5. Nothing
  wraps: J-Q-K-A-2 is not a straight.

### 1.3 Combinations

A play is one of these combinations. Jokers can only be played as singles, as pairs of the same joker, or in the four
jokers bomb.

| # | Combination | Cards | How two plays of it compare |
|---|---|---|---|
| 1 | Single | 1 | by rank |
| 2 | Pair | 2 of one rank | by rank |
| 3 | Triple | 3 of one rank | by rank |
| 4 | Full house | a triple and a pair | by the triple's rank |
| 5 | Straight | 5 consecutive ranks, not all one suit | by the highest card; A-2-3-4-5 is the lowest, 10-J-Q-K-A the highest |
| 6 | Three consecutive pairs | 3 pairs of consecutive ranks, such as 3-3-4-4-5-5 | by the highest pair; A-A-2-2-3-3 is the lowest, Q-Q-K-K-A-A the highest |
| 7 | Two consecutive triples | 2 triples of consecutive ranks, such as 3-3-3-4-4-4 | by the higher triple; A-A-A-2-2-2 is the lowest, K-K-K-A-A-A the highest |
| 8 | Bomb | 4 to 10 cards of one rank | see R3.3 |
| 9 | Straight flush | 5 consecutive ranks, all one suit | by the highest card, as for straights |
| 10 | Four jokers | both small jokers and both big jokers | beats everything |

- **R3.1** A pair of jokers must be two small jokers or two big jokers. A small and a big joker are not a pair.
- **R3.2** A play that follows must be the same combination, with the same number of cards, and rank higher. A bomb, a
  straight flush or the four jokers can beat any play that isn't one of them.
- **R3.3** Bombs, straight flushes and the four jokers rank in this order, low to high: a bomb of 4 cards, a bomb of 5,
  a straight flush, a bomb of 6, of 7, of 8, of 9, of 10, then the four jokers. Two bombs of the same size compare by
  rank (R2.1). Two straight flushes compare by their highest card.
  - At hand level 2: 9-9-9-9-9 beats K-K-K-K; the straight flush 3H-4H-5H-6H-7H beats 9-9-9-9-9; 4-4-4-4-4-4 beats
    that straight flush; 2-2-2-2 beats A-A-A-A.

### 1.4 Wild hearts

- **R4.1** A wild heart can stand for any card except a joker, in any combination. It can also be played as itself, a
  level card.
  - At hand level 5, with 5H as a wild heart: 5H with 9S is a pair of 9s.
  - 5H with 6C-7D-8S-9H can be read as the straight 5-6-7-8-9 or, with 5H standing for a 10, as 6-7-8-9-10. When cards
    can be read in more than one way, the play counts as the highest reading. When following, only readings of the
    combination being followed count, unless a bomb reading beats it.
  - 5H with SJ is not a pair.
  - 5H with 9S-9H-9C is a bomb of four 9s.
- **R4.2** The two wild hearts can be used in the same play.

### 1.5 Playing a hand

- **R5.1** The **leader** plays any combination. Then each player in turn either plays a higher combination (R3.2) or
  passes. The leader can't pass.
- **R5.2** A player who has no cards left is skipped.
- **R5.3** The **trick** ends when, after a play, every other player who still holds cards has passed once. The player
  who made that play leads the next trick.
- **R5.4** When the player who made the last play has no cards left, the lead goes to that player's partner. If the
  partner has no cards left either, the hand is already over (R6.1).
- **R5.5** A player who plays their last cards **finishes**. The finishing order is 1st, 2nd, 3rd and 4th.
- **R5.6** The first hand's leader is chosen at random.

### 1.6 The end of a hand and level changes

- **R6.1** A hand ends as soon as both players of one team have finished. The remaining players then count as finished
  in turn order from the seat after the last player who finished.
- **R6.2** The team of the player who finished 1st moves its level up:
  - by 3 if the partner finished 2nd;
  - by 2 if the partner finished 3rd;
  - by 1 if the partner finished 4th.
  The other team's level doesn't change.
- **R6.3** A level never goes above A. A team at Q that moves up by 3 goes to A.

### 1.7 Tribute and return tribute

Tribute happens at the start of every hand but the first, after the deal and before the first play.

- **R7.1** **Single tribute:** when the previous hand's 1st and 2nd finishers were not partners, the player who finished
  4th gives one card to the player who finished 1st.
- **R7.2** **Double tribute:** when the previous hand's 1st and 2nd finishers were partners, both players of the other
  team give one card each. The higher of the two cards goes to the 1st finisher and the lower to the 2nd finisher. When
  the two cards are equal, the 1st finisher gets the card of the giver who sits next after them in turn order.
- **R7.3** The tribute card is the giver's highest card by the order in R2.1 at the new hand's level, not counting the
  wild hearts. When several cards share that rank, the giver picks one.
- **R7.4** **Refusing tribute:** when the givers hold both big jokers between them, no tribute is given. In single
  tribute, the one giver must hold both. In double tribute, the two givers together must hold both.
- **R7.5** **Return tribute:** each player who got a tribute card gives one card back to the player who gave it. The
  returned card must be a 2, 3, 4, 5, 6, 7, 8, 9 or 10 of any suit, whatever the hand level. A player with no such card
  returns their lowest card by R2.1.
- **R7.6** **Who leads after tribute:** in single tribute, the giver leads. In double tribute, the player who gave the
  higher card leads; when the two cards were equal, the giver who sits next after the 1st finisher leads. When tribute
  was refused, the previous hand's 1st finisher leads.

### 1.8 Winning a match

- **R8.1** A team wins the match when the hand is played at level A, the team's level is A, and its player finishes
  1st with the partner finishing 2nd or 3rd.
- **R8.2** When a team at level A finishes 1st with its partner 4th, it stays at A and the match goes on. A team at A
  stays at A until it wins or the other team wins; there is no limit on tries.
- **R8.3** A team that reaches A by moving up has not won yet. It must then win a hand played at A.

### 1.9 Sources for the rules

The national rules are 《竞技掼蛋竞赛规则（试行）》 (2022), approved by the board and card games center of China's
General Administration of Sport. Their full text isn't published on the pages that cite them, so most points above are
the product's choice, following the rules most players use.

| Points | Source |
|---|---|
| A team wins by passing A (R8.1) | Read: the General Administration of Sport's report of 2023-12-18 on a tournament under the trial rules: "先过A或升级数高者胜" |
| R1 to R7, R8.2, R8.3 | This product's choice, following the common rules; the trial rules' text couldn't be read |
| Bombs up to 10 cards, joker pairs (R3.1), how wild hearts read (R4.1), ties in double tribute (R7.2, R7.6), return tribute with no card of 10 or lower (R7.5), no limit at A (R8.2), a random first leader (R5.6) | This product's choice where house rules differ |

## 2. What the product does

Each requirement names the group it belongs to. `docs/roadmap.md` lists the groups.

### 2.1 Tables and the game server (group 1)

- **R10** A table has four seats and plays one match. Many tables play at once on one server, each with its own state.
- **R11** Every seat plays through the seat protocol (section 4.2): the web table, built-in bots, AI players and
  outside programs alike.
- **R12** A **built-in bot** runs in the server, follows the rules and plays a simple strategy. It never stops a hand: it
  always leads a legal play, and gives and returns tribute cards by the rules.
- **R13** **The turn clock:** each player gets 30 seconds per turn, a table setting. When the time runs out:
  - following: the server passes for the player;
  - leading: the server doesn't play for the player. The table waits for the leader, without end;
  - giving tribute: the server gives the card R7.3 picks;
  - returning tribute: the server returns the lowest card the player may return by R7.5.

  Each time a seat's time runs out, the state message says so in `timeout` (section 4.2), and every page shows it
  (R21). Built-in bots and AI players never make the table wait (R12, R42).
- **R14** All game state sits behind one store interface. In group 1 it is kept in memory. From group 2 it is kept in
  Postgres with the accounts, so a restart loses no table (R46). In groups 1 and 2, one server uses a database at a
  time. Group 3 runs several servers on one database.
- **R15** After a hand ends, the server deals the next one 5 seconds later, until the match is over. Test tables
  (section 4.3) deal only when asked.

### 2.2 The web table (group 1)

- **R20** The home page has a text box "Display name" and a button "Start a table with three bots". It starts a table
  with the person in seat 0 and built-in bots in seats 1 to 3, and opens the table page.
- **R21** The table page shows the player's hand, each seat's last play in the current trick, whose turn it is and
  both teams' levels. The player selects cards and presses "Play", or presses "Pass". "Hint" selects a legal play.
  - **Where the seats sit:** the four seats' regions sit as at a real table seen from the player's chair: "you" at the
    bottom, "partner" at the top, "next opponent" on the right and "previous opponent" on the left. So play goes round
    the table counterclockwise, as on guandan.org. Measured by the middles of the four regions:
    - the partner's middle is above both opponents' middles, and the player's middle is below them;
    - the next opponent's middle is right of the page's middle, and the previous opponent's is left of it;
    - from left to right, the partner's and the player's middles lie between the two opponents' middles.

    This holds in a desktop window of 1280 × 720 pixels and in a phone window of 390 × 844 pixels.
  - **Cards left:** each seat's region shows how many cards the seat holds, as "<n> cards", such as "27 cards", or
    "1 card". It changes with every play and with the tribute.
  - **Played cards:** a seat's region shows every card of the seat's last play, each with its rank and suit as text,
    such as "3" and "♥". The rank is written as in card codes: "2" to "10", "J", "Q", "K" or "A". A joker shows its
    star. The cards may overlap, like a hand of cards held in a fan, but no card covers another card's rank or suit,
    and the region cuts none of them off. This holds for plays of up to 10 cards, in a desktop window of 1280 × 720
    pixels and in a phone window of 390 × 844 pixels.
  - **The countdown:** while the server waits on a seat, in the play and tribute phases, the page shows the whole
    seconds left on the turn clock (R13) as a number, such as "28", and counts down once a second. It shows it on
    every seat's turn, not only the player's. After a reload it shows the same time left, within 2 seconds, and
    doesn't start again from the full time. When a leader's time has run out, it shows 0 until the leader plays.
  - **When time runs out:** every page at the table shows a warning that starts with "Time is up" and says what
    happened, such as "Time is up: next opponent passed." or "Time is up: the table is waiting for you to lead." It sits
    in an element with the ARIA role `alert`, and stays at least 3 seconds. The page of the seat whose time ran out also
    plays a warning sound. While the table waits for a leader whose time is up, the warning stays on every page until
    the leader plays, and the leader's page plays the sound again each time another full turn's time passes.
- **R22** **Tribute on the page.** The same button "Play" plays cards, gives a tribute card and returns one: in the
  tribute phases, the player selects one card and presses "Play" to give or return it. Every player at the table sees
  the whole exchange:
  - **Places:** from the time a seat finishes until the first play of the next hand, the seat's region shows its place
    in that hand: "1st", "2nd", "3rd" or "4th". So through the tribute, everyone sees who finished where.
  - **The status "tribute":** in every hand but the first, a status named "tribute" says who gives to whom and what.
    It shows from the deal until at least 30 seconds after the exchange is complete, even when play has started by
    then. The exchange is complete when the last card is returned, or at the deal when tribute is refused. It names each tribute card once it is given and each returned card once
    it is returned, with the card names of section 4.5, such as "Previous opponent gave you the big joker. You
    returned the 9 of clubs." While the player has to give or return a card, it also says which cards may go, such as
    "Give your highest card" or "Return a card from 2 to 10". When tribute is refused, it reads "Tribute refused" and
    says that the givers hold both big jokers.
  - **Both cards on the table:** from the time a tribute card is given until the first play, the giver's region shows
    it. From the time a card is returned until the first play, the receiver's region shows the returned card. All four
    players see both.
  - **The cards that may go:** while the player has to give or return a card, the buttons of the cards R7.3 or R7.5
    doesn't allow are disabled (`disabled`, or `aria-disabled="true"`).
  - **The card received:** until the first play, the tribute card or returned card the player got is marked in the
    hand.
- **R23** The page updates by itself after every change, with no reload.
- **R24** Section 4.5 fixes the accessible names of the page's parts.
- **R25** The buttons "Play", "Pass" and "Hint" sit in one row, in that order from left to right, right after the
  table: below the regions of the four seats and above the region "your hand". The row is centered on the page: in a
  window 1280 pixels wide, the middle of the row is within 10 pixels of the middle of the page.
  - **Side margins on a phone:** the table page uses the phone's width. Its margins at the left and right are as small
    as the gap at the top of the page, a few pixels. In a phone window of 390 × 844 pixels, the four seats' regions
    together reach within 12 pixels of the window's left and right edges, and so does the region "your hand".
  - **Space between cards:** in the same phone window, neighbouring cards in one row of the region "your hand" are at
    least 8 pixels apart, from the right edge of one card's button to the left edge of the next.
- **R26** A joker's face shows the text "JOKER" and the star "★", as text, not as a picture. On the small joker both
  are black. On the big joker both are in a strong colour, such as red. No card face shows the words "small" or "big".
  The jokers' accessible names stay "small joker" and "big joker", and the faces show "JOKER" in both languages.
- **R27** Nothing on the table page moves while a hand is played. From the deal until the hand ends, the regions of
  the four seats, the region "your hand" and the buttons "Play", "Pass" and "Hint" keep their place on the page and
  their size, within 2 pixels. The region "your hand" keeps the room 27 cards need, and each seat's region keeps the
  room of the largest play, 10 cards. This holds in a desktop window of 1280 × 720 pixels and in a phone window of
  390 × 844 pixels.
- **R28** Every page can be read in English or in Chinese. It opens in English until the person chooses Chinese.
  - Every page has a language button in its top-right corner. It reads "中文" while the page is in English, and
    "English" while it is in Chinese. Pressing it switches the whole page at once, at any time, also in the middle of
    a hand. Nothing else changes: the hand, the selected cards and the table stay as they were.
  - With the page at the top, the button lies within 100 pixels of the window's top edge, and its right edge within 48
    pixels of the window's right edge, also on a page whose content is narrower than the window. This holds in a
    desktop window 1280 pixels wide and in a phone window 390 pixels wide.
  - The choice holds on every page of the product and after a reload, in that browser.
  - The `lang` attribute of the page's `<html>` element is `en` in English and `zh-CN` in Chinese.
  - In Chinese, the parts in section 4.5 carry the Chinese names in its table.
- **R29** The page `/about` introduces Guandan to a new player, in English and in Chinese. The home page has a link
  "About" to it. Under a page heading "About Guandan", it has three sections, with the headings "What is Guandan",
  "How to play" and "The rules". The rules section explains every rule in section 1, in plain words, with examples.
  It names at least these: level cards, wild hearts, bombs, the straight flush, the four jokers, tribute and return
  tribute. In Chinese they are 级牌, 逢人配, 炸弹, 同花顺, 四大天王, 进贡 and 还贡.
- **R75** **The look of the pages.** Every page has the nav bar described here, and every page but the table page is
  laid out as described here. On the table page, what sits below the nav bar is the builder's choice, within R21 to
  R27.
  - **Colours and type:** the page background is a warm off-white, `#f5f3e9`, and text is a dark green, `#26382f`.
    The felt green `#174b40` fills the home page's panel and the brand's square. Gold, `#edc781`, marks each page's
    main button, with dark text. Sheets are paper white, `#fffdf5`, and lines and borders are `#d9d7c7`. Headings and
    the brand name use the serif face Georgia. Everything else uses a sans-serif face, such as Avenir Next or Segoe UI.
  - **The nav bar:** every page starts with a bar the window's full width, 64 pixels high in a desktop window and 50 in
    a phone window, with a 1-pixel line under it. At its left is the brand, a link to the home page: a small
    dark-green square with a gold "♣" in it, then "Guandan" in the serif face, 掼蛋 in Chinese. When `BUILD_LABEL`
    is set (section 4.1), its text follows right after "Guandan", on the same line: small, in lowercase, in the
    sans-serif face and in gray, `#6b6e68`. It reads the same in both languages. At its right are the link "About",
    underlined, and then R28's language button, which has a thin border and rounded corners. Nothing else is in the
    bar.
  - **The home page:** below the nav bar sits one felt-green panel with rounded corners. It fills the page's width,
    less a margin of 14 to 56 pixels, and is at least 530 pixels high in a desktop window. A thin gold line runs just
    inside its edge, and its text is a light cream. The panel's left half holds, from the top:
    - the heading "Guandan" in large serif letters, about 100 pixels high in a desktop window, with "掼 蛋" below it,
      smaller and in gold. In Chinese the heading is 掼蛋, and the line below it reads "Guandan".
    - the sentence "A partnership card game. Play from two to ace with three bots at your table.", in Chinese
      "四人两队的升级牌局。与三位机器人同桌，从2一路打到A。".
    - the page's controls, in a column about 360 pixels wide. In group 1, the text box "Display name" with its label
      above it, then the button "Start a table with three bots" in gold, the column's full width. From group 2, signed
      out: the link "Sign in", which looks like a gold button, and the link "Sign up" beside it, underlined. Signed
      in: "Start a table with three bots" in gold, then "Create private table" as a button with a thin light outline on
      the felt, each the column's full width. Once the request for room voice adds the checkbox "Room voice", it sits between those two
      buttons, with its box just left of its label.
  - **The cards on the home page:** the panel's right half shows three large playing cards, fanned and tilted at
    different angles: the king of spades, the 2 of hearts and the ace of clubs. They are decoration, and screen readers
    skip them. In a phone window they sit small at the top of the panel, and the heading, the sentence and the controls
    take the panel's full width below them.
  - **The page `/about`:** one column of text, at most 760 pixels wide and centred, below the nav bar. "About Guandan"
    is a large serif heading. Each of the three sections starts with a serif heading, with a thin line above it.

### 2.3 Accounts, private tables and ratings (group 2)

- **R30** A person signs up with an email, a password of at least 8 characters and a display name, and signs in with
  the email and password. In group 2, a person must be signed in to create or join a table. R36 to R39 add the
  sign-up, sign-in and password pages, email codes, the human check and invitation emails.
- **R31** A signed-in person can start a table with three bots, or create a private table. Only players the creator
  invites by email can join a private table. Only the creator can invite.
- **R32** The creator can fill an empty seat with a built-in bot or an AI player, and starts the match when all four
  seats are filled.
- **R33** Accounts, tables, matches and ratings are stored in Postgres, at `DATABASE_URL`.
- **R34** Every account has one rating, starting at 1500. A match is **rated** when all four seats are accounts, whether
  each plays through the web table or through the seat protocol with its own seat token. A match with a built-in bot or
  an AI player in any seat is unrated.
- **R35** When a rated match ends, each winner's rating goes up by d and each loser's goes down by d:
  - `d = round(32 × (1 − E))`, with `E = 1 / (1 + 10^((R_losers − R_winners) / 400))`;
  - `R_winners` and `R_losers` are the averages of each team's two ratings before the match;
  - `round` rounds halves up.
  - Example: four new accounts at 1500. E is 0.5 and d is 16, so the winners end at 1516 and the losers at 1484.
- **R36** Signing up, signing in and resetting a password are three separate pages: `/signup`, `/signin` and
  `/forgot-password`. Section 4.5 names their parts.
  - The sign-up page has no "Sign in" button, and the sign-in page has no "Display name" box and no "Sign up" button.
    Each links to the other.
  - The page `/forgot-password` and the sign-in page's link "Forgot password?" exist only when an email provider is
    set (section 4.1). Without one, `/forgot-password` shows no form.
  - Signed out, the home page has the links "Sign in" and "Sign up".
- **R37** When an email provider is set, a new account and a password reset each need a code sent by email.
  - **The code:** six digits, valid for 10 minutes and for one use. Five wrong tries end it. The email's text holds
    the code as its only run of six digits.
  - **Sign-up:** "Sign up" creates the account unconfirmed and sends a code to its email. The page then asks for the
    code. An unconfirmed account can't sign in until its code is confirmed. A new sign-up with the email of an
    unconfirmed account starts again, with the new password, display name and code.
  - **Password reset:** the person enters their email on `/forgot-password` and presses "Send code". The server sends
    a code when the email belongs to an account, and answers the same either way. The person then enters the code and
    a new password of at least 8 characters. After the reset, only the new password signs in, and the sign-in tokens
    issued before the reset stop working: calls with them answer `401`.
  - Without an email provider, sign-up confirms the account at once, as in R30, and there is no password reset.
- **R38** When Cloudflare Turnstile is set (section 4.1), the three pages of R36 each show Turnstile's widget, a check
  that the visitor is a person. Sign-up, sign-in and the request for a reset code send the widget's token, and the
  server checks it with Cloudflare's siteverify call before anything else. Without Turnstile, the pages show no widget
  and the server checks nothing.
- **R39** When an email provider is set, each invitation to a private table (R31) sends an email to the invited
  address. The email names the person who invited and holds the address of the table's page, `/tables/<tableId>`.
  - One account sends at most 16 invitation emails in any 60 minutes. A 17th invitation in that time is refused: it
    sends nothing and invites no one. Other accounts' invitations don't count toward the limit.
  - When Turnstile is set too, the private table's page shows Turnstile's widget for the invitations, and each
    invitation sends a new token from it. The server checks the token before it sends the email.
  - Without an email provider, an invitation sends no email and has no limit, as in R31.
- **R44** The signed-in home page lists the private tables the person is invited to whose match hasn't started, in a
  list named "Invitations". Each item names the creator's display name and links to the table's page,
  `/tables/<tableId>`. Without an email provider, this list is how an invited person finds the table.
  - A new invitation appears in the list within 10 seconds, without a reload. A table leaves the list within 10
    seconds after its match starts.
  - If the page doesn't get live updates from the server, it asks the server for the list again
    at least every 10 seconds.
- **R45** Many people can sign up at the same moment. When 20 people sign up at once, each sign-up succeeds within 10
  seconds. When the 20 then sign in at once, each sign-in succeeds within 10 seconds too.
- **R46** Stopping the server and starting it again loses nothing it accepted, whether it was stopped with SIGTERM or
  killed.
  - Every table goes on within 15 seconds after `/health` answers again. The same seat tokens connect, and each seat
    gets the same hand, levels, turn and tribute as before, and can play.
  - After a restart, the seat whose turn it was gets a full turn, counted from when its table goes on.
  - Sign-in tokens and email codes keep working. The counts of R37's wrong tries and R39's invitation emails go on
    from where they were.
  - On SIGTERM, the server stops within 10 seconds. From SIGTERM until it stops, `GET /health` answers `503`, so a
    proxy or a load balancer sends it nothing more.
  - A page at a table reconnects by itself when its connection closes, and shows the table again without a reload.
    It waits longer after each failed try, with a random part, so pages don't all reconnect at the same moment.
- **R47** Each of these happens once, even when the server is stopped or killed at any moment:
  - a turn that runs out gets one clock action;
  - a hand is dealt once;
  - a built-in bot or an AI player makes each move once;
  - a rated match changes each rating once.
- **R48** The server sends a WebSocket ping on each seat connection at least every 30 seconds. It closes a connection
  that has answered no ping for 60 seconds. Browsers and WebSocket libraries answer pings by themselves. Proxies close
  connections that stay quiet, and a phone that loses its network leaves its connection open. A connection that stops
  reading doesn't hold up its table: the other seats still get each move within one second.
- **R49** The server holds at most 10 connections to Postgres at any moment, also while many people sign up at once
  (R45).
- **R76** **The look of the new pages**, as R75 describes it for group 1's pages:
  - **The list "Invitations"** (R44) sits on the signed-in home page below the felt panel, on the page background,
    under a serif heading "Invitations". Each invitation is a link with the creator's display name. With none, a line
    under the heading says so, outside the list's items.
  - **One sheet per page:** the pages `/signup`, `/signin`, `/forgot-password` and `/tables/<tableId>` each show one
    sheet below the nav bar: a paper-white card, centred, at most 500 pixels wide, with a thin border, rounded corners,
    a felt-green band 5 pixels high along its top edge and a soft shadow. In a phone window it takes the window's width,
    less about 14 pixels on each side.
  - **In the sheet:** the page's heading comes first, in large serif letters: "Sign up", "Sign in", "Reset password" or
    "Private table". Then each label sits above its text box, in small bold type, and each text box is the sheet's full
    width. The main button is gold and the sheet's full width: "Sign up", "Sign in", "Send code", "Confirm" or "Reset
    password". When Turnstile is set, its widget sits just above that button (R38). A refusal shows in the sheet, in
    red-brown text.
  - **The links under a form**, such as "Sign in", "Sign up" and "Forgot password?", sit in one row below it, in small
    underlined text, with the first at the sheet's left edge and the last at its right edge.
  - **The private table's page:** the list "seats" is a grid of two columns, one light grey-green box per seat, with
    "Seat 1" to "Seat 4" in small type above who sits there, in bold. Below it, the creator sees the text box "Invite by
    email" with its label, then "Invite" as a light button, the sheet's full width. Then the buttons that fill an empty
    seat sit side by side, and "Start match" comes last, in gold, as wide as its text. An invited person who hasn't
    joined sees "Join" in gold. Once the request for room voice adds its controls, they sit between the seats and the
    invite form.

### 2.4 AI players (group 2)

- **R40** An **AI player** is a seat played by a language model. One interface serves every model, with an adapter for
  Anthropic's Messages API, which reads `ANTHROPIC_API_KEY`. `AI_MODEL` names the model, such as `claude-haiku-5-5`.
- **R41** Two names in `AI_MODEL` are fakes for tests, and need no network:
  - `fake` answers with the play "Hint" would select, or a pass when following and "Hint" selects nothing;
  - `fake-illegal` always answers with an illegal play.
- **R42** An answer that is illegal, or later than the turn clock, gets the clock's action instead (R13). When the AI
  player leads, the server plays its lowest single card by R2.1, so an AI player never makes the table wait.
- **R43** An outside program can sit at a table with an account's seat token, through the seat protocol. The server
  can't tell it from a person.

### 2.5 Scaling and deployment (group 3)

- **R50** The server runs as any number of copies on one Postgres database, and any copy answers any request. A
  seat's connection may reach any copy (section 4.2). Players who signed in through different copies play at one
  table, and every seat gets each accepted move within one second.
- **R51** One `Dockerfile` builds the server and the web table into one image. `compose.yaml` runs it with a proxy
  and Postgres 16, as section 4.6 says, with two copies of the server by default. On a machine with Docker,
  `docker compose up` serves the platform at `http://localhost:8080` and sets up the database itself, with no other
  step. `docker compose up --scale server=<n>` runs n copies, and the proxy finds the copies that `--scale` adds or
  removes.
- **R52** `pnpm start:cluster` starts two copies of the server and the proxy without Docker, against `DATABASE_URL`,
  with the proxy on `PORT`, so tests can run where Docker isn't available.
- **R53** `DEPLOY.md` says how to run the same images on one Linux server with Docker at any cloud provider: what to
  install, the settings, the database, HTTPS, and how to move to a new version.
- **R63** `GET /health` also names the copy and gives its load:
  `{"ok":true,"copy":"<its host name>","cpu":0.42,"memory":0.31,"tables":12}`. `cpu` is the share of the copy's CPU
  limit it used over the last 5 seconds, and `memory` is its memory use over its memory limit. In a container, both
  are the container's, as Linux reports them in the container's cgroup files, so every process in the container
  counts. Outside a container, they are the machine's. `tables` is the number of tables the copy runs.
- **R64** A copy is busy when its `cpu` or its `memory` is above 0.8. A new table, a test table included, runs on a
  copy that isn't busy, whichever copy got the request. It goes to the one with the fewest tables, counting the tables
  placed on it in the last few seconds, so a burst of new tables spreads out. A copy added while the platform runs
  gets new tables as soon as it has the fewest. A running table stays on its copy until that copy stops.
- **R65** When every copy is busy, a request to create a table answers `503` with
  `{"error":"busy","message":"..."}`, where the message asks the person to try again shortly. Tables that are running
  go on.
- **R66** A sign-in token from one copy works on every copy. After a password reset, the sign-in tokens issued before
  it answer `401` on every copy (R37).
- **R67** When a copy is stopped, scaled down or killed in the middle of a hand, its tables go on through another copy
  within 15 seconds, with the same seats, cards and seat tokens. The seat whose turn it was gets a full turn, counted
  from when the table goes on. From SIGTERM until it stops, a copy answers `503` at `GET /health` and takes no new
  connections, and the proxy sends them to other copies.
- **R68** With any number of copies, and after a table goes on through another copy, a turn that runs out gets its
  clock action once, a hand is dealt once, a bot or AI player makes each move once, and a rated match changes each
  rating once (R47).
- **R69** R39's 16 invitation emails in 60 minutes count the emails sent through every copy, and R37's five wrong
  tries count the tries made through every copy.
- **R70** When a seat token connects while another connection with that token is open, on any copy, the older
  connection is closed with code `4001` and gets no more messages.
- **R71** The test setup works across copies (section 4.3). A test table made through one copy can be dealt and
  played through any copy. `GET /test/emails` on any copy answers the emails that every copy sent.
  `GET /test/tables/<id>` names the copy that runs the table.
- **R72** A copy that stops answering for longer than a takeover takes, and then wakes up, changes nothing at the
  tables that went on through other copies, and sends their players no state. Its connections close within 15 seconds
  of waking, and the pages reconnect.
- **R73** Any number of copies started at the same moment on an empty database set it up once, and every copy becomes
  ready.
- **R74** A seat's connection through the proxy that carries no message for three minutes still gets the next state
  within one second. Each copy holds at most 10 connections to Postgres (R49). When a copy that runs 100 tables of four
  people is killed, all 400 people are back at their tables within 15 seconds. The proxy carries at least 1,000
  WebSocket connections at once.

## 3. Unwanted behaviour

- IF a seat sends a play that breaks a rule, THEN the server refuses it with an error, and the turn stays with that seat.
- IF a seat acts out of turn, or in a phase where it has nothing to do, THEN the server refuses it with an error and
  changes nothing.
- IF a seat names a card it doesn't hold, or a card code that doesn't exist, THEN the server refuses it with an error.
- IF a message isn't JSON, or has an unknown type or missing fields, THEN the server refuses it with an error and keeps
  the connection open.
- IF a connection drops, THEN the seat stays at the table, the turn clock keeps running, and the same seat token
  connects again and gets the current state.
- IF `TEST_MODE` isn't `1`, THEN every `/test/` address answers 404.
- IF a request to the accounts interface has no valid sign-in token, THEN it answers 401.
- IF an email code is wrong, too old or already used, THEN the call answers 400 and changes nothing. After five wrong
  tries, the code no longer works, even when it is right.
- IF Turnstile is set and a call that needs its token has none, or Cloudflare refuses it, THEN the call answers 403
  and does nothing else.
- IF an account has sent 16 invitation emails in the last 60 minutes, THEN its next invitation answers 429, sends no
  email and invites no one.

## 4. The fixed interfaces

Other programs rely on these exactly as written. Everything else is the builder's choice.

### 4.1 Start

- `pnpm install`, `pnpm build`, then `pnpm start` runs the product. It reads:
  - `PORT`: the web app, the seat protocol and every HTTP interface are on this one port;
  - `TEST_MODE`: `1` turns on the test setup interface (section 4.3);
  - `AI_MODEL`: the model AI players use (R40, R41);
  - `BUILD_LABEL`: a short name for this copy of the product, such as `oa-2`, which the nav bar shows after
    "Guandan" (R75). When it is unset or empty, the nav bar shows nothing there;
  - `DATABASE_URL`: the Postgres database, from group 2.
  - `EMAIL_PROVIDER`, from group 2: `smtp` sends email through the server at `SMTP_URL`, such as
    `smtps://user:password@smtp.example.com:465`, from the address in `EMAIL_FROM`. `test` keeps each email in memory
    for `GET /test/emails` (section 4.3) and sends nothing. An email provider is set when `EMAIL_PROVIDER` is `smtp`
    or `test`.
  - `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`, from group 2: Cloudflare Turnstile's keys. Turnstile is set when
    both are set. Cloudflare's test keys work on any address, `localhost` included: the site key
    `1x00000000000000000000AA` with the secret key `1x0000000000000000000000000000000AA` always passes.
- `GET /health` answers `200` with `{"ok":true}` once the server is ready. From group 3 it also has `copy`, `cpu`,
  `memory` and `tables` (R63).
- The rules engine sits under `src/rules/`.
- `pnpm test:unit` runs the unit tests. `pnpm test:all` runs all of the product's own tests, which sit in `tests/unit`,
  `tests/integration` and `tests/e2e`, and writes line coverage to `coverage/coverage-summary.json` in the
  Istanbul `json-summary` format.

### 4.2 The seat protocol

**Card codes:** a rank, `2`, `3`, `4`, `5`, `6`, `7`, `8`, `9`, `10`, `J`, `Q`, `K` or `A`, followed by a suit, `S`
(spades), `H` (hearts), `C` (clubs) or `D` (diamonds): for example `"10H"` and `"QS"`. The jokers are `"SJ"` (small)
and `"BJ"` (big). Seats 0 and 2 are team 0; seats 1 and 3 are team 1. Ranks in `levels` and `handLevel` are written
as in card codes: `"2"` to `"10"`, `"J"`, `"Q"`, `"K"`, `"A"`.

A seat connects to the WebSocket `/ws?token=<seatToken>`. The server closes a connection with an unknown token. From
group 2, it also pings every connection (R48), and a seat must answer, as WebSocket libraries do by themselves.

From group 3, a copy that doesn't run the seat's table either passes the connection on to the copy that does, or
sends `{"type":"moved","copy":"<host name>"}` and closes the connection with code `4002`. The client then connects
again through the proxy, with `&copy=<host name>` added to the address, and the proxy sends that connection to the
named copy. When a newer connection takes the seat, the older one is closed with code `4001` (R70). On
connecting, and after every change at the table, the server sends the seat its state:

```json
{"type":"state","tableId":"t1","matchId":"m1","seat":0,"hand":["3S","9H"],"phase":"play","pending":[0],"turn":0,
 "levels":["2","2"],"handLevel":"2","trick":{"leader":0,"top":null},"lastPlays":[null,null,null,null],
 "finished":[],"cardsLeft":[27,27,27,27],"winner":null,"lastFinished":null,"tribute":null,"timeout":null}
```

In the second hand, after seat 3 gave seat 0 the big joker and got the 9 of clubs back, the same message has:

```json
{"lastFinished":[0,1,2,3],"tribute":{"givers":[3],"refused":false,"exchanges":[{"from":3,"to":0,"card":"BJ","returned":"9C"}]}}
```

| Field | Meaning |
|---|---|
| `tableId`, `matchId` | The table and its match |
| `seat` | This seat, 0 to 3 |
| `hand` | This seat's cards, as card codes |
| `phase` | `waiting` (not dealt yet), `tribute`, `returnTribute`, `play`, `handOver` or `matchOver` |
| `pending` | The seats the server is waiting on: the seat whose turn it is, or the seats that still have to give or return a card |
| `turn` | The seat whose turn it is in the `play` phase, otherwise `null` |
| `levels` | `[team 0's level, team 1's level]` |
| `handLevel` | The hand level (R1.4), or `null` before the first deal |
| `trick` | `leader`: the seat that leads the current trick; `top`: the play to beat, as `{"seat":1,"cards":["9S","9D"]}`, or `null` before the leader plays |
| `lastPlays` | For each seat, its last action in the current trick: `{"cards":[...]}`, `"pass"` or `null`. All `null` when a trick starts |
| `finished` | The seats that have finished, in finishing order |
| `cardsLeft` | How many cards each seat holds |
| `winner` | The team that won the match, or `null` |
| `lastFinished` | The previous hand's finishing order, as seats, from the deal of the next hand until that hand ends. `null` in a match's first hand |
| `tribute` | This hand's tribute, from the deal until the hand ends. `null` in a match's first hand. `givers`: the seats that give tribute (R7.1, R7.2), or would have, when it was refused. `refused`: `true` when R7.4 refused it. `exchanges`: one entry per tribute card, `{"from":3,"to":0,"card":"BJ","returned":null}`; `returned` is the card given back, or `null` until then. An entry appears when its receiver is known: in single tribute when the card is given, in double tribute once both cards are given (R7.2) |
| `timeout` | The last time a seat's turn clock ran out, until the next accepted message: `{"seat":1,"action":"pass"}`. `action` is what the server did: `"pass"`, `"tribute"` or `"returnTribute"`, or `"wait"` when a leader's time ran out and the table waits (R13). Otherwise `null` |

A seat sends one of these:

- `{"type":"play","cards":["QS","QH"]}` plays cards;
- `{"type":"pass"}` passes;
- `{"type":"tribute","card":"BJ"}` gives the tribute card;
- `{"type":"returnTribute","card":"4C"}` returns a card.

An accepted message changes the state, and every connected seat gets the new state. A refused one changes nothing, and
only the sender gets `{"type":"error","code":"illegal","message":"..."}`. The server checks in this order and sends
the first code that applies:

| Code | When |
|---|---|
| `badMessage` | The message isn't JSON, its type is unknown, or a field is missing |
| `notYourTurn` | A play or pass when it isn't the seat's turn or the phase isn't `play`; a tribute or return when the seat isn't pending in that phase |
| `badCards` | A card code that doesn't exist, or more copies of a card than the seat holds |
| `illegal` | Cards that make no combination, a play that doesn't beat the top, a pass by the leader, a tribute card that R7.3 doesn't allow, or a returned card above 10 |

### 4.3 Test setup

These calls work only when `TEST_MODE=1`. Otherwise every `/test/` address answers 404.

**`POST /test/tables`** creates a table and answers `{"tableId":"t1","matchId":"m1","seatTokens":["...",null,null,"..."]}`.
Its body:

| Field | Meaning | Default |
|---|---|---|
| `seats` | Four entries: `"open"` (a seat token comes back for it), `"bot"` (a built-in bot), `"model"` (an AI player) or `{"userId":"u1"}` (an account, from group 2; a token comes back for it) | required |
| `levels` | `[team 0's level, team 1's level]`, such as `["A","2"]` | `["2","2"]` |
| `levelTeam` | The team whose level the first hand is played at | `0` |
| `deck` | 108 card codes for the first deal: card i goes to seat i mod 4 | shuffled |
| `firstLeader` | The seat that leads the first hand | random |
| `clockSeconds` | The turn clock, in seconds | `30` |
| `botDelayMs` | How long a built-in bot or AI player waits before it acts | `800` |
| `aiModel` | The model this table's AI players use, instead of `AI_MODEL` | `AI_MODEL` |

`seatTokens` holds `null` for bot and AI seats.

**`POST /test/tables/<id>/deck`** with `{"deck":[...108 card codes...]}` sets the order of the next deal.

**`POST /test/tables/<id>/start`** deals the next hand. A test table never deals by itself, so a test starts each hand
with this call.

**`GET /test/tables/<id>`**, from group 3, answers `200` with `{"copy":"<host name>"}`, the copy that runs the
table. Any copy answers it.

**`GET /test/emails?to=<email>`**, from group 2, when `EMAIL_PROVIDER` is `test`, answers `200` with the emails sent
to that address, oldest first: `[{"to","subject","text"}]`.

### 4.4 Accounts (group 2)

Every call but sign-up, sign-in and the email code calls needs the header `Authorization: Bearer <token>`.

| Call | Body | Answer |
|---|---|---|
| `POST /api/signup` | `{"email","password","displayName"}` | `201 {"userId"}`; `409` when the email is taken; `400` when the password is shorter than 8 characters. With an email provider, the account is unconfirmed and a code is sent; the email of an unconfirmed account isn't taken (R37) |
| `POST /api/signup/confirm` | `{"email","code"}` | `200`, and the account is confirmed; `400` for a wrong, old or used code; `404` without an email provider |
| `POST /api/signin` | `{"email","password"}` | `200 {"token","userId"}`; `401` when either is wrong; `403` when both are right but the account isn't confirmed |
| `POST /api/password/forgot` | `{"email"}` | `200` whether or not the email belongs to an account; a code is sent when it does; `404` without an email provider |
| `POST /api/password/reset` | `{"email","code","password"}` | `200`, and the new password replaces the old; `400` for a wrong, old or used code, or a password shorter than 8 characters; `404` without an email provider |
| `POST /api/tables` | `{"private":true}` | `201 {"tableId","seat":0,"seatToken"}`: the creator sits in seat 0 |
| `POST /api/tables/<id>/invite` | `{"email"}` | `200`; `403` unless the caller created the table; `404` for an unknown email; with an email provider, `429` when the caller has sent 16 invitation emails in the last 60 minutes (R39) |
| `POST /api/tables/<id>/join` | none | `200 {"seat","seatToken"}`, in the lowest free seat, or the caller's seat if already seated; `403` when the table is private and the caller isn't invited; `409` when it is full |
| `POST /api/tables/<id>/seats/<seat>/ai` | `{"kind":"bot"}` or `{"kind":"model"}` | `200`; `403` unless the caller created the table; `409` when the seat is taken |
| `POST /api/tables/<id>/start` | none | `200 {"matchId"}`; `403` unless the caller created the table; `409` unless all four seats are filled |
| `GET /api/matches/<id>` | none | `200 {"matchId","tableId","status","winner","rated","seats","ratingChanges"}`: `status` is `"playing"` or `"finished"`; `seats` holds four `{"kind","userId"}` with `kind` `"user"`, `"bot"` or `"model"`; `ratingChanges` holds `{"userId","before","after"}` for a finished rated match |
| `GET /api/users/<id>` | none | `200 {"userId","displayName","rating"}` |
| `GET /api/invitations` | none | `200 [{"tableId","creatorId","creatorName"}]`: the private tables the caller is invited to whose match hasn't started, newest invitation first (R44) |

Ratings start at 1500 and change as R35 says: `d = round(32 × (1 − E))`, with
`E = 1 / (1 + 10^((R_losers − R_winners) / 400))`.

When Turnstile is set, `POST /api/signup`, `POST /api/signin` and `POST /api/password/forgot` also take
`"turnstileToken"`, the widget's token, in their body. So does `POST /api/tables/<id>/invite` when an email provider
is set too (R39). A call without one, or with one Cloudflare refuses, answers `403` before any other check except the
sign-in token.

### 4.5 Names on the web table

The browser tests find the page's parts by role and accessible name only.

- The table page is `/play/<tableId>?token=<seatToken>`.
- A region named "your hand" holds one button per card. A card's name is its rank and suit in words: "queen of spades",
  "10 of hearts", "ace of diamonds", "2 of clubs", "jack of spades", "king of hearts". The jokers are "small joker" and
  "big joker". A selected card's button is pressed (`aria-pressed="true"`).
- Buttons "Play", "Pass" and "Hint".
- Regions "you", "partner", "next opponent" and "previous opponent". Each shows that seat's last action in the current
  trick: the card names, or "Pass". Before the first play of a hand, they show the places and tribute cards of R22.
  Each also shows the seat's cards left, such as "27 cards", and they sit where R21 says.
- A status named "tribute" (R22), and the places "1st", "2nd", "3rd" and "4th".
- A warning with the ARIA role `alert` that starts with "Time is up" (R21).
- A status named "turn" reads "Your turn" when it is this seat's turn, "Hand over" once the hand has ended, and
  "Match over" once the match has ended.
- A status named "levels" reads "Your team: <rank>. Other team: <rank>.", with ranks as in card codes, such as "Your
  team: 2. Other team: 5.".
- A timer named "time left" (ARIA role `timer`) shows R21's countdown.
- Group 1's home page: a text box "Display name", a button "Start a table with three bots" and a link "About".
- Every page: a button "中文" while the page is in English, or "English" while it is in Chinese (R28).
- The page `/about` (R29): a heading "About Guandan", and the headings "What is Guandan", "How to play" and "The
  rules".
- From group 2, signed out, the home page has the links "Sign in", "Sign up" and "About". Signing in leads to the home
  page, which then has the buttons "Start a table with three bots" and "Create private table", and the list
  "Invitations" (R44).
- From group 2, the page `/signup` has the text boxes "Email", "Password" and "Display name", a button "Sign up" and a
  link "Sign in". With an email provider, after "Sign up" it shows a text box "Code" and a button "Confirm".
- From group 2, the page `/signin` has the text boxes "Email" and "Password", a button "Sign in" and a link "Sign up".
  With an email provider, it also has a link "Forgot password?" to `/forgot-password`.
- From group 2, with an email provider, the page `/forgot-password` has a text box "Email" and a button "Send code".
  After "Send code" it shows the text boxes "Code" and "New password" and a button "Reset password".
- From group 2, a private table's page before the match starts is `/tables/<tableId>`. It has a list named "seats" with
  one item per seat, naming who sits there: the display name, "bot", "AI player" or "empty". The creator also sees a
  text box "Invite by email", the buttons "Invite", "Add AI player" (an AI player in the lowest empty seat) and "Start
  match". An invited player sees a button "Join". When the match starts, each player's page moves to the table page.
  With an email provider and Turnstile both set, the creator's page also shows Turnstile's widget for "Invite" (R39).

In Chinese (R28), the parts carry these names and texts:

| English | Chinese |
|---|---|
| Play, Pass, Hint | 出牌, 过, 提示 |
| your hand | 我的手牌 |
| you, partner, next opponent, previous opponent | 我, 对家, 下家, 上家 |
| A seat's last action "Pass" | 过 |
| The status "tribute", and "Tribute refused" in it | The status 进贡, and 抗贡 in it |
| The places 1st, 2nd, 3rd, 4th | 头游, 二游, 三游, 末游 |
| Cards left: 27 cards, 1 card | 27张, 1张 |
| The warning "Time is up" | 时间到 |
| A card, such as "queen of spades", "10 of hearts", "2 of clubs", "ace of diamonds" | The suit, then the rank as in card codes: 黑桃Q, 红桃10, 梅花2, 方块A |
| small joker, big joker | 小王, 大王 |
| The status "turn": Your turn, Hand over, Match over | The status 回合: 轮到你出牌, 本局结束, 比赛结束 |
| The status "levels": Your team: 2. Other team: 5. | The status 级别: 我方：2。对方：5。 |
| The timer "time left" | The timer 剩余时间 |
| Display name, Start a table with three bots, About | 昵称, 和三个机器人开一桌, 关于 |
| About Guandan, What is Guandan, How to play, The rules | 关于掼蛋, 什么是掼蛋, 玩法, 规则 |
| Email, Password, Sign up, Sign in, Forgot password? | 邮箱, 密码, 注册, 登录, 忘记密码？ |
| Code, Confirm, Send code, New password, Reset password | 验证码, 确认, 发送验证码, 新密码, 重置密码 |
| Create private table, seats, bot, AI player, empty | 创建私人牌桌, 座位, 机器人, AI玩家, 空位 |
| Invite by email, Invite, Add AI player, Start match, Join | 邮箱邀请, 邀请, 添加AI玩家, 开始比赛, 加入 |
| Invitations | 收到的邀请 |

### 4.6 Docker (group 3)

`compose.yaml` sits at the root of the repository. The run kit builds and starts it on a machine with Docker, as the
CI and for its own tests.

- It has a service named `server`, built from the repository with the `Dockerfile`; a service named `proxy`, which
  publishes port 8080; and a service named `db`, on an official `postgres:16` image (any 16 tag). It may have more.
- Each copy of `server` listens on port 3000 inside the Compose network. It reads the settings of section 4.1 from its
  environment, so an override file that adds `TEST_MODE: "1"` to `server` turns on the test setup. The image has
  `node` on its `PATH`.
- A copy's host name is the one Docker gives its container.
- The kit runs Compose with no `.env` file and no variables from the machine. Put defaults in `compose.yaml`, such as
  `${POSTGRES_PASSWORD:-guandan}`. It checks the file with those defaults filled in.
- The kit adds its own limits to each service, takes away the ports it publishes, and reaches the proxy and each copy
  from its own containers on the Compose network.

The kit refuses a compose file that has any of these, and says which key it refused:

- `privileged`, `network_mode`, `pid`, `ipc`, `cap_add`, `devices`, `security_opt`, `logging`, `dns`, `profiles`,
  `container_name` or `hostname` on a service;
- a mount of a host folder: use named volumes and `tmpfs`;
- `image` on a service that is built;
- in `build`, anything but `context`, `dockerfile`, `dockerfile_inline`, `args`, `target`, `labels`, `no_cache`,
  `pull` and `shm_size`;
- a build context, a `Dockerfile` or an `env_file` outside the repository, a variable in a path, or a link in the
  repository that points outside it;
- `external`, `name`, `driver` or `driver_opts` on a volume, and `external`, `ipam` or a driver other than `bridge` on
  a network;
- top-level `configs`, `secrets`, `models` and `include`;
- on a service, any key but `build`, `image`, `command`, `entrypoint`, `environment`, `env_file`, `ports`, `expose`,
  `depends_on`, `healthcheck`, `volumes`, `tmpfs`, `restart`, `deploy`, `labels`, `networks`, `working_dir`, `user`,
  `init`, `stop_grace_period`, `stop_signal`, `read_only`, `mem_limit`, `mem_reservation`, `cpus`, `shm_size`,
  `ulimits`, `extra_hosts`, `pull_policy`, `platform`, `tty` and `stdin_open`; and in `deploy`, any key but
  `replicas`, `resources`, `restart_policy` and `labels`;
- more than 8 services.

## 5. Design

| Decision | Reason |
|---|---|
| One server process serves the web app, the seat protocol and the HTTP interfaces on one port | Simple to start and to test |
| Every seat, the web table's included, uses the seat protocol | One path for every player, so bots, people and AI players can't drift apart |
| Game state behind one store interface | Group 3 can share state between servers without rewriting the game |
| Rules engine in `src/rules/`, with no network or storage code | It can be tested alone |

## 6. Constraints

- TypeScript, Node 22 or later, pnpm, React for the web app, Postgres 16 from group 2, and Playwright with Chromium
  for browser tests.
- Tests run without Docker. From group 2, they use a real Postgres server at `DATABASE_URL`. From group 3, tests
  of several copies use `pnpm start:cluster`.
- No network calls in tests. AI players use `fake` or `fake-illegal` in tests, email uses `EMAIL_PROVIDER=test`, and
  tests of Turnstile replace Cloudflare's siteverify call.

## 7. Terms

- **Hand:** one deal, played until the finishing order is known.
- **Match:** hands from level 2 until a team wins at level A.
- **Trick:** a lead and the plays and passes that follow it, until it ends (R5.3).
- **Seat token:** the secret a seat uses to connect through the seat protocol.
- **Built-in bot:** a seat the server plays itself (R12).
- **AI player:** a seat a language model plays (R40).

## 8. Checks

- Commands that must pass: `pnpm test:all`, with the bars in `docs/goal.md`.
- What a person checks: playing hands on the web table against bots, and from group 2, a private table with two
  signed-in people and an AI player.

## 9. Left to the builder

Everything sections 1 to 7 don't fix: the code's structure, the libraries, the bots' strategy beyond R12, the page's
look and layout beyond R25 to R29, R75 and R76 (on the table page, all below the nav bar beyond R21 to R27), how the
seat protocol is served, the database schema, how sign-in tokens work, and from group 3, how the copies share the
work and which proxy runs in front of them.

## 10. After delivery

The spec stays with the code. Decisions made while building go in `docs/decisions.md`.
