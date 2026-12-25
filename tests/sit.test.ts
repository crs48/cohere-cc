import assert from "node:assert/strict"
import { after, afterEach, before, beforeEach, describe, mock, test } from "node:test"
import { gong } from "../src/lib/gong.ts"
import { sound } from "../src/lib/settings.ts"
import {
  begin,
  endEarly,
  getUp,
  MINUTE,
  nextTime,
  partOf,
  setTime,
  sitting,
  sitWith,
  TIMES,
  timeAt,
  timeLeft,
  timeOf,
  WIDEST,
} from "../src/lib/sitting.ts"
import { undisturbed } from "../src/lib/updates.ts"

/** Something that plays a sound, and only writes down when. Its clock runs on its own, as it does in a browser. */
class Speaker {
  static all: Speaker[] = []
  /** Every gong: when it begins, and when it ends. */
  gongs: { at: number; until: number }[] = []
  currentTime = 100
  state = "running"
  destination = {}
  constructor() {
    Speaker.all.push(this)
  }
  createGain() {
    const change = () => {}
    const gain = {
      setValueAtTime: change,
      linearRampToValueAtTime: change,
      exponentialRampToValueAtTime: change,
      setTargetAtTime: change,
    }
    return { gain, connect: (to: unknown) => to, disconnect() {} }
  }
  createOscillator() {
    const it = { at: 0, until: 0 }
    const { gongs } = this
    const frequency = { value: 0 }
    return {
      frequency,
      connect: (to: unknown) => to,
      // A gong has many tones. Its lowest one stands for all of them, and that is really two.
      start: (at: number) => {
        it.at = at
        if (frequency.value < 208) gongs.push(it)
      },
      stop: (at: number) => {
        it.until = at
      },
    }
  }
  resume = async () => {
    this.state = "running"
  }
  suspend = async () => {
    this.state = "suspended"
  }
  /** What can be heard, or will be, in seconds from now. */
  heard = () =>
    this.gongs.filter(({ at, until }) => until - Math.max(at, this.currentTime) > 1).map(({ at }) => this.from(at))
  from = (at: number) => Math.round(at - this.currentTime)
}

describe("how long it is", () => {
  test("the further the circle is pulled, the longer, step by step, and only from a certain point on", () => {
    assert.equal(timeAt(0), 0)
    assert.equal(timeAt(27.9), 0)
    assert.equal(timeAt(28), 1)
    const all = Array.from({ length: WIDEST + 100 }, (_, width) => timeAt(width))
    assert.deepEqual([...new Set(all)], [0, ...TIMES])
    assert.deepEqual(
      all,
      all.toSorted((one, other) => one - other),
    )
    assert.equal(timeAt(WIDEST), 30)
  })

  test("the circle in the middle is as large as its time, and has that time when it is that large", () => {
    assert.equal(partOf(30), 1)
    for (const minutes of TIMES) assert.equal(timeOf(partOf(minutes)), minutes)
    assert.equal(timeOf(0), 1)
    assert.equal(timeOf(1.2), 30)
  })

  test("the keys go from one time to the next, and stop at both ends", () => {
    assert.equal(nextTime(10, 1), 12)
    assert.equal(nextTime(10, -1), 9)
    assert.equal(nextTime(1, -1), 1)
    assert.equal(nextTime(25, 4), 30)
  })

  test("what is left is said in minutes, and only the last one in tens of seconds", () => {
    assert.equal(timeLeft(30 * MINUTE), "30 minutes left")
    assert.equal(timeLeft(2 * MINUTE + 1), "3 minutes left")
    assert.equal(timeLeft(MINUTE), "1 minute left")
    assert.equal(timeLeft(50_001), "1 minute left")
    assert.equal(timeLeft(50_000), "50 seconds left")
    assert.equal(timeLeft(1), "10 seconds left")
    assert.equal(timeLeft(-5), "10 seconds left")
  })
})

