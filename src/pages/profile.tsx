import { type ReactNode, useMemo, useState } from "react"
import { Avatar } from "@/components/avatar"
import { Column, Header, Title } from "@/components/chrome"
import { Nowhere } from "@/components/nowhere"
import { Percent } from "@/components/progress"
import { SkeletonRows } from "@/components/question-list"
import { QuestionRow } from "@/components/question-row"
import { SignedOut } from "@/components/signed-out"
import { Button, buttonVariants } from "@/components/ui/button"
import { useStart } from "@/lib/answering"
import { CompanionContext } from "@/lib/companion"
import { ENOUGH_TO_MATCH, match } from "@/lib/match"
import { formatCount, plural } from "@/lib/numbers"
import { firstNameOf, nameOf, relationOf } from "@/lib/people"
import { Link, usePlace } from "@/lib/router"
import { useTitle } from "@/lib/title"
import { store, useMe, useProfile, useSubject } from "@/sync/client"
import type { Profile as Known } from "../../shared/people.ts"
import type { Person } from "../../shared/protocol.ts"

/** Somebody, and what they think: how much you agree, where you do not, and what is still to be found out. */
export function Profile({ did }: { did: string }) {
  const me = useMe()
  if (!me) {
    return (
      <>
        <Header back />
        <SignedOut title="See how much you agree">
          Sign in to see what somebody thinks, and how much the two of you have in common.
        </SignedOut>
      </>
    )
  }
  return <Portrait did={did} isMe={me.did === did} />
}

function Portrait({ did, isMe }: { did: string; isMe: boolean }) {
  const { state, profile } = useProfile(did)
  useTitle(profile && nameOf(profile.person))
  if (state === "missing") {
    return (
      <Nowhere title="This person isn’t here">
        They may never have been, they may have deleted everything, or one of you may have blocked the other.
      </Nowhere>
    )
  }
  if (!profile && state !== "loading") {
    return (
      <Nowhere title={state === "limit" ? "That’s a lot of people in a short time" : "Can’t reach Cohere"}>
        {state === "limit" ? "Take a break, and look at them later." : "This will load once you’re back online."}
      </Nowhere>
    )
  }
  if (!profile) {
    return (
      <>
        <Header back />
        <SkeletonRows />
      </>
    )
  }
  return isMe ? <Yourself profile={profile} /> : <Somebody profile={profile} />
}

/** Who it is, at the top of the page. What you tapped in the list becomes the heading. */
function Head({ person, children }: { person: Person; children: ReactNode }) {
  const { did, handle } = person
  return (
    <div data-moves data-rise className="flex items-center gap-4 px-5 pt-2 pb-5 lg:pt-9">
      <Avatar person={person} className="size-16 text-xl" />
      <div className="min-w-0">
        <h1
          data-shared={`u/${did}`}
          className="max-w-max truncate text-[1.375rem] leading-7 font-semibold tracking-[-0.02em]"
        >
          {nameOf(person)}
        </h1>
        <p className="flex flex-wrap gap-x-1.5 text-sm text-muted-foreground lg:text-[0.8125rem]">
          <a
            href={`https://bsky.app/profile/${did}`}
            target="_blank"
            rel="noreferrer"
            className="wrap-anywhere hover:text-foreground"
          >
            {`@${handle}`}
          </a>
          {children}
        </p>
      </div>
    </div>
  )
}

function Somebody({ profile }: { profile: Known }) {
  useSubject("answers")
  const { person } = profile
  const name = firstNameOf(person)
  const said = useMemo(() => new Map(profile.answers), [profile])
  const relation = relationOf(profile)
  const lists = useLists(profile)
  const { key } = usePlace()
  useStart(
    key,
    useMemo(() => [...lists.differ, ...lists.open, ...lists.same], [lists]),
  )
  const both = profile.answers.filter(([id]) => store.votes.get(id)?.choice)
  const same = both.filter(([id, choice]) => store.votes.get(id)!.choice === choice).length

  return (
    <CompanionContext value={useMemo(() => ({ name, said }), [name, said])}>
      <Header back title={<Title>{nameOf(person)}</Title>} />
      <Column className="pb-10 lg:pb-16">
        <Head person={person}>{relation && <span>{`· ${relation}`}</span>}</Head>
        <Match both={both.length} same={same} name={name} answered={profile.answers.length} />
        <Questions title="Where you differ" ids={lists.differ} />
        <Questions
          title={`What else ${name} has answered`}
          hint={`Answer, and you’ll see what ${name} says.`}
          ids={lists.open}
        />
        <Questions title="Where you agree" ids={lists.same} />
      </Column>
    </CompanionContext>
  )
}

