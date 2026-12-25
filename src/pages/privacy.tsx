import type { ReactNode } from "react"
import { Column, Header, PageTitle, Title } from "@/components/chrome"
import { Link } from "@/lib/router"
import { useTitle } from "@/lib/title"
import { store, useSubject } from "@/sync/client"

/** Who gets to see what. Whoever changes what the site does with what it knows has to change this as well. */
export function Privacy() {
  useTitle("Privacy")
  useSubject("catalogue")
  const { contact } = store
  return (
    <>
      <Header back title={<Title>Privacy</Title>} />
      <Column>
        <div className="flex flex-col gap-7 px-5 pt-1 pb-12 lg:max-w-2xl lg:pt-9 lg:pb-16">
          <div data-rise>
            <PageTitle>Privacy</PageTitle>
            <p className="mt-1.5 text-pretty text-muted-foreground lg:mt-0">
              Cohere is a place for saying what you think in public. Here is what that means.
            </p>
          </div>
          <Part title="What others can see">
            <li>Your name, your handle and your picture, as they are on Bluesky.</li>
            <li>
              What you agree and disagree with. Whoever is signed in can read it on your page. Next to a question,
              people only see how many, and never who.
            </li>
            <li>The questions you ask, once they have been approved, with your name on them.</li>
          </Part>
          <Part title="What they can’t see">
            <li>What you’ve passed on. It only counts in the total of a question, without your name.</li>
            <li>
              How much you care. People only see something like “40% of those who agree care a lot”. That is rounded,
              and only there once ten people agree.
            </li>
            <li>What you want to revisit, when you answered, and what you’ve looked at.</li>
            <li>
              Anything of yours, if one of you has blocked the other on Bluesky. Then neither can open the other’s page.
            </li>
          </Part>
          <Part title="What we get from Bluesky">
            <li>
              Who you are and who you follow. All of that is public there. We look it up again now and then, so that it
              stays right.
            </li>
            <li>Signing in here doesn’t let us post, read your messages or change anything.</li>
          </Part>
          <Part title="What is in your browser">
            <li>
              Two cookies that keep you signed in, and a copy of the questions and of your answers. That is why the site
              is fast, and works without a connection.
            </li>
            <li>No ads and no trackers. Profile pictures come straight from Bluesky.</li>
          </Part>
          <Part title="What we can see">
            <li>
              The people who run Cohere can see everything that is stored here. That includes what you’ve passed on, how
              much you care, what you want to revisit and when you answered.
            </li>
            <li>We don’t sell it or give it to anybody.</li>
          </Part>
          <Part title="How to leave">
            <li>
              You can take back any answer, or{" "}
              <Link to="/you" className="font-medium text-foreground underline underline-offset-2">
                delete everything
              </Link>{" "}
              at once. Your answers then disappear from every total, and the questions you asked stay without your name.
            </li>
            <li>We keep backups in case something breaks. After three months at most, you’re gone from those, too.</li>
            <li>
              If your Bluesky account is deactivated, suspended, hidden by moderators or deleted, nobody can see you
              here either. It can take an hour until we notice.
            </li>
            <li>Unless it was deleted, your answers are kept for when you come back, however long that takes.</li>
            <li>
              If it was deleted, everything here is deleted as well, 30 days later. If you’re still signed in here and
              keep visiting, we wait until 30 days after your last visit.
            </li>
            {contact && (
              <li>
                If you can’t sign in any more,{" "}
                <a href={`mailto:${contact}`} className="font-medium text-foreground underline underline-offset-2">
                  write to us
                </a>
                , and we’ll delete everything.
              </li>
            )}
          </Part>
          <p data-rise className="text-sm text-pretty text-muted-foreground">
            <span>Cohere is for people who are 18 or older. It isn’t part of Bluesky.</span>
            {contact && (
              <span>
                {" Questions? Write to "}
                <a href={`mailto:${contact}`} className="wrap-anywhere underline">
                  {contact}
                </a>
                .
              </span>
            )}
          </p>
        </div>
      </Column>
    </>
  )
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section data-rise>
    <h2 className="mb-1.5 font-semibold lg:text-md">{title}</h2>
    <ul className="flex list-disc flex-col gap-1.5 pl-4.5 text-md leading-6 text-pretty text-muted-foreground marker:text-faint lg:text-sm lg:leading-5.5">
      {children}
    </ul>
  </section>
)
