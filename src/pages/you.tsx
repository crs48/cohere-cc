import { ChevronRight } from "lucide-react"
import { type ReactNode, useId, useState } from "react"
import { Avatar } from "@/components/avatar"
import { Bookmark } from "@/components/caring"
import { Column, Header, PageTitle, Title } from "@/components/chrome"
import { Confirm } from "@/components/confirm"
import { FromBefore } from "@/components/from-before"
import { Meter, Percent } from "@/components/progress"
import { QuestionRow } from "@/components/question-row"
import { SignedOut } from "@/components/signed-out"
import { ToReview } from "@/components/to-review"
import { Button, buttonVariants } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { childrenOf } from "@/lib/arrange"
import { leave } from "@/lib/leave"
import { formatCount, percent, plural, shareOf } from "@/lib/numbers"
import { nameOf, pageOf } from "@/lib/people"
import { Link } from "@/lib/router"
import { autoAdvance } from "@/lib/settings"
import { useSignal } from "@/lib/signal"
import { lastHandle } from "@/lib/signin"
import { PATTERN, type Summary, summarize } from "@/lib/summary"
import { useTitle } from "@/lib/title"
import { engine, store, useMe, useSubject } from "@/sync/client"
import type { Me } from "../../shared/protocol.ts"

/** How you compare with everybody else. */
export function You() {
  useSubject("catalogue")
  useSubject("answers")
  useSubject("tallies")
  useTitle("You")
  const me = useMe()
  const summary = summarize(store)
  const { all } = summary
  // Chosen once. A question must not disappear from under your finger when you change your mind.
  const [apart, setApart] = useState<string[]>([])
  if (apart.length === 0 && summary.apart.length > 0) setApart(summary.apart.slice(0, 5).map(({ id }) => id))

  if (!me) {
    return (
      <>
        <Header title={<Title>You</Title>} />
        <Column className="pb-8 lg:pt-9 lg:pb-16">
          <ToReview />
          <FromBefore />
          <SignedOut title="See where you stand">
            Sign in and answer a few questions. This page then shows where you agree with most people, and where you
            stand apart.
          </SignedOut>
        </Column>
      </>
    )
  }
  return (
    <>
      <Header title={<Title>You</Title>} />
      <Column className="pb-8 lg:pt-9 lg:pb-16">
        <div data-rise className="px-5 pt-1">
          <PageTitle>You</PageTitle>
        </div>
        <PublicPage me={me} />
        <ToReview />
        <FromBefore />
        {all.answered === 0 ? (
          <div data-rise className="px-5 py-6 lg:pt-0">
            <p className="mb-5 max-w-xl text-base text-pretty text-muted-foreground">
              Answer a few questions and this page will show where you stand with everybody else, and where you stand
              apart.
            </p>
            <Link to="/" className={buttonVariants({ size: "main" })}>
              Start answering
            </Link>
          </div>
        ) : (
          <Standing summary={summary} />
        )}
        {all.answered > 0 && <ByArea summary={summary} />}
        {apart.length > 0 && (
          <Section title="Where you stand apart">
            <ol className="question-list">
              {apart.map((id) => (
                <QuestionRow key={id} id={id} />
              ))}
            </ol>
          </Section>
        )}
        <Section title="Settings">
          <Card>
            <AdvanceSetting />
          </Card>
        </Section>
        <Section title="Your account">
          <Card>
            <p className="text-sm text-pretty text-muted-foreground lg:text-2sm">
              Your answers and the questions you ask are public, with your name on them. When you pass, it is only
              counted, and so is how much you care.{" "}
              <Link to="/privacy" className="font-medium text-foreground underline underline-offset-2">
                Who sees what
              </Link>
            </p>
            <div className="mt-3.5 flex flex-wrap gap-2">
              <SignOut />
              <DeleteEverything />
            </div>
          </Card>
        </Section>
      </Column>
    </>
  )
}

/** You, as others see you, and the way to what they see. */
const PublicPage = ({ me }: { me: Me }) => (
  <Link
    to={pageOf(me.did)}
    data-rise
    className="mx-5 mt-3 mb-1 flex items-center gap-3.5 rounded-xl p-3.5 shadow-(--raised-edge) outline-none hover:bg-raised-hover focus-visible:ring-2 focus-visible:ring-ring-soft lg:mt-0 lg:mb-7"
  >
    <Avatar person={me} className="size-11" />
    <span className="min-w-0 flex-1">
      <span data-shared={`u/${me.did}`} className="block max-w-max truncate font-medium lg:text-sm">
        {nameOf(me)}
      </span>
      <span className="block truncate text-2sm text-muted-foreground">{`@${me.handle} · Public page`}</span>
    </span>
    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
  </Link>
)

