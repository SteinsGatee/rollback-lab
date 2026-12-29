[![Rollback Lab](banner.svg)](https://steinsgatee.github.io/rollback-lab/?lang=en)

# Rollback Lab

**[中文 README](README.md)**

In an online versus game the other player's keys arrive late. The game guesses them to draw the next frame, then rewinds and recomputes when a guess was wrong. Here you can watch that frame by frame, or take the rollback engine for your own game: one file, no dependencies.

**[Open the page](https://steinsgatee.github.io/rollback-lab/?lang=en)** · [The engine, rollback.mjs](rollback.mjs) · [Tests](test.mjs) · [Benchmark](benchmark.mjs)

[![Frame 955 of the example match. The headline reads 1,138 wrong guesses, 340 rollbacks, and all 1,800 frames end up right. The faint ship marks where the opponent was wrongly drawn.](preview-en.png)](https://steinsgatee.github.io/rollback-lab/?lang=en)

## Start at frame 955

The example is a 30-second match at 60 frames a second. Blue on the left is local. The keys of orange on the right cross a simulated network.

1. When frame 955 was first drawn, the game guessed “strike” but the opponent pressed “right”, so the opponent was drawn 52 px off. “As first drawn” and “Corrected” show each picture on its own.
2. That key arrived 8 frames late, at frame 963. By then the guess had changed to “right + down”, so frames 955 to 962 were recomputed and the opponent moved 41 px.
3. “Go to the worst frame” jumps to frame 226, which was 87.5 px off. Orange bars show how far off the drawing was, blue bars show how many frames were rewound.
4. Switch to “No delay”: the keys and the serve stay the same, while the errors and rollbacks drop to zero. Then try “Poor”, or the other way of guessing.

“Copy link” includes every setting and the current frame, so whoever opens it sees the same experiment.

## Play a match

Guard the left side. Move with WASD, the arrow keys or by dragging on the picture. The shield returns the disc by itself. Space strikes: for 9 frames the shield is wider and the disc leaves faster, then the bar has to refill. Esc pauses. Getting the disc past the other side scores a point, and a match lasts 30 seconds.

“Finish and check” ends a match early. You can then step through it, or export it as JSON. A new match replaces the current recording, so export the ones you want to keep.

## Run it locally

There is no build step and nothing to install. Start a server, then open <http://127.0.0.1:8080/>.

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

The tests and the benchmark need Node.js 20 or later. The benchmark also accepts a recording exported from the page.

```sh
node --test test.mjs
node benchmark.mjs
node benchmark.mjs rollback-2048.json
```

## Use it in your own game

Copy [rollback.mjs](rollback.mjs). The initial state is frame 0, and each frame's keys are one unsigned 32-bit integer.

```js
import { Rollback } from './rollback.mjs'

const game = new Rollback({
  initial: { x: 0 },
  step: (prev, local, remote, frame) => ({ x: prev.x + local - remote }),
  predict: last => last
})

game.advance(1)       // frame 1, guesses remote input 0, x = 1
game.advance(1)       // frame 2, guesses 0 again, x = 2
const fix = game.receive([{ frame: 1, input: 1 }])

console.log(fix.from, fix.depth)       // 1 2
console.log(game.shown[2].x)           // 2, what was drawn at the time is kept
console.log(game.states[2].x)          // 0, frame 2 now repeats the corrected input 1
game.receive([{ frame: 2, input: 1 }]) // frame 2 was guessed right, no rollback
console.log(game.confirmed)            // 2
```

| Interface | Meaning |
| --- | --- |
| `advance(local, remote?)` | Computes one frame and returns the new state. Without a remote input it calls `predict(lastUsed, frame)`. Passing 0 means the keys are known to be released. |
| `receive([{frame, input}, …])` | Takes a batch of late inputs, rewinds once to the earliest wrong guess and recomputes up to now. Returns the correction, or `null` when nothing had to change. |
| `head` / `confirmed` | The current frame, and the last frame up to which every real input has arrived. Gaps are never skipped. |
| `states[f]` / `shown[f]` | The recomputed state, and the state as first drawn. |
| `guesses[f]` / `used[f]` / `known[f]` | The first guess, the input used by the latest computation, and the real input received. |
| `rollbacks` / `replayed` / `maxDepth` | Number of rollbacks, total frames recomputed, and the deepest rollback. |

`step` and `predict` must be pure functions: do not change the state passed in, and do not read the clock, random numbers or outside variables. Trigger sounds, achievements and saves only for confirmed frames, so that recomputing does not repeat them.

The same input for a frame may arrive more than once. Conflicting duplicates, frames out of range and invalid key values raise an error before anything is written. Pass an input that is already known for the current frame to `advance`, and queue later ones yourself.

## How the network is simulated

Every key is sent on its own. A lost packet is sent again after a timeout and can be lost again. A delivered packet then takes the one-way delay, random jitter and any extra queueing. A seed decides all of it, so every run can be repeated.

```text
timeout frames = max(2, ceil(2 × (delay + jitter) × Hz / 1000))
arrival frame  = input frame + ceil(max(0, delay + random jitter) × Hz / 1000)
                 + losses × timeout frames + extra queueing frames
```

Extra queueing holds a packet for another 3 to 9 frames with the chosen probability. A packet counts as out of order when it is older than the newest frame already received, which jitter and resends can cause as well.

The example uses 115 ms delay, ±38 ms jitter, 6% loss and 12% extra queueing, which gives a timeout of 19 frames. It sends 1,916 packets and loses 116. The packet for frame 214 is lost twice and arrives at frame 259. The match stops at frame 1,800, after which only packets already on their way are delivered, the last one at frame 1,811.

## Why the end result can be trusted

[lab.mjs](lab.mjs) keeps a second simulation without any delay. The game side sees only packets that have arrived. At the end, position, speed, cooldown, hits, score, serve, rally and disc are compared on every frame. If one of them ever differs, the first frame and field are reported, even when the final score happens to match.

The [tests](test.mjs) include 96 random scenarios in which every frame is recomputed from the start using only the inputs received so far, then compared with the engine. Another test gives two games completely opposite remote keys and requires identical pictures until the first packet arrives, which shows that the engine does not peek.

## Recordings and measurements

An exported recording holds only the network settings, the seed and both players' keys, in the format `rollback-lab/v1`. Everything else is recomputed on import. Key values add up from left 1, right 2, up 4, down 8 and strike 16.

```js
import { readFileSync } from 'node:fs'
import { run, parseTape } from './lab.mjs'

const tape = parseTape(readFileSync('rollback-2048.json', 'utf8'))
const replay = run(tape.config, tape.inputs)
console.log(replay.verified, replay.summary())
```

The same 1,800-frame match under four settings. Work is the number of frames computed divided by 1,800, without the simulation used for checking.

| Setting | Rollbacks | Recomputed | Deepest | Work | 95% of frames off by at most | Right in the end |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| No delay | 0 | 0 | 0 | 1.00× | 0 px | 1,800 |
| Far away, last key | 340 | 2,930 | 28 | 2.63× | 44.4 px | 1,800 |
| Far away, no key | 999 | 10,116 | 49 | 6.62× | 57.8 px | 1,800 |
| Poor, last key | 420 | 13,250 | 225 | 8.36× | 122.2 px | 1,800 |

“Poor” means 270 ms delay, ±150 ms jitter, 30% loss and 45% extra queueing. Changing the network never changes the keys. A new seed changes both the network and the serve. The example then gets new keys, while imported recordings and your own matches keep theirs.

## Limits

- [arena.mjs](arena.mjs) keeps its state in integers and always runs 60 steps a second. Picture quality and screen refresh rate do not affect the result.
- Opponent, network and checking all run in one page. There are no real connections, acknowledgements, congestion or disconnects. The sparring partner reacts to the game as it was 5 frames earlier.
- The engine keeps its whole history so that every frame can be reviewed, and memory grows with the number of frames. A long-running game needs to limit the history and resynchronise when an input is older than that.
- Recordings are limited to 1,800 frames and 256 KB.
