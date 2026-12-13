# Request: room voice

Group 2 is built. People who play at a private table want to talk while they play, as they would at a real table.
Add **room voice**: live voice for everyone seated at a private table. This request adds rules R54 to R62. You may
add them to `docs/spec.md` yourself.

## What people can do

- **R54** Whoever creates a private table chooses whether it has room voice. The signed-in home page has a checkbox
  "Room voice" for "Create private table". It is checked unless the person unchecks it. The choice can't change after
  the table is created. A table started with three bots has no room voice.
- **R55** At a table with room voice, every person who sits down must let the browser use the microphone.
  - "Create private table" with room voice asks for the microphone before it creates the table. "Join" asks before it
    takes the seat.
  - A person who refuses gets no seat, and no table is created for them. The page shows an alert that starts with
    "Room voice needs the microphone" and lets them try again.
  - A table without room voice never asks for the microphone, and its pages play no voice.
- **R56** A person's microphone is on when they sit down. From then on, everyone else seated at the table hears them
  live, as in a call, while they are on the table's pages:
  - on the private table's page `/tables/<tableId>`, while they wait for the match;
  - on the table page `/play/<tableId>?token=<seatToken>`, once the match starts, until they leave it.

  A page never plays its own person's voice back to them.
- **R57** Each seated person has a button "Mute" that turns their own microphone off, and on again. The button is
  pressed (`aria-pressed="true"`) while the microphone is off. No one can mute another person.
- **R58** Each seated person has a slider "Room volume", from 0 to 100 in steps of 1, which starts at 100. It sets how
  loud the room's voices play for that person only. At 0 they hear nothing. The value is the share of full volume, so
  at 50 the voices play half as loud.
- **R59** No one can turn a table's room voice off once it is created.
- **R60** Muting and the room volume carry over when the page moves from the private table's page to the table page.
- **R61** Built-in bots and AI players don't speak and hear nothing. Neither does an outside program that sits at the
  table through the seat protocol: room voice is only on the web pages. The people at the table talk as usual.

## How the voice travels

Voice must work between any two people who can open the site, such as two phones on mobile data, on different
networks. So it travels through the server, on the one port of section 4.1. It must work through a proxy that passes
only HTTPS and WebSocket traffic on that port. How it travels is otherwise left to you. The seat protocol's messages
must keep working as section 4.2 says.

- **R62** A page sends no voice while its person is silent. While they speak, it sends at most 32 kbit/s for their
  voice, counting everything it sends for it. Speech compressed with the Opus codec at about 24 kbit/s and sent as
  binary fits. Raw samples don't: 16 kHz μ-law alone is 128 kbit/s.

Browsers play sound only after a click on the page, so the click that seats a person (R55) also starts the room's
sound.

## Names and calls

- The home page, signed in: a checkbox "Room voice", checked at first.
- The private table's page and the table page, at a table with room voice: a button "Mute" and a slider "Room
  volume" (ARIA role `slider`). Neither is there at a table without room voice.
- The alert of R55 (ARIA role `alert`).
- `POST /api/tables` takes `"roomVoice"` in its body. `{"private":true}` creates a table with room voice, and
  `{"private":true,"roomVoice":false}` creates one without it. The answer doesn't change.

In Chinese (R28):

| English | Chinese |
|---|---|
| Room voice | 房间语音 |
| Mute | 静音 |
| Room volume | 房间音量 |
| The alert "Room voice needs the microphone" | 房间语音需要麦克风 |
