/**
 * Bench of pair (c) of VS4: the trips in the tiles of a map, cut by space alone or by space
 * and time. bench/tiles.sql cuts them in MobilityDB, by spaceSplit or by spaceTimeSplit into
 * two hours each, and bench/serve.ts answers a tile in WKB, which MEOS decodes. The page
 * asks the tiles its map shows, draws a TripsLayer per tile, and plays the day as
 * bench/trips.html does:
 *
 *   space  every tile, holding the whole day, before the first frame
 *   time   the tiles of two hours before the first frame, then those of the next two hours
 *          while a period plays, a period leaving once its trails have faded
 *
 * The playing starts at 08:00, since few vehicles run at midnight. A frame drawn before the tiles of its period have come is counted in late_frames. The
 * result is left in window.BENCH_RESULT for bench/run.mjs.
 *
 *   /bench/tiles.html?set=ais&format=space&trips=1000&seconds=10&view=all
 */

import { Deck, WebMercatorViewport } from '@deck.gl/core';
import { TripsLayer } from '@deck.gl/geo-layers';
import { initMeos } from 'meos.js';
import type { Trip } from 'meos.js/deckgl';
import { decodeWkb } from './decode';
import { play } from './play';

const PERIOD = 7200;            // the seconds a tile of bench/tiles.sql spans
const TRAIL = 600;
const BEGIN = 8 * 3600;       // 08:00 in the day of the set

type Cut = 'space' | 'time';
type Tile = [x: number, y: number, t: number | null];

declare global {
	interface Window { BENCH_RESULT?: unknown }
}

const params = new URLSearchParams(location.search);
const set = params.get('set') ?? 'ais';
const cut = (params.get('format') ?? 'space') as Cut;
const trips = Number(params.get('trips') ?? 0);
const seconds = Number(params.get('seconds') ?? 60);
const view = params.get('view') ?? 'all';
const statusEl = document.getElementById('status')!;

// The zoom of the tiles bench/tiles.sql cuts, and the two views: the whole set, or the
// Danish straits and the centre of Brussels
const SETS: Record<string, { tiles: number; all: number; near: [number, number, number] }> = {
	ais: { tiles: 5, all: 4.5, near: [11, 55.8, 8] },
	stib: { tiles: 12, all: 11, near: [4.352, 50.847, 14] },
};

async function main() {
	if (!['space', 'time'].includes(cut)) throw new Error(`format ${cut}: space or time`);
	if (!(set in SETS)) throw new Error(`set ${set}: ais or stib`);
	if (!['all', 'near'].includes(view)) throw new Error(`view ${view}: all or near`);
	const { tiles: zoom, all, near } = SETS[set];
	await initMeos();
	const meta = await (await fetch(`/bench/${set}.json`)).json();
	const timeOrigin = meta.timeOrigin as number;
	const end = meta.timeRange[1] as number;
	const [[w, s], [e, n]] = meta.bounds as [[number, number], [number, number]];
	const [longitude, latitude, mapZoom] = view === 'near' ? near : [(w + e) / 2, (s + n) / 2, all];
	const viewState = { longitude, latitude, zoom: mapZoom, pitch: 0, bearing: 0 };
	// The seconds of the clock at which the first period starts: the clock starts at the first
	// instant of the set, the periods at the start of its day
	const start = (Math.floor(timeOrigin / 86_400_000) * 86_400_000 - timeOrigin) / 1000;

	const loadStart = performance.now();
	const list: Tile[] = await (await fetch(`/bench/${set}.tiles?cut=${cut}`)).json();
	const [west, south, east, north] = new WebMercatorViewport({
		...viewState, width: innerWidth, height: innerHeight,
	}).getBounds();
	const scale = 2 ** zoom;
	const column = (lon: number) => Math.floor((lon + 180) / 360 * scale);
	const row = (lat: number) => {
		const phi = lat * Math.PI / 180;
		return Math.floor((1 - Math.asinh(Math.tan(phi)) / Math.PI) / 2 * scale);
	};
	const shown = list.filter(([x, y]) => x >= column(west) && x <= column(east)
		&& y >= row(north) && y <= row(south));

	const loaded = new Map<number, { id: string; data: Trip[] }[]>();
	const asked = new Set<number>();
	let bytes = 0;
	let instants = 0;
	let paths = 0;
	let requests = 0;
	let failure: unknown;

	// The tiles of a period, or of the whole day (period 0) when cut by space alone
	async function load(period: number) {
		if (asked.has(period)) return;
		asked.add(period);
		const data = await Promise.all(shown
			.filter(([, , t]) => t === null || t === period)
			.map(async ([x, y, t]) => {
				const ask = new URLSearchParams({ cut, x: String(x), y: String(y), trips: String(trips) });
				if (t !== null) ask.set('t', String(t));
				const res = await fetch(`/bench/${set}.tile?${ask}`);
				if (!res.ok) throw new Error(`/bench/${set}.tile?${ask}: HTTP ${res.status}`);
				const buf = await res.arrayBuffer();
				const trip = decodeWkb(buf, timeOrigin);
				requests++;
				bytes += buf.byteLength;
				paths += trip.length;
				for (const { timestamps } of trip) instants += timestamps.length;
				return { id: `${x}/${y}/${t}`, data: trip };
			}));
		loaded.set(period, data);
	}

	const periods = 1 + Math.max(...shown.map(([, , t]) => t ?? 0));
	await load(cut === 'time' ? BEGIN / PERIOD : 0);
	const loadEnd = performance.now();
	const first = { payload_bytes: bytes, requests };
	statusEl.textContent = `${set} ${cut}: ${paths} paths, ${bytes} bytes`;

	const deck = new Deck({
		canvas: 'deck', initialViewState: viewState, controller: false, layers: [],
	});
	const left = new Set<number>();
	let late = 0;
	const layers = (clock: number) => {
		if (cut === 'time') {
			const now = Math.floor((clock - start) / PERIOD);
			const next = (now + 1) % periods;
			load(next).catch(err => { failure = err; });
			// The day ends in the period it starts with, which has left by then
			if (!loaded.has(now) && !left.has(now)) late++;
			for (const period of loaded.keys())
				if (period !== now && period !== next
					&& !(period === now - 1 && clock < start + now * PERIOD + TRAIL)) {
					loaded.delete(period);
					left.add(period);
				}
		}
		return [...loaded.values()].flat().map(({ id, data }) => new TripsLayer<Trip>({
			id,
			data,
			getPath: t => t.path as [number, number][],
			getTimestamps: t => t.timestamps,
			currentTime: clock,
			trailLength: TRAIL,
			getColor: [23, 120, 190],
			widthMinPixels: 2,
		}));
	};
	const { frames, firstFrame } = await play(deck, layers, end, seconds,
		start + BEGIN);
	if (failure) throw failure;

	window.BENCH_RESULT = {
		ok: true,
		set,
		format: cut,
		view,
		trips: trips > 0 ? Math.min(trips, meta.trips) : meta.trips,
		paths,
		instants,
		late_frames: late,
		total_bytes: bytes,
		requests,
		load: {
			fetch_start_ms: loadStart,
			// The tiles come and are decoded at once, so the fetch holds the decoding
			fetch_end_ms: loadEnd,
			parse_end_ms: loadEnd,
			first_frame_ms: firstFrame,
			...first,
		},
		frames,
	};
	deck.finalize();
	statusEl.textContent = `${set} ${cut}: ${paths} paths, ${frames.length} frames, done`;
}

main().catch(err => {
	statusEl.textContent = String(err);
	window.BENCH_RESULT = { ok: false, error: String(err) };
	console.error(err);
});
