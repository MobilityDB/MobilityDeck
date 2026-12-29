/**
 * Stored and live trips on one clock. The stored trips of a collection of
 * MobilityAPI are read through OGC API - Moving Features, Part 1, by
 * `tgeompointsFromCollection` of meos.js/viewer; the live ones arrive as the
 * events of a continuous query over a collection. MEOS.js holds both as
 * temporal points, so the same layer draws both, and the slider passes from the
 * ones to the others (live/clock.ts). A feature of the stream without a position
 * at the clock is drawn hollow at the last one received, and the watermark tells
 * up to when the stream is complete.
 *
 *   ?stored=<collection>&live=<collection>&sample=<seconds>&speed=<factor>&intervalMs=<ms>
 */

import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { ScatterplotLayer } from '@deck.gl/layers';
import { initMeos } from 'meos.js';
import { tgeompointsToTrips, type TripCollection } from 'meos.js/deckgl';
import { tripsLayer } from 'meos.js/deckgl/layer';
import { tgeompointsFromCollection } from 'meos.js/viewer';
import { Clock } from './clock';
import { LiveTrips, type Head, type PositionEvent } from './stream';

const MAP_STYLE = 'https://basemaps.cartocdn.com/gl/positron-nolabels-gl-style/style.json';
const STORED_COLOR: [number, number, number] = [23, 120, 190];
const LIVE_COLOR: [number, number, number] = [214, 96, 20];
const TRAIL_SECONDS = 600;
// how often the live trips whose positions arrived are built again
const REBUILD_MS = 500;

const params = new URLSearchParams(location.search);
const STORED = params.get('stored') ?? 'ships';
const LIVE = params.get('live') ?? STORED;
const SAMPLE = Number(params.get('sample') ?? 0);
const SPEED = Number(params.get('speed') ?? 60);
const INTERVAL_MS = Number(params.get('intervalMs') ?? 200);

const element = (id: string) => document.getElementById(id)!;
const statusEl = element('status');
const clockEl = element('clock');
const partEl = element('part');
const watermarkEl = element('watermark');
const seamEl = element('seam');
const playBtn = element('play');
const scrub = element('scrub') as HTMLInputElement;
const speedSlider = element('speed') as HTMLInputElement;

const text = (ms: number | null): string => (ms === null || Number.isNaN(ms) ? '—'
	: new Date(ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC'));

/**
 * The stored trips as the layer draws them, or null when the collection holds none.
 * The collection answers in its own coordinate system, and MEOS.js transforms the
 * trips to the longitudes and latitudes of the map and of the stream.
 */
async function storedTrips(): Promise<TripCollection | null> {
	const stored = await tgeompointsFromCollection('', STORED);
	if (stored.length === 0) return null;
	const points = stored.map(p => p.transform(4326));
	const trips = tgeompointsToTrips(points, { timeUnit: 'seconds' });
	for (const p of [...stored, ...points]) p.free();
	return trips;
}

/** Register the query over the live collection and hand each of its events on */
async function subscribe(take: (event: PositionEvent) => void): Promise<void> {
	const base = `/collections/${encodeURIComponent(LIVE)}/tgsequence/queries`;
	const res = await fetch(base, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ intervalMs: INTERVAL_MS, sample: SAMPLE, speed: SPEED }),
	});
	if (!res.ok) throw new Error(`collection "${LIVE}" cannot be streamed: HTTP ${res.status}`);
	const query = await res.json() as { queryId: string; channel: string };
	window.addEventListener('pagehide', () => {
		void fetch(`${base}/${query.queryId}`, { method: 'DELETE', keepalive: true });
	});
	const events = new EventSource(query.channel);
	events.addEventListener('instant', ev => take(JSON.parse((ev as MessageEvent).data)));
	events.onerror = () => { statusEl.textContent = 'stream error (is MobilityAPI running?)'; };
}

