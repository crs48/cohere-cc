# Cohere

Agree, disagree or pass. See where everyone stands: **[cohere-cc.up.railway.app](https://cohere-cc.up.railway.app)**

Cohere is a fast, phone-first site for going through a lot of questions and finding out what people have in common. Everything happens in the browser first, so there is nothing to wait for between one answer and the next.

![Three phone screens: a list of questions with the breakdown under an answered one, a topic with its breadcrumbs, and a page that says how often you side with most people](docs/screenshot.png)

<sub>The numbers in the picture are made up (`npm run demo`).</sub>

## Fast hands

- **On a phone**, only the question you are on shows its buttons. Tap one, and the next question comes to where your thumb already is. Or pull a question aside: to the right to agree, to the left to disagree.
- **On a keyboard**, <kbd>A</kbd> agrees, <kbd>S</kbd> passes and <kbd>D</kbd> disagrees, in the order of the buttons. <kbd>J</kbd> and <kbd>K</kbd> go down and up, <kbd>Z</kbd> goes back to your last answer, <kbd>Enter</kbd> opens a question and <kbd>Esc</kbd> leaves it again.
- <kbd>⌘</kbd> <kbd>K</kbd> (or <kbd>Ctrl</kbd> <kbd>K</kbd>) finds questions, topics and everything there is to do. <kbd>?</kbd> shows all shortcuts, and stays open while you try them.

## Run it on your computer

You need [Node](https://nodejs.org) 22.18 or newer and [Docker](https://www.docker.com).

```sh
npm install
npm run dev     # database, server and website: http://localhost:5173
npm run demo    # optional: 400 made-up people with opinions
```

To try the owners' side as well, start it with `REVIEW_KEY=at-least-twenty-characters npm run dev`.

| Command                                   | What it does                                                                                                                             |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`                                | Server, sync engine and list logic, against a real Postgres (`npm run dev` starts it)                                                    |
| `npm run e2e`                             | The built site on phone Safari, phone Chrome and desktop. Once before that: `npx playwright install chromium webkit` and `npm run build` |
| `npm run lint`                            | Style and common mistakes. `npm run format` fixes what it can                                                                            |
| `npm run typecheck`                       | Types                                                                                                                                    |
| `docker compose --profile app up --build` | The whole thing as it runs in production: http://localhost:3000                                                                          |

## How it works

One small Node server, one Postgres database, and a browser that does most of the work.

```
 tap ──► memory ──► screen              (the same frame)
           ├──────► IndexedDB           (milliseconds later: survives closing the tab)
           └──────► POST /api/push      (in small batches, repeated until it arrives)
                         │
                      Postgres ──► /api/live ──► everybody else's screen (about a second later)
```

- **Everything is local.** Topics, questions and tallies live in IndexedDB. Lists, filters, search and counts are worked out in the browser, so they work offline too. A first visit gets its questions together with the page.
- **Sync is one idea.** The browser asks for "everything since X" and gets it from a single database snapshot. Every message can safely be sent or received twice, so whatever goes wrong, the cure is to try again.
- **Everything moves on a few springs** ([Motion](https://motion.dev)). The page is in its final state at once, and is then shown on its way there. So a tap always hits what is really there, one change can begin in the middle of another, and the browser can play it all without this page's help. Whoever has asked their device for less motion gets short fades instead.
- **People are anonymous.** A browser makes up a random key with its first answer, and the database only has a hash of it. Other people only ever see totals, although on a quiet day somebody who watches those closely can tell which answers came together. Whoever deletes their answers takes them out of every total. Only the hash stays, so that the key can never be used again.

| Where                         | What                                                                                |
| ----------------------------- | ----------------------------------------------------------------------------------- |
| `src/sync`                    | The sync engine: `store.ts` (memory), `local.ts` (IndexedDB), `engine.ts` (network) |
| `src/pages`, `src/components` | The screens (React, Tailwind, shadcn/ui)                                            |
| `src/lib`                     | Lists, keys, swiping, and how things move: `motion.ts`, `glide.ts`, `reveal.ts`     |
| `server`                      | API, live updates and page rendering (Hono)                                         |
| `shared`                      | The messages both sides exchange, and the rules for a good question                 |
| `migrations`                  | The database. Triggers keep the tallies right and announce every change             |
| `seed`                        | The starter questions and their topics                                              |

## Look after it

### Questions

- **Add or reword starter questions** in [`seed/questions.json`](seed/questions.json) and push. Votes belong to a question's `id`, so keep the id when you fix the wording, and use a new one when you change the meaning. The search looks at the `description` of a question's topic as well (though not at the one of the area above it), so that is the place for words that people would look for.
- **Take a question down**: in Railway, open the Postgres service, then Data, then `questions`. Find the question by its id, which is in its address, and change its `status` to `hidden`. It disappears from every screen in about a second, and nobody can ask it again in the same words.
  Deleting the row works as well, but takes the answers with it, and somebody can ask it again.
- **Anybody can ask a question, and you decide what becomes of it.** Until you have read it, only whoever asked it can see it. Make up a long key, set it as `REVIEW_KEY` on the `cohere` service, and open `/review` on your phone or computer. It asks for the key once per device. There you can correct a question and publish it, join it with one that says the same, or decline it. Whoever asked is told, and if you join two, their answer moves along.
  Everybody with the key can do all of this, so change it if somebody should not any more. `NEW_QUESTIONS=live` lets new questions go live without you.
- **What visitors have asked** is a list of its own, at the top of Topics. The newest first: `/?from=visitors&sort=new&show=all`.
- **Let people reach you.** If you set `CONTACT` to an email address, every question's page shows it to people who find something wrong with the question. Do that before strangers use the site, because otherwise they cannot reach you.
- **Begin from zero**, say after trying it out with friends. This deletes every answer and keeps the questions. Open pages clear themselves with the next answer or visit.

  ```sh
  railway connect Postgres    # needs psql, and an SSH key that it registers the first time
  ```

  ```sql
  delete from users;
  ```

### Settings

| Variable        | Default        |                                                                                                                   |
| --------------- | -------------- | ----------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`  | none           | Postgres 14 or newer                                                                                              |
| `REVIEW_KEY`    | none           | Opens `/review`, where you approve new questions. At least 20 characters, for example from `openssl rand -hex 16` |
| `NEW_QUESTIONS` | `review`       | `live` shows new questions to everybody at once                                                                   |
| `CONTACT`       | none           | An email address that everybody can see on the site                                                               |
| `PORT`          | `3000`         | Railway sets it                                                                                                   |
| `BEHIND_PROXY`  | on for Railway | `1` if a proxy sets `X-Real-IP` and `X-Forwarded-Proto`                                                           |

## Host it on Railway

[`.railway/railway.ts`](.railway/railway.ts) describes the whole setup: the server, the database, its archive, and a deploy for every push to `main` that passes the tests.

For a copy of your own, fork this repository, switch on Actions in the fork (Railway waits for the tests), and put the fork's name in that file. Then, with the [Railway CLI](https://docs.railway.com/cli) and access to the fork for Railway's GitHub app:

```sh
npm install
railway login
railway init --name cohere-cc
railway add --database postgres
railway postgres pitr enable --service Postgres
railway postgres pitr schedule set --daily --weekly --monthly --service Postgres
railway config plan     # should add the cohere service, and nothing else
railway config apply
railway domain --service cohere
```

Set `REVIEW_KEY` as well, or nobody can approve what people ask. You find it again under Variables in the `cohere` service:

```sh
railway variable set "REVIEW_KEY=$(openssl rand -hex 16)" --service cohere
```

It runs anywhere else that takes a Dockerfile and has a Postgres. The server brings the database up to date and adds the starter questions every time it starts.

To see whether the live site works with real browsers, start the [Live](https://github.com/crs48/cohere-cc/actions/workflows/live.yml) workflow on GitHub. Two people answer some questions, lose their connection, and delete all their answers again.

### Backups

- **Snapshots**: daily (kept for 6 days), weekly (a month) and monthly (3 months). To restore one, open Backups in the Postgres service.
- **Point-in-time recovery**: back to any moment in the last four weeks, up to about a minute ago.

To go back to an earlier moment, make a copy of the database as it was then. That takes a minute or two, and the original stays as it is:

```sh
railway postgres pitr restore --service Postgres --at "2027-01-15T09:30:00Z" --new-service-name Postgres-restored
```

Have a look at the copy, under Data. If it is what you want, let the site use it, and give it backups of its own:

```sh
railway variable set 'DATABASE_URL=${{Postgres-restored.DATABASE_URL}}' --service cohere
railway postgres pitr enable --service Postgres-restored
railway postgres pitr schedule set --daily --weekly --monthly --service Postgres-restored
```

Browsers notice by themselves that the database has changed. They download a fresh copy, and send back any answers of their own that the backup did not have yet. Three things they cannot make up for: questions asked since then are gone, those that you have approved or declined since then wait again, and answers that somebody has deleted since then are back.

Then bring `.railway/railway.ts` up to date. **Do not skip this**: the old file does not know the new database, so the next `railway config apply` would delete it and send the site back to the old one.

```sh
railway config pull --force --variables=managed
railway config plan     # should find nothing to do
```

If the plan wants to drop the backup schedules, add them to the file, where `Postgres-restored` mounts its volume: `{ ...postgresRestored, backupSchedules: ["DAILY", "WEEKLY", "MONTHLY"] }`.
