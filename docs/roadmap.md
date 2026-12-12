# Roadmap

The work comes in three groups. Each group ends with the product working and tested, so the next group starts from
solid ground.

| Group | What it adds |
|---|---|
| 1 | The rules engine; a game server with many tables at once, the seat protocol, built-in bots and the turn clock; the web table, where a person plays against three bots, in English or Chinese, on a computer or a phone; an About page |
| 2 | Accounts with email and password, on separate sign-up, sign-in and password reset pages, with email codes and a human check when they are set up; private tables with invitations, matches and ratings, stored in Postgres with the game state, so a restart loses no table; AI players driven by a language model; outside programs that sit at a table with an account |
| 3 | Several copies of the server sharing one Postgres, so new tables go to copies that aren't busy and a table goes on when its copy is lost; a Docker image, Docker Compose that runs the whole platform locally with one command, and a guide to deploying it on a cloud server |

`docs/goal.md` says which group is the current goal. Later groups are not part of it.
