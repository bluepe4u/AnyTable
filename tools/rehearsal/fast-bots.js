'use strict';

// Loaded into the rehearsal's server only: its bots think for a quarter of a second, not for seconds.
const { Bots } = require('../../src/bots');
const plan = Bots.prototype.plan;
Bots.prototype.plan = function (...args) { this.delay = [200, 400]; return plan.apply(this, args); };