function Standing({ summary: { all } }: { summary: Summary }) {
  return (
    <div data-rise className="px-5 pt-4 pb-6 lg:pt-0">
      {all.compared >= PATTERN ? (
        <div className="lg:flex lg:items-center lg:gap-7">
          <p className="text-[3.5rem] leading-none font-semibold tracking-[-0.045em] lg:text-[4rem]">
            <Percent value={shareOf(all.withMajority / all.compared)} />
          </p>
          <p className="mt-2.5 max-w-lg text-base text-pretty text-muted-foreground lg:mt-1.5">
            {`of the time, you take the same side as most people. That’s ${formatCount(all.withMajority)} of the ${plural(all.compared, "question")} where you took a side and enough others did too.`}
          </p>
        </div>
      ) : (
        <p className="text-base text-pretty text-muted-foreground">
          {`You have answered ${plural(all.answered, "question")}. Once a few more people have answered the same ones, you will see how you compare.`}
        </p>
      )}
      {/* What the bar is about comes first, or it would seem to belong to the percentage. */}
      <p className="mt-8 mb-2 flex flex-wrap justify-between gap-x-4 text-2sm text-muted-foreground tabular-nums lg:max-w-2xl">
        <span className="font-medium text-foreground">{`${formatCount(all.answered)} answered`}</span>
        <span>{`${formatCount(all.questions - all.answered)} to go`}</span>
      </p>
      <Meter part={all.answered / Math.max(1, all.questions)} delay={0.1} className="h-1.5 lg:max-w-2xl" />
      <ToRevisit />
    </div>
  )
}

/** Only for you, and only if there are any. */
function ToRevisit() {
  const count = [...store.votes.values()].filter((vote) => vote.choice !== null && vote.revisit).length
  if (count === 0) return null
  return (
    <Link
      to="/?show=revisit"
      className="-mx-3 mt-4 -mb-2 flex min-h-11 w-fit items-center gap-2 rounded-xl px-3 text-sm font-medium outline-none hover:bg-lens focus-visible:ring-2 focus-visible:ring-ring-soft active:bg-lens lg:min-h-9 lg:rounded-lg lg:text-2sm"
    >
      <Bookmark filled />
      <span>{`${plural(count, "question")} to revisit`}</span>
      <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
    </Link>
  )
}

function ByArea({ summary: { byTopic } }: { summary: Summary }) {
  const areas = childrenOf(store.topics, null).flatMap((area) => {
    const sum = byTopic.get(area.id)
    return sum && sum.compared >= PATTERN ? [{ ...area, share: sum.withMajority / sum.compared }] : []
  })
  if (areas.length < 2) return null
  areas.sort((a, b) => b.share - a.share)
  return (
    <Section title="On the same side as most people">
      <ul className="px-2 py-1 lg:grid lg:grid-cols-2 lg:gap-x-4">
        {areas.map(({ id, name, share }, i) => (
          <li key={id}>
            <Link
              to={`/t/${id}?show=answered`}
              className="flex min-h-11 items-center gap-3 rounded-xl px-3 text-md outline-none hover:bg-lens focus-visible:ring-2 focus-visible:ring-ring-soft active:bg-lens lg:min-h-9 lg:rounded-lg lg:text-2sm"
            >
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <Meter part={share} delay={0.1 + i * 0.02} className="w-24 sm:w-40 lg:w-28" />
              <span className="min-w-11 text-right font-medium whitespace-nowrap tabular-nums">
                {percent(shareOf(share))}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  )
}

function AdvanceSetting() {
  const on = useSignal(autoAdvance)
  const id = useId()
  return (
    <div className="flex items-center gap-4">
      <label htmlFor={id} className="flex-1">
        <span className="block text-md font-medium lg:text-2sm">Move on after each answer</span>
        <span className="mt-0.5 block text-sm text-pretty text-muted-foreground lg:text-2sm">
          The next question opens by itself. Turn this off to stay on the one you’ve answered.
        </span>
      </label>
      <Switch id={id} checked={on} onCheckedChange={(checked) => autoAdvance.set(checked)} />
    </div>
  )
}

const ACTION = "h-auto min-h-11 max-w-full whitespace-normal lg:min-h-8 lg:text-2sm"

function SignOut() {
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true)
    await leave()
    setBusy(false)
  }
  return (
    <Button variant="outline" size="lg" className={ACTION} disabled={busy} onClick={go}>
      {busy ? "Signing out…" : "Sign out"}
    </Button>
  )
}

function DeleteEverything() {
  const forget = async () => {
    await engine.forget()
    lastHandle.set(null)
    // Going back would show this page as it was, with all the answers still on it.
    addEventListener("pageshow", () => location.reload())
    location.assign("/")
  }
  return (
    <Confirm
      trigger={
        <Button variant="destructive" size="lg" className={ACTION}>
          Delete everything
        </Button>
      }
      title="Delete everything?"
      cancel="Keep it"
      action="Delete"
      doing="Deleting…"
      isDestructive
      onConfirm={forget}
    >
      Your account and your answers disappear, from here and from everybody’s totals. This can’t be undone. The
      questions you asked stay, without your name.
    </Confirm>
  )
}

const Card = ({ children }: { children: ReactNode }) => (
  <div className="mx-5 mt-1.5 mb-4 rounded-xl p-4 shadow-(--raised-edge)">{children}</div>
)

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section data-rise>
      <h2 className="section-title">{title}</h2>
      {children}
    </section>
  )
}
