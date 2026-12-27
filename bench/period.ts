/**
 * Bench of pair (d) of VS4: the trips of a period, simplified, computed by MEOS.js in the
 * browser against the same computation in MobilityDB. The page first loads the first
 * `trips` trips of the `set` (all when 0) into MEOS, which the browser's way needs once.
 * Then, for each period of two hours of the day, it takes both ways to the arrays a
 * TripsLayer reads, the way that goes first alternating:
 *
 *   browser  atTstzspan and douglasPeuckerSimplify by MEOS.js on the trips it holds
 *   engine   the query of bench/serve.ts to MobilityDB, its answer fetched and decoded
 *
 * A first round over the periods warms both ways up and is left out. Out of every time, the
 * page compares the two answers of a period, and states the paths whose instants or
 * coordinates differ in any bit; it fails when one way answers more paths than the other.
 * It draws nothing: both ways feed the layer the same arrays. The result is left in
 * window.BENCH_RESULT for bench/period.mjs.
 *
 *   /bench/period.html?set=ais&trips=1000&rounds=3&tolerance=0.0001
 */

import { initMeos, TGeomPoint, TsTzSpan } from 'meos.js';
import { tgeompointToTrips, type Trip } from 'meos.js/deckgl';
import { decodeWkb, points } from './decode';

const HOUR = 3_600_000;
const HOURS = 2;

const params = new URLSearchParams(location.search);
const set = params.get('set') ?? 'ais';
const trips = Number(params.get('trips') ?? 0);
const rounds = Number(params.get('rounds') ?? 3);
const tolerance = Number(params.get('tolerance') ?? 0.0001);
const statusEl = document.getElementById('status')!;

// Whether two paths hold the same instants at the same coordinates
const same = (p: Trip, q: Trip) => p.timestamps.length === q.timestamps.length
	&& p.timestamps.every((t, k) => t === q.timestamps[k]
		&& p.path[k][0] === q.path[k][0] && p.path[k][1] === q.path[k][1]);

async function main() {
	await initMeos();
	const meta = await (await fetch(`/bench/${set}.json`)).json();
	const timeOrigin = meta.timeOrigin as number;
	const options = { timeOrigin, timeUnit: 'seconds' as const };

	const loadStart = performance.now();
	const res = await fetch(`/bench/${set}.wkb?trips=${trips}`);
	if (!res.ok) throw new Error(`/bench/${set}.wkb: HTTP ${res.status}`);
	const buf = await res.arrayBuffer();
	const loadFetched = performance.now();
	const held: TGeomPoint[] = [...points(buf)];
	const loadEnd = performance.now();

	function browser(from: string, to: string) {
		const start = performance.now();
		const period = TsTzSpan.fromText(`[${from}, ${to}]`);
		const answer: Trip[] = [];
		for (const trip of held) {
			const at = trip.atTstzspan(period);
			if (!at) continue;
			const simple = at.douglasPeuckerSimplify(tolerance, true);
			answer.push(...tgeompointToTrips(simple as TGeomPoint, options));
			simple.free();
			at.free();
		}
		period.free();
		const ms = performance.now() - start;
		// The browser's way holds the main thread from its start to its end
		return { answer, ms, main_thread_ms: ms, bytes: 0, query_ms: 0 };
	}

	async function engine(from: string, to: string) {
		const start = performance.now();
		const ask = new URLSearchParams({ trips: String(trips), from, to, tolerance: String(tolerance) });
		const res = await fetch(`/bench/${set}.period?${ask}`);
		if (!res.ok) throw new Error(`/bench/${set}.period: HTTP ${res.status} ${await res.text()}`);
		const buf = await res.arrayBuffer();
		const fetched = performance.now();
		const answer = decodeWkb(buf, timeOrigin);
		const end = performance.now();
		return {
			answer, ms: end - start, main_thread_ms: end - fetched, bytes: buf.byteLength,
			query_ms: Number(res.headers.get('X-Query-Ms')),
		};
	}

	const day = Math.floor(timeOrigin / HOUR) * HOUR;
	const periods = [];
	for (let round = 0; round <= rounds; round++)
		for (let k = 0; k < 24 / HOURS; k++) {
			const from = new Date(day + k * HOURS * HOUR).toISOString();
			const to = new Date(day + (k + 1) * HOURS * HOUR).toISOString();
			let b, e;
			if ((round + k) % 2) {
				b = browser(from, to);
				e = await engine(from, to);
			} else {
				e = await engine(from, to);
				b = browser(from, to);
			}
			if (b.answer.length !== e.answer.length)
				throw new Error(`${from}: ${b.answer.length} paths against ${e.answer.length}`);
			const different = b.answer.filter((p, i) => !same(p, e.answer[i])).length;
			statusEl.textContent = `${set}: round ${round}, ${from}`;
			if (round === 0) continue;
			periods.push({
				round, from, paths: b.answer.length, different_paths: different,
				instants: b.answer.reduce((n, t) => n + t.timestamps.length, 0),
				browser_ms: b.ms, engine_ms: e.ms, engine_query_ms: e.query_ms,
				engine_main_thread_ms: e.main_thread_ms, engine_bytes: e.bytes,
			});
		}

	window.BENCH_RESULT = {
		ok: true, set, tolerance, trips: held.length,
		load: {
			fetch_ms: loadFetched - loadStart, decode_ms: loadEnd - loadFetched,
			payload_bytes: buf.byteLength,
		},
		periods,
	};
	statusEl.textContent = `${set}: ${held.length} trips, done`;
}

main().catch(err => {
	statusEl.textContent = String(err);
	window.BENCH_RESULT = { ok: false, error: String(err) };
	console.error(err);
});
