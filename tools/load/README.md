# Measuring game room capacity

Use a quiet development machine. **Do not run this on the live server's machine while
people are playing.** This deliberately adds work until moves slow down. The server,
its database and the simulated players share the resources of this machine.

From the repository root, with the project's usual Node version and dependencies installed:

```sh
npm run build
node tools/load/run.js --rooms 5 --seconds 10
node tools/load/run.js
```

The short trial runs one step after a five-second warm-up. Give a positive multiple of
five rooms and an optional duration in whole seconds (default 60). For the full search,
omit both flags. Allow time for several one-minute measurements plus setup. Each player
needs a socket, so check the open file limit if the server runs out of descriptors.

Each step starts a fresh `server.js` bound to **127.0.0.1** on a free port. Its only
application environment variables are `HOST`, `PORT` and a temporary `DATA_DIR`. There
is no remote target option. The runner stops the children and deletes that directory
after each step, including on errors or Ctrl+C. Run this on a machine where you can
spare the CPU, memory and disk space.

## What is playing

Each game gets one room in five. Six distinct guests join each room. Each guest request
uses a different simulated 10.x.x.x address in `X-Forwarded-For`. The connections go to
loopback. Player processes use the test copy's Socket.IO client and choose moves from
their own views. They wait 0.9–2.6 seconds before each move, including retries. A rate
limit error stops the run. The host starts another game when one ends. In Poker the
host ends the session after a bust and replaces guests who cannot cover the next buy-in.

## Reading the output

- **moves/s** counts accepted and unanswered moves sent during the measured time,
  divided by its duration. The runner waits for outstanding answers at the end.
  **refused** counts game rejections and **unanswered** counts moves with no answer
  within five seconds. Each unanswered move contributes 5,000 ms. Refusals and lobby
  actions are excluded from latency and throughput. **create**, **join**, **start**
  and **restart** count setup events across the step, including initial setup.
  **idle** counts rooms without an accepted move in the measured window.
- **ack p50/p95/p99** give the time from sending a move to its acknowledgement, in
  milliseconds. p95 is the smallest time within which at least 95% were answered,
  using the five-second cap. The final columns give p95 for Mafia (`mafia`), Spy
  (`spy`), Tycoon (`mono`), Kingdoms (`cit`) and Poker (`poker`). A dash means no samples.
- **state p95** times delivery to the last of the other five players. Each room's six
  sockets see the same sequence of broadcasts from game start. The sender receives
  the move's state before its acknowledgement. The runner matches that broadcast by
  position on the other sockets, even if another player moves at nearly the same time.
  Missing deliveries and unanswered moves count as five seconds. This measures receipt
  of the Socket.IO event, with no browser rendering or remote network delay.
- **server CPU** is process CPU time over elapsed time during measurement (100% is one
  logical core). **RSS** is resident memory at the end. **player lag p95** is the
  worst player process's 95th percentile event loop delay above a 10 ms sampling interval.

## How the full run decides

After every room starts, the runner lets games warm up for 15 seconds, then measures
60 seconds of play. It starts at 400 rooms and doubles until the overall acknowledgement
p95 exceeds 200 ms. It bisects the interval in multiples of five until the gap is at
most 10% of the passing count or five rooms, whichever is larger. It runs the passing
count again on a fresh server. If that fails it searches lower. The last line gives
the confirmed count and the nearby failing count.

If player lag exceeds 20 ms at p95 (a tenth of the latency budget), the runner reports
only a lower bound from a passing step. If necessary it tries a smaller load first.
A short trial alone cannot establish capacity. Hardware, game lengths, real players,
network latency and the live server's configuration can all change the result.

Run `node --test tools/load/check.js` to check the calculations without starting a server.
