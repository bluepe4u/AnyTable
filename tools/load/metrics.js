'use strict';

// Loaded only in the disposable server process.
process.on('message', () => {
  process.send({ at: performance.now(), cpu: process.cpuUsage(), rss: process.memoryUsage.rss() });
});
process.on('disconnect', () => process.exit(1));