function Match({ both, same, name, answered }: { both: number; same: number; name: string; answered: number }) {
  const value = match(both, same)
  const missing = ENOUGH_TO_MATCH - both
  if (answered === 0) return <Words>{`${name} hasn’t agreed or disagreed with anything yet.`}</Words>
  if (value === null) {
    const has = both === 0 ? "You have nothing in common yet" : `You have ${plural(both, "question")} in common so far`
    return <Words>{`${has}. After ${missing} more, you’ll see how well you match.`}</Words>
  }
  return (
    <div data-moves data-rise className="px-5 pb-6 lg:flex lg:items-center lg:gap-7">
      <p className="text-[3.5rem] leading-none font-semibold tracking-[-0.045em] lg:text-[4rem]">
        <Percent value={value} />
      </p>
      <p className="mt-2.5 max-w-md text-pretty text-muted-foreground lg:mt-1.5 lg:text-sm">
        {`match. Of ${formatCount(both)} questions where both of you took a side, you’re on the same one in ${formatCount(same)}. The more you both answer, the surer it gets.`}
      </p>
    </div>
  )
}
const Words = ({ children }: { children: string }) => (
  <p data-moves data-rise className="max-w-xl px-5 pb-6 text-pretty text-muted-foreground lg:text-sm">
    {children}
  </p>
)

/** Your own page, the way everybody else gets to see it. */
function Yourself({ profile }: { profile: Known }) {
  const { person, answers } = profile
  const ids = useMemo(() => byAnswers(answers.map(([id]) => id)), [answers])
  const { key } = usePlace()
  useStart(key, ids)
  return (
    <>
      <Header back title={<Title>{nameOf(person)}</Title>} />
      <Column className="pb-10 lg:pb-16">
        <Head person={person}>
          <span>· You</span>
        </Head>
        <div data-moves data-rise className="px-5 pb-6">
          <p className="mb-3.5 max-w-xl text-pretty text-muted-foreground lg:text-sm">
            This is what others see of you, along with how well they match with you. What you have passed on isn’t here.
          </p>
          <Link to="/you" className={buttonVariants({ size: "lg", variant: "outline" })}>
            Back to your page
          </Link>
        </div>
        <Questions title="What you’ve said" ids={ids} />
      </Column>
    </>
  )
}

/** The questions people answer most come first: those are the ones you will have in common with others as well. */
const byAnswers = (ids: string[]): string[] =>
  ids.filter((id) => store.question(id)).sort((a, b) => store.view(b).total - store.view(a).total)

interface Lists {
  differ: string[]
  open: string[]
  same: string[]
}

/** Put together once. A question must not jump from one list to another while you answer it. */
function useLists(profile: Known): Lists {
  const [made, setMade] = useState<{ of: Known; lists: Lists }>()
  if (made?.of === profile) return made.lists
  const lists: Lists = { differ: [], open: [], same: [] }
  const said = new Map(profile.answers)
  const passed: string[] = []
  for (const id of byAnswers([...said.keys()])) {
    const mine = store.votes.get(id)?.choice ?? null
    if (mine === null) lists.open.push(id)
    else if (mine === 0) passed.push(id)
    else lists[mine === said.get(id) ? "same" : "differ"].push(id)
  }
  // There is nothing to compare, and nothing left to find out either.
  lists.open.push(...passed)
  setMade({ of: profile, lists })
  return lists
}

const AT_FIRST = 8

function Questions({ title, hint, ids }: { title: string; hint?: string; ids: string[] }) {
  const [all, setAll] = useState(false)
  if (ids.length === 0) return null
  const shown = all ? ids : ids.slice(0, AT_FIRST)
  return (
    <section className="pb-2">
      <h2 data-moves data-rise className="section-title border-t">
        <span>{title}</span>
        <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">{formatCount(ids.length)}</span>
      </h2>
      {hint && (
        <p data-moves data-rise className="px-5 pb-2 text-sm text-pretty text-muted-foreground lg:text-[0.8125rem]">
          {hint}
        </p>
      )}
      <ol className="question-list">
        {shown.map((id) => (
          <QuestionRow key={id} id={id} />
        ))}
      </ol>
      {shown.length < ids.length && (
        <div data-moves data-rise className="flex justify-center pt-2 pb-5">
          <Button variant="outline" size="lg" onClick={() => setAll(true)}>
            {`Show all ${formatCount(ids.length)}`}
          </Button>
        </div>
      )}
    </section>
  )
}
