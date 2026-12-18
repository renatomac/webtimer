/* One timeline for the controller, direct display and Google Cast receiver. */
(() => {
    'use strict';
    const mono = () => performance.now();
    const parse = value => Date.parse(value.replace(/(\.\d{3})\d+/, '$1'));

    function project(state, now) {
        let {status, current_state, current_round, time_remaining} = state;
        if (status === 'RUNNING' && state.last_started_at) {
            const elapsed = Math.floor((now - parse(state.last_started_at)) / 1000);
            const cycle = state.duration + state.interval;
            const phaseEnd = current_state === 'WORK' ? state.duration : cycle;
            const position = (current_round - 1) * cycle + phaseEnd - time_remaining + Math.max(0, elapsed);
            if (position >= state.rounds * cycle - state.interval) {
                return {status: 'DONE', current_state: 'WORK', current_round: state.rounds, time_remaining: 0};
            }
            current_round = Math.floor(position / cycle) + 1;
            const inside = position % cycle;
            current_state = inside < state.duration ? 'WORK' : 'REST';
            time_remaining = (current_state === 'WORK' ? state.duration : cycle) - inside;
        }
        return {status, current_state, current_round, time_remaining};
    }

    class Clock {
        constructor() {
            this.samples = [];
            this.offset = null;
            this.last = -Infinity;
        }
        seed(stamp) {
            // Only for first paint, never replace a measured clock with message arrival time.
            if (this.offset !== null || !stamp) return;
            const epoch = typeof stamp === 'number' ? stamp : parse(stamp);
            if (Number.isFinite(epoch)) this.offset = epoch - mono();
        }
        sample(start, received, sent, end) {
            const rtt = end - start - (sent - received);
            if (!Number.isFinite(rtt) || sent < received || rtt < -2 || rtt > 800) return;
            const offset = (received - start + sent - end) / 2;
            this.samples = this.samples.filter(s => end - s.at < 90000).slice(-7);
            this.samples.push({at:end, offset, rtt:Math.max(0, rtt)});
            const best = [...this.samples].sort((a,b) => a.rtt - b.rtt).slice(0,3);
            // With only two samples prefer the faster one.
            this.offset = best.length < 3 ? best[0].offset : best.map(s => s.offset).sort((a,b) => a-b)[1];
            this.rtt = best[0].rtt;
            this.last = end;
        }
        now() { return this.offset === null ? Date.now() : mono() + this.offset; }
        quality() {
            if (mono() - this.last > 45000) return this.offset === null ? 'CONNECTING' : 'UNVERIFIED';
            return this.rtt <= 200 ? 'SYNCED' : 'HIGH LATENCY';
        }
        diagnostics() {
            if (!Number.isFinite(this.last)) return this.quality();
            return this.quality() + ' · RTT ' + Math.round(this.rtt) + ' ms · ' +
                Math.floor((mono() - this.last)/1000) + 's ago';
        }
    }

    async function get(url, timeout, observe) {
        const controller = new AbortController();
        const alarm = setTimeout(() => controller.abort(), timeout);
        try {
            const start = mono();
            const response = await fetch(url, {cache:'no-store', credentials:'same-origin', signal:controller.signal});
            const end = mono();
            if (!response.ok || response.redirected) throw new Error('Timer unavailable');
            const data = await response.json();
            if (observe) observe(start, parse(data.server_received_at), parse(data.server_time), end);
            return data;
        } finally { clearTimeout(alarm); }
    }

    const clock = new Clock();
    const runningTimers = new Set();

    // A positive adjustment advances only the receiver's presentation.
    function castAdvance(ms) {
        return Number.isFinite(ms) ? Math.max(-250, Math.min(250, Math.round(ms))) : 0;
    }

    // Schedule each digit from the original anchor, even after a late callback.
    // Re-read the clock on every wakeup to avoid counting a second too early.
    function ticker(getState, render, advance = () => 0) {
        let alarm;
        function refresh() {
            clearTimeout(alarm);
            runningTimers.delete(refresh);
            const state = getState();
            if (!state) return;
            const now = clock.now() + advance();
            const current = project(state, now);
            if (current.status === 'RUNNING' && state.last_started_at) {
                const elapsed = now - parse(state.last_started_at);
                const delay = 1000 - (elapsed < 0 ? elapsed : elapsed % 1000);
                if (Number.isFinite(delay)) {
                    runningTimers.add(refresh);
                    alarm = setTimeout(refresh, Math.ceil(delay));
                }
            }
            render(current);
        }
        return refresh;
    }

    function startClock(url) {
        let generation = 0;
        let alarm;
        let delta = Date.now() - mono();
        async function calibrate(reset = false) {
            clearTimeout(alarm);
            const id = ++generation;
            if (reset) {
                clock.samples = [];
                clock.last = -Infinity;
            }
            const count = clock.samples.length < 3 ? 5 : 1;
            for (let i=0; i<count && id === generation; i++) {
                try {
                    await get(url, 2500, (...times) => {
                        if (id !== generation) return;
                        const before = clock.offset;
                        clock.sample(...times);
                        if (clock.offset !== before) {
                            for (const refresh of [...runningTimers]) refresh();
                        }
                    });
                } catch { break; }
            }
            if (id === generation) alarm = setTimeout(calibrate, clock.samples.length < 3 ? 5000 : 15000);
        }
        function wake() {
            const next = Date.now() - mono();
            const jump = Math.abs(next - delta) > 500;
            delta = next;
            calibrate(jump);
        }
        window.addEventListener('online', wake);
        window.addEventListener('pageshow', e => { if (e.persisted) wake(); });
        document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
        setInterval(() => { if (Math.abs(Date.now() - mono() - delta) > 500) wake(); }, 1000);
        calibrate();
    }

    // Events only invalidate the selected timer. Coalesce invalidations during a fetch.
    function watch({id, url, auth, channelName, update, status}) {
        let busy = false, pending = false, realtime = false, alarm;
        async function refresh() {
            if (busy) { pending = true; return; }
            clearTimeout(alarm);
            busy = true;
            let failed = false;
            try {
                const state = await get(url, 8000);
                if (state.id !== id) throw new Error('Unexpected timer');
                if (!pending) update(state);
                status(realtime ? 'LIVE' : 'POLLING');
            } catch {
                failed = true;
                status('RETRYING');
            } finally {
                busy = false;
                alarm = setTimeout(refresh, pending ? 0 : realtime && !failed ? 15000 : 1000);
                pending = false;
            }
        }
        if (auth && window.Ably) {
            try {
                const client = new Ably.Realtime({authUrl:auth, authMethod:'GET'});
                const channel = client.channels.get(channelName);
                const changed = () => {
                    realtime = client.connection.state === 'connected' && channel.state === 'attached';
                    refresh();
                };
                client.connection.on(changed);
                channel.on(changed);
                channel.subscribe('update', msg => {
                    if (msg.data && msg.data.id === id) refresh();
                }).catch(() => { realtime = false; refresh(); });
                window.addEventListener('pagehide', () => client.close());
                window.addEventListener('pageshow', e => { if (e.persisted) client.connect(); });
            } catch { realtime = false; }
        }
        window.addEventListener('online', refresh);
        document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
        refresh();
        return refresh;
    }

    window.TimerSync = {Clock, clock, project, watch, startClock, ticker, castAdvance};
})();
