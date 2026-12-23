# Cohere

Agree, disagree or pass. See where everyone stands.

Cohere is a fast, phone-first site for going through a lot of questions and finding out what people have in common. Everything happens in the browser first, so there is nothing to wait for between one answer and the next.

![Three phone screens: a list of questions with the breakdown under an answered one, a topic with its breadcrumbs, and a page that says how often you side with most people](docs/screenshot.png)

<sub>The numbers in the picture are made up (`npm run demo`).</sub>

## Run it on your computer

You need [Node](https://nodejs.org) 22.18 or newer and [Docker](https://www.docker.com).

```sh
npm install
npm run dev     # database, server and website: http://localhost:5173
npm run demo    # optional: 400 made-up people with opinions
```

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
                      Postgres ──► /api/live ──► everybody else's screen (within a second)
```

- **Everything is local.** Topics, questions and tallies live in IndexedDB. Lists, filters, search and counts are worked out in the browser, so they work offline too. A first visit gets its questions together with the page.
- **Sync is one idea.** The browser asks for "everything since X" and gets it from a single database snapshot. Every message can safely be sent or received twice, so whatever goes wrong, the cure is to try again.
- **People are anonymous.** A browser makes up a random key with its first answer. The database only has a hash of it. Nobody can see what one person answered.

| Where                         | What                                                                                |
| ----------------------------- | ----------------------------------------------------------------------------------- |
| `src/sync`                    | The sync engine: `store.ts` (memory), `local.ts` (IndexedDB), `engine.ts` (network) |
| `src/pages`, `src/components` | The screens (React, Tailwind, shadcn/ui)                                            |
| `server`                      | API, live updates and page rendering (Hono)                                         |
| `shared`                      | The messages both sides exchange, and the rules for a good question                 |
| `migrations`                  | The database. Triggers keep the tallies right and announce every change             |
| `seed`                        | The starter questions and their topics                                              |

## Look after it

### Questions

- **Add or reword starter questions** in [`seed/questions.json`](seed/questions.json) and push. Votes belong to a question's `id`, so keep the id when you fix the wording, and use a new one when you change the meaning.
- **Anybody can ask a question**, and it goes live at once. To approve them first, set `NEW_QUESTIONS=review` on the service.
- **Take a question down** in the database. It disappears from every screen within a second. In Railway, open the Postgres service, then Data:

  ```sql
  update questions set status = 'hidden' where id = 'u_…';   -- the id is in the question's address
  update questions set status = 'live' where status = 'review' and id = 'u_…';   -- approve one
  ```

### Settings

| Variable        | Default          |                                                                       |
| --------------- | ---------------- | --------------------------------------------------------------------- |
| `DATABASE_URL`  | none             | Postgres 14 or newer                                                  |
| `NEW_QUESTIONS` | `live`           | `review` holds new questions back until you approve them              |
| `PUBLIC_URL`    | Railway's domain | Set it when you use a domain of your own. It is used in link previews |
| `PORT`          | `3000`           | Railway sets it                                                       |
| `BEHIND_PROXY`  | on for Railway   | `1` if a proxy sets `X-Real-IP` and `X-Forwarded-Proto`               |

## Host it on Railway

[`.railway/railway.ts`](.railway/railway.ts) describes the whole setup: the server, the database, its backups, and a deploy for every push to `main` that passes the tests. For a copy of your own, fork this repository, put your repository's name in that file, and then:

```sh
npm install
railway login
railway init --name cohere
railway config apply
railway domain --service cohere
railway postgres pitr enable --service Postgres
```

It runs anywhere else that takes a Dockerfile and has a Postgres. The server brings the database up to date and adds the starter questions every time it starts.

### Backups

- **Snapshots**: daily (kept for 6 days), weekly (a month) and monthly (3 months).
- **Point-in-time recovery**: back to any moment in the last four weeks.

To go back to an earlier moment, restore into a new service next to the old one, look at it, and then switch over:

```sh
railway postgres pitr restore --service Postgres --at "2027-01-15T09:30:00Z" --new-service-name Postgres-restored
```

1. Once, on the restored database, run `select after_restore();`. It makes every browser download a fresh copy and send back any answers of its own that the backup had lost.
2. Point the server at it: set `DATABASE_URL` on the `cohere` service to `${{Postgres-restored.DATABASE_URL}}`.

Do step 1 after restoring a snapshot too.