describe("sitting with a question", () => {
  /** The one that the page has. It is made only once somebody needs it, and then it stays. */
  let speaker: Speaker
  /** What the clock on the wall says. */
  let wall = 1_000_000
  const stage = () => sitting.get()?.stage
  const pass = (ms: number) => {
    wall += ms
    speaker.currentTime += ms / 1_000
    mock.timers.tick(ms)
  }

  before(() => {
    mock.timers.enable({ apis: ["setTimeout"] })
    mock.method(Date, "now", () => wall)
    globalThis.AudioContext = Speaker as unknown as typeof AudioContext
    gong.wake()
    speaker = Speaker.all[0]!
  })
  beforeEach(() => {
    speaker.gongs = []
    sound.set(true)
  })
  afterEach(() => {
    getUp()
    // Nothing is left of it for the next one.
    pass(MINUTE)
  })
  after(() => {
    mock.timers.reset()
    mock.restoreAll()
  })

  test("a gong at the beginning, one at the end, and nothing in between", () => {
    sitWith("q")
    assert.equal(stage(), "before")
    assert.deepEqual(speaker.heard(), [])
    begin("q", 5)
    assert.equal(stage(), "during")
    assert.deepEqual(speaker.heard(), [0, 300])
    pass(5 * MINUTE - 1)
    assert.equal(stage(), "during")
    pass(1)
    assert.equal(stage(), "after")
    // It is the one that was on its way already, and not one more.
    assert.deepEqual(speaker.heard(), [0])
    assert.equal(speaker.gongs.length, 2)
  })

  test("going on begins with a gong again, and whoever sits the next time gets the same time", () => {
    begin("q", 1)
    pass(MINUTE)
    begin("q", 1)
    pass(20_000)
    assert.equal(stage(), "during")
    assert.deepEqual(speaker.heard(), [40])
    getUp()
    assert.equal(sitting.get(), null)
    assert.deepEqual(speaker.heard(), [])
    sitWith("another")
    assert.equal(sitting.get()?.minutes, 1)
    setTime(12)
    assert.deepEqual([sitting.get()?.minutes, stage()], [12, "before"])
  })

  test("whoever knows what they think goes on without a gong", () => {
    begin("q", 10)
    pass(15_000)
    endEarly()
    assert.equal(stage(), "after")
    assert.deepEqual(speaker.heard(), [])
    pass(20 * MINUTE)
    assert.equal(stage(), "after")
    assert.deepEqual(speaker.heard(), [])
  })

  test("the time cannot be changed while it runs", () => {
    begin("q", 10)
    setTime(1)
    assert.equal(sitting.get()?.minutes, 10)
  })

  test("a phone that has slept wakes up when it is over, and does not startle anybody with a late gong", () => {
    begin("q", 2)
    // All clocks but the one on the wall stood still for a while.
    wall += 10 * MINUTE
    pass(2 * MINUTE)
    assert.equal(stage(), "after")
    assert.deepEqual(speaker.heard(), [])
  })

  test("if only the sound has slept, the gong comes when it should, and once", () => {
    begin("q", 1)
    pass(MINUTE - 2_000)
    speaker.currentTime -= 30
    pass(2_000)
    assert.equal(stage(), "after")
    assert.deepEqual(speaker.heard(), [0])
  })

  test("without the sound there is no gong, and it can be turned on and off on the way", () => {
    sound.set(false)
    begin("q", 1)
    assert.deepEqual(speaker.heard(), [])
    pass(30_000)
    sound.set(true)
    assert.deepEqual(speaker.heard(), [30])
    sound.set(false)
    assert.deepEqual(speaker.heard(), [])
    pass(30_000)
    assert.equal(stage(), "after")
    assert.deepEqual(speaker.heard(), [])
  })

  test("turning the sound off silences what can still be heard", () => {
    begin("q", 1)
    speaker.currentTime += 2
    gong.hush()
    assert.deepEqual(speaker.heard(), [])
  })

  test("once the last gong has died away, the page is as quiet as before", () => {
    begin("q", 1)
    pass(MINUTE)
    assert.equal(speaker.state, "running")
    pass(9_000)
    assert.equal(speaker.state, "running")
    pass(1_000)
    assert.equal(speaker.state, "suspended")
  })

  test("a new version of the page waits until they are done", () => {
    assert.equal(undisturbed.get(), false)
    sitWith("q")
    assert.equal(undisturbed.get(), true)
    begin("q", 1)
    pass(MINUTE)
    assert.equal(undisturbed.get(), true)
    getUp()
    assert.equal(undisturbed.get(), false)
  })
})