async function main() {
	statusEl.textContent = 'loading MEOS…';
	await initMeos();
	const map = new maplibregl.Map({ container: 'map', style: MAP_STYLE, center: [11, 56], zoom: 5 });
	const overlay = new MapboxOverlay({
		interleaved: true,
		layers: [],
		getTooltip: ({ object }) => {
			const head = object as Head | undefined;
			if (!head?.id) return null;
			return head.known ? `${head.id}\n${text(clock.now)}`
				: `${head.id}\nlast position ${text(head.since)}\nwatermark ${text(clock.watermark)}`;
		},
	});
	map.addControl(overlay as unknown as maplibregl.IControl);
	map.addControl(new maplibregl.NavigationControl(), 'top-right');

	statusEl.textContent = `reading the trips of "${STORED}"…`;
	const stored = await storedTrips();
	const clock = new Clock(stored &&
		[stored.timeOrigin, stored.timeOrigin + stored.timeRange[1] * 1000]);
	const live = new LiveTrips();
	let liveTrips: TripCollection | null = null;

	const bounds = new maplibregl.LngLatBounds();
	/** Show every trip, those given among them */
	const show = (trips: TripCollection | null, animate: boolean) => {
		for (const trip of trips?.trips ?? [])
			for (const position of trip.path) bounds.extend(position);
		if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 40, maxZoom: 14, animate });
	};
	show(stored, false);

	await subscribe(event => {
		const { time, watermark } = live.take(event);
		clock.arrive(time, watermark);
	});
	setInterval(() => {
		if (!live.rebuild()) return;
		const first = liveTrips === null;
		liveTrips = tgeompointsToTrips(live.points(), { timeUnit: 'seconds' });
		statusEl.textContent = `${stored?.trips.length ?? 0} stored trips, ${live.size} live`;
		if (first) show(liveTrips, false);
	}, REBUILD_MS);

	let playing = true;
	let last = performance.now();
	speedSlider.value = String(SPEED);
	playBtn.addEventListener('click', () => {
		playing = !playing;
		playBtn.textContent = playing ? 'pause' : 'play';
	});
	element('follow').addEventListener('click', () => {
		clock.seek(1);
		show(liveTrips, true);
	});
	scrub.addEventListener('input', () => clock.seek(Number(scrub.value) / 1000));

	const trails = (id: string, trips: TripCollection, color: [number, number, number]) =>
		tripsLayer(trips, {
			id,
			currentTime: (clock.now - trips.timeOrigin) / 1000,
			trailLength: TRAIL_SECONDS,
			getColor: color,
			widthMinPixels: 2,
			rounded: true,
		});

	const frame = (now: number) => {
		if (playing) clock.advance((now - last) * Number(speedSlider.value));
		last = now;
		scrub.value = String(clock.fraction * 1000);
		clockEl.textContent = text(clock.now);
		partEl.textContent = clock.live ? 'live' : 'stored';
		watermarkEl.textContent = text(clock.watermark);
		const seam = `${clock.seam * 100}%`;
		seamEl.style.background = `linear-gradient(to right, rgb(${STORED_COLOR}) ${seam}, rgb(${LIVE_COLOR}) ${seam})`;
		overlay.setProps({
			layers: [
				...(stored ? [trails('stored', stored, STORED_COLOR)] : []),
				...(liveTrips && clock.live ? [trails('live', liveTrips, LIVE_COLOR)] : []),
				new ScatterplotLayer<Head>({
					id: 'heads',
					data: clock.live ? live.headsAt(clock.now) : [],
					pickable: true,
					stroked: true,
					getPosition: d => d.position,
					getFillColor: d => [...LIVE_COLOR, d.known ? 255 : 0],
					getLineColor: LIVE_COLOR,
					getRadius: 5,
					radiusUnits: 'pixels',
					lineWidthUnits: 'pixels',
					getLineWidth: 2,
				}),
			],
		});
		requestAnimationFrame(frame);
	};
	requestAnimationFrame(frame);
}

main().catch(err => {
	statusEl.textContent = String(err);
	console.error(err);
});
