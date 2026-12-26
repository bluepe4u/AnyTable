# Measuring game room capacity

Use a quiet development machine. **Do not run this on the live server's machine while
people are playing.** The test deliberately adds work until moves slow down. The server,
its database and the simulated players all compete for the resources of this machine.

From the repository root, with the project's usual Node version and dependencies installed:

```sh
npm run build
node tools/load/run.js --rooms 5 --seconds 10
node tools/load/run.js
```

The first run is a short check. The last command searches for the number of concurrent
six-player rooms where at least 95% of moves get an answer within 200 ms. The five
games get equal shares. The players use the same Socket.IO client and move choices as
the test copy, with a 0.9–2.6 second think time.

The test starts its own copy of `server.js` on **127.0.0.1** with a temporary data
directory. There is no remote target option. The result describes this local workload.
Real players, network latency and the hardware of a live server can all change it.
