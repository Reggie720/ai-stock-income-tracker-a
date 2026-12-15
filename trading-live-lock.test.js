import test from 'node:test';
import assert from 'node:assert/strict';
import {liveExecutionEnabled} from './trading-live-lock.js';
test('live execution stays locked unless the exact enable switch is true',()=>{
 assert.equal(liveExecutionEnabled({}),false);
 assert.equal(liveExecutionEnabled({TRADING_LIVE_ENABLED:'false'}),false);
 assert.equal(liveExecutionEnabled({TRADING_LIVE_ENABLED:'TRUE'}),false);
 assert.equal(liveExecutionEnabled({TRADING_LIVE_ENABLED:'true'}),true);
});
