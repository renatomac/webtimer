const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('./static/timerapp/timer_sync.js');
const {Clock, project} = window.TimerSync;
const start = Date.UTC(2026, 0, 1);
const state = {status:'RUNNING', last_started_at:new Date(start).toISOString(),
    current_round:1, current_state:'WORK', duration:10, time_remaining:10, rounds:3, interval:5};

test('phase boundaries, missed ticks and no trailing rest', () => {
    for (const [ms, phase, round, remaining] of [[9999,'WORK',1,1],[10000,'REST',1,5],
        [15000,'WORK',2,10],[35000,'WORK',3,5],[40000,'WORK',3,0]]) {
        const s = project(state,start + ms);
        assert.deepEqual([s.current_state, s.current_round, s.time_remaining], [phase, round, remaining]);
        assert.equal(s.status, ms === 40000 ? 'DONE' : 'RUNNING');
    }
    assert.equal(project({...state,interval:0}, start + 10000).current_round, 2);
    assert.equal(project({...state,status:'PAUSED'}, start + 999999).time_remaining, 10);
});

test('an incoming rest snapshot or resumed phase projects the same timeline', () => {
    const rest = {...state,current_state:'REST',time_remaining:5,last_started_at:new Date(start+10000).toISOString()};
    const resumed = {...state,time_remaining:6,last_started_at:new Date(start+4000).toISOString()};
    for(let ms=10000; ms<=42000; ms+=10) {
        assert.deepEqual(project(state,start+ms),project(rest,start+ms));
        assert.deepEqual(project(state,start+ms),project(resumed,start+ms));
    }
});

test('exclude server processing, reject long delays and resist asymmetric jitter', () => {
    const clock = new Clock();
    let t = 0;
    for (const [up, down] of [[40,40],[30,30],[20,20],[5,65],[40,2040],[2040,40]]) {
        clock.sample(t, start+t+up, start+t+up+3000, t+up+3000+down);
        t += 6000;
        assert.equal(clock.offset, start);
    }
    clock.seed(start-10000);
    assert.equal(clock.offset, start);
    assert.equal(clock.samples.length, 4);
    clock.sample(150000, start+150080, start+150080, 150080);
    assert.equal(clock.samples.length, 1);
});

test('ticker aligns to the original timestamp, catches up and stops on pause', t => {
    const {clock, ticker, castAdvance} = window.TimerSync;
    let now = start + 724.1;
    let delay, frame, offset = 0;
    const snapshot = {...state};
    t.mock.method(clock, 'now', () => now);
    t.mock.method(global, 'setTimeout', (_, ms) => { delay = ms; return 1; });
    t.mock.method(global, 'clearTimeout', () => { delay = null; });
    const refresh = ticker(() => snapshot, current => { frame = current; }, () => castAdvance(offset));
    refresh();
    assert.equal(delay, 276);
    now = start + 2033;
    refresh();
    assert.equal(frame.time_remaining, 8);
    assert.equal(delay, 967);
    now = start + 9970;
    offset = 40;
    refresh();
    assert.equal(frame.current_state, 'REST');
    assert.equal(delay, 990);
    offset = -30;
    refresh();
    assert.equal(frame.current_state, 'WORK');
    assert.equal(delay, 60);
    snapshot.status = 'PAUSED';
    refresh();
    assert.equal(delay, null);
    assert.equal(frame.time_remaining, state.time_remaining);
    assert.equal(castAdvance(Infinity), 0);
    assert.equal(castAdvance(350), 250);
    assert.equal(castAdvance(-350), -250);
});
