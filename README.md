# Cohere

Agree, disagree or pass. See where everyone stands: **[cohere-cc.up.railway.app](https://cohere-cc.up.railway.app)**

Cohere is a fast, phone-first site for going through a lot of questions and finding out what people have in common. You sign in with [Bluesky](https://bsky.app), answer in public, and see how you compare with the people you follow and with your followers. Everything happens in the browser first, so there is nothing to wait for between one answer and the next.

![Three phone screens: a list of questions with the breakdown under each answered one, a question with its result, and a page that says how often you side with most people](docs/screenshot.png)

<sub>The numbers in the picture are made up (`npm run demo`).</sub>

## Fast hands

- **On a phone**, only the question you are on shows its buttons. Tap one, and the next question comes to where your thumb already is. Or pull a question aside: to the right to agree, to the left to disagree.
- **On a keyboard**, <kbd>A</kbd> agrees, <kbd>S</kbd> passes and <kbd>D</kbd> disagrees, in the order of the buttons. <kbd>Backspace</kbd> takes back your last answer and puts you on that question again, so that you can give another one. <kbd>J</kbd> and <kbd>K</kbd> go down and up, <kbd>Z</kbd> goes back to your last answer and leaves it as it is, <kbd>Enter</kbd> opens a question and <kbd>Esc</kbd> leaves it again.
- **An answer can say more, but never has to.** Three bars beside it say that you care a lot, or only a little, and a bookmark keeps the question under _Revisit_. The keys for that are <kbd>W</kbd> and <kbd>R</kbd>. Together with <kbd>Shift</kbd>, <kbd>A</kbd> and <kbd>D</kbd> also say that you care a lot, and <kbd>S</kbd> that you want to come back.
- **Not sure yet? Sit with it.** Pull the small circle out of the question you are on. The further it comes, the longer you sit with that question, from one minute to half an hour. Everything else goes quiet, the circle gets smaller while the time goes by, and a gong says when it is over. Then you can answer, or pull again to go on. The key for it is <kbd>M</kbd>, and none of it ever leaves your browser.
- <kbd>⌘</kbd> <kbd>K</kbd> (or <kbd>Ctrl</kbd> <kbd>K</kbd>) finds questions, topics and everything there is to do. <kbd>?</kbd> shows all shortcuts, and stays open while you try them.

## Run it on your computer

You need [Node](https://nodejs.org) 22.18 or newer and [Docker](https://www.docker.com).

```sh
npm install
npm run dev     # database, server and website: http://127.0.0.1:5173
```

There you sign in with your own Bluesky account. To look around among 400 made-up people, and to be any of them, start this instead:

```sh
npm run demo    # the same, with a made-up Bluesky. It says whom you can sign in as
```

To try the owners' side as well, put `REVIEW_KEY=at-least-twenty-characters` in front of either one.

| Command                                   | What it does                                                                                                                             |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`                                | Server, sync engine and list logic, against a real Postgres (`npm run dev` starts it)                                                    |
| `npm run e2e`                             | The built site on phone Safari, phone Chrome and desktop. Once before that: `npx playwright install chromium webkit` and `npm run build` |
| `npm run lint`                            | Style and common mistakes. `npm run format` fixes what it can                                                                            |
| `npm run typecheck`                       | Types                                                                                                                                    |
| `docker compose --profile app up --build` | The whole thing as it runs in production: http://127.0.0.1:3000                                                                          |

## How it works

One small Node server, one Postgres database, and a browser that does most of the work.

```
 tap ──► memory ──► screen              (the same frame)
           ├──────► IndexedDB           (milliseconds later: survives closing the tab)
           └──────► POST /api/push      (in small batches, repeated until it arrives)
                         │
                      Postgres ──► /api/live ──► everybody else's screen (about a second later)
                         ▲
                      Bluesky              (once an hour: names, pictures, who follows whom)
```

- **Everything is local.** Topics, questions and tallies live in IndexedDB. Lists, filters, search and counts are worked out in the browser, so they work offline too. A first visit gets its questions together with the page.
- **Sync is one idea.** The browser asks for "everything since X" and gets it from a single database snapshot. Every message can safely be sent or received twice, so whatever goes wrong, the cure is to try again. The live stream is the same for everybody and cannot say which of the answers are yours. So what you say on another device shows when you come back to a page, or half a minute later if you are looking at it.
- **Everything moves on a few springs** ([Motion](https://motion.dev)). The page is in its final state at once, and is then shown on its way there. So a tap always hits what is really there, one change can begin in the middle of another, and the browser can play it all without this page's help. Whoever has asked their device for less motion gets short fades instead.
- **People are who they are on Bluesky.** Signing in asks Bluesky for nothing but who somebody is, and the server throws away what it gets for that as soon as it knows. So it could not post for anybody, or read their messages. From then on, a random token in a cookie says who it is, and the database only has a hash of it.
- **Whom people follow is a copy.** The server gets it from what Bluesky shows to everybody, and works out from it what the people around you think. Only signing in and opening somebody's profile ever wait for Bluesky.
- **Answers are public.** Whoever is signed in can open a profile and see where that person agrees and disagrees. It does not say what they have passed on or when they answered, and there is no list of everybody who gave the same answer. How much people care only shows as a share of those who agree, and of those who disagree: in steps of ten percent, and from ten people on. What somebody wants to revisit is for nobody but themselves. If one of two people blocks the other on Bluesky, neither gets to see the other's profile, and they are gone from each other's lists the next time the server looks at whom they follow. That is every ten minutes for whoever is here, and once a day for everybody. Whoever deletes everything takes their answers out of every total, and the questions they asked stay without a name.

| Where                         | What                                                                                |
| ----------------------------- | ----------------------------------------------------------------------------------- |
| `src/sync`                    | The sync engine: `store.ts` (memory), `local.ts` (IndexedDB), `engine.ts` (network) |
| `src/pages`, `src/components` | The screens (React, Tailwind, shadcn/ui)                                            |
| `src/lib`                     | Lists, keys, swiping, and how things move: `motion.ts`, `glide.ts`, `reveal.ts`     |
| `server`                      | API, live updates and page rendering (Hono), and all that has to do with Bluesky    |
| `shared`                      | The messages both sides exchange, and the rules for a good question                 |
| `migrations`                  | The database. Triggers keep the tallies right and announce every change             |
| `seed`                        | The starter questions and their topics                                              |

## Look after it

### Questions

- **Add or reword starter questions** in [`seed/questions.json`](seed/questions.json) and push. Votes belong to a question's `id`, so keep the id when you fix the wording, and use a new one when you change the meaning. Otherwise people's profiles say that they agree with something they have never read. The search looks at the `description` of a question's topic as well (though not at the one of the area above it), so that is the place for words that people would look for.
- **Take a question down**: in Railway, open the Postgres service, then Data, then `questions`. Find the question by its id, which is in its address, and change its `status` to `hidden`. It disappears from every screen in about a second, and nobody can ask it again in the same words.
  Deleting the row works as well, but takes the answers with it, and somebody can ask it again.
- **Anybody who is signed in can ask a question, and you decide what becomes of it.** Until you have read it, only whoever asked it can see it. Once you publish it, everybody can see who that was, unless they have asked Bluesky to show them only to people who are signed in. Make up a long key, set it as `REVIEW_KEY` on the `cohere` service, and open `/review` on your phone or computer. It asks for the key once per device. There you can correct a question and publish it, join it with one that says the same, or decline it. Whoever asked is told. What they have answered stays with their own words, so if you change those, or join two, they are asked again.
  Everybody with the key can do all of this, so change it if somebody should not any more. `NEW_QUESTIONS=live` lets new questions go live without you.
- **What visitors have asked** is a list of its own, at the top of Topics. The newest first: `/?from=visitors&sort=new&show=all`.
- **Let people reach you.** If you set `CONTACT` to an email address, every question's page shows it to people who find something wrong with the question. Do that before strangers use the site, because otherwise they cannot reach you. The privacy page shows it as well: whoever is suspended by Bluesky usually cannot sign in here any more. Unless they are still signed in, writing to you is their only way to have everything deleted.

### People

- **They sign in with Bluesky**, and the only thing that needs from you is a fixed address with https, because Bluesky sends people back there. On Railway the server knows its domain by itself, but only until you rename it: Railway goes on telling it the old name, and then nobody can sign in. After that, or if you use a domain of your own, set `PUBLIC_URL` to it.
- **The rest looks after itself.** Once an hour the server asks Bluesky for everybody's name and picture, and for whom they follow if that has changed. Whoever has left Bluesky, or is hidden there, disappears here as well, together with their name on questions. If they have deleted their account, their answers are deleted 30 days later. If they are still signed in here and keep visiting, that waits until 30 days after their last visit. If they have only deactivated it, or if Bluesky has suspended or hidden them, their answers wait for them, however long that takes. Whoever has no valid handle is shown with their DID, because the last one may belong to somebody else by now.
- **Take somebody out**: in Railway, open the Postgres service, then Data, then `users`, and delete their row. All their answers go with it. Nothing keeps them from signing in again, but then they begin from zero. Do the same if somebody who cannot sign in any more asks you to delete everything, once you are sure that it is them.
- **Answers from before there were accounts** stay in the totals and belong to nobody. Whoever comes back with the browser that they gave them in can take them over or delete them.
- **There is one secret in the database**, in the table `secrets`: the key with which the site shows Bluesky that it is itself. It is made the first time that somebody signs in. If a copy of the database gets into the wrong hands, delete that row and restart the server, and it makes a new one. Nobody is signed out by that.
- **Begin from zero**, say after trying it out with friends. This deletes all people with everything they have answered, and keeps the questions. Open pages clear themselves with the next answer or visit, and everybody has to sign in again.

  ```sh
  railway connect Postgres    # needs psql, and an SSH key that it registers the first time
  ```

  ```sql
  delete from users;
  ```

### Settings

| Variable        | Default                |                                                                                                                   |
| --------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`  | none                   | Postgres 14 or newer                                                                                              |
| `REVIEW_KEY`    | none                   | Opens `/review`, where you approve new questions. At least 20 characters, for example from `openssl rand -hex 16` |
| `NEW_QUESTIONS` | `review`               | `live` shows new questions to everybody at once                                                                   |
| `PUBLIC_URL`    | on Railway, its domain | Where people find the site, like `https://example.com`. Bluesky sends them back there                             |
| `CONTACT`       | none                   | An email address that everybody can see on the site                                                               |
| `PORT`          | `3000`                 | Railway sets it                                                                                                   |
| `BEHIND_PROXY`  | on for Railway         | `1` if a proxy sets `X-Real-IP` and `X-Forwarded-Proto`                                                           |
| `BLUESKY_API`   | none                   | For development: something that plays Bluesky, as in `npm run demo`. **There, anybody can be anybody**            |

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

Set `REVIEW_KEY` as well, or nobody can approve what people ask. This also starts the server again, and only then does it know its new domain, without which nobody can sign in. You find the key again under Variables in the `cohere` service:

```sh
railway variable set "REVIEW_KEY=$(openssl rand -hex 16)" --service cohere
```

It runs anywhere else that takes a Dockerfile and has a Postgres. The server brings the database up to date and adds the starter questions every time it starts.

To see whether the live site works with real browsers, start the [Live](https://github.com/crs48/cohere-cc/actions/workflows/live.yml) workflow on GitHub. It reads some questions, with a connection and without one. It cannot sign in, because that takes a real account, so try that part yourself.

### Backups

- **Snapshots**: daily (kept for 6 days), weekly (a month) and monthly (3 months). To restore one, open Backups in the Postgres service.
- **Point-in-time recovery**: back to any moment in the last four weeks, up to about a minute ago.

To go back to an earlier moment, make a copy of the database as it was then. That takes a minute or two, and the original stays as it is:

```sh
railway postgres pitr restore --service Postgres --at "2027-01-15T09:30:00Z" --new-service-name Postgres-restored
```

Have a look at the copy, under Data. If it is what you want, there is one thing to do first. **Everybody who has deleted their answers since then is back in it**, with their name. Nor does it know who has signed in for the first time since then, or which questions you have approved. It would refuse the answers of those people and to those questions, and then browsers would forget them, too. The old database knows all of that. Ask it with `railway connect Postgres`, from the folder of this project and with the same moment as above:

```
\set since '2027-01-15T09:30:00Z'
\i scripts/since.sql
```

That writes `since-then.sql`, a file for the copy. If you go back because people were deleted by mistake, take out its first line, or they are deleted from the copy as well. Send it there with `railway connect Postgres-restored`, and then delete the file, because it says who is here:

```
\i since-then.sql
```

Now let the site use the copy, and give it backups of its own:

```sh
railway variable set 'DATABASE_URL=${{Postgres-restored.DATABASE_URL}}' --service cohere
railway postgres pitr enable --service Postgres-restored
railway postgres pitr schedule set --daily --weekly --monthly --service Postgres-restored
```

Browsers notice by themselves that the database has changed. They download a fresh copy, and send back any answers and questions of their own that the backup did not have yet. Some things nobody can make up for. Questions that you have declined or joined since then wait again, and those that you have taken down are back. Whoever has signed in since then has to do it once more.

Then bring `.railway/railway.ts` up to date. **Do not skip this**: the old file does not know the new database, so the next `railway config apply` would delete it and send the site back to the old one.

```sh
railway config pull --force --variables=managed
railway config plan     # should find nothing to do
```

If the plan wants to drop the backup schedules, add them to the file, where `Postgres-restored` mounts its volume: `{ ...postgresRestored, backupSchedules: ["DAILY", "WEEKLY", "MONTHLY"] }`.
