/**
 * The trips of a file (files/data/trips.hexwkb, written by tools/prepare_trips.mjs)
 * or, with ?cid=<collection>, the moving features of a MobilityAPI collection.
 * MEOS.js holds every trip as a temporal point, read through files/trips.ts or
 * meos.js/viewer, meos.js/deckgl turns the trips into the paths and timestamps of
 * TripsLayer on one shared clock, and MapLibre draws the map under them. The page
 * keeps no temporal logic of its own: it only moves the clock.
 */

import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { initMeos } from 'meos.js';
import { tgeompointsToTrips, type TripCollection } from 'meos.js/deckgl';
import { tripsLayer } from 'meos.js/deckgl/layer';
import { tgeompointsFromCollection } from 'meos.js/viewer';
import { pointFromHexWKB, toLonLat } from './trips';

const DATA_URL = new URL('./data/trips.hexwkb', import.meta.url).href;
const MAP_STYLE = 'https://basemaps.cartocdn.com/gl/positron-nolabels-gl-style/style.json';
const TRAIL_SECONDS = 180;

const statusEl = document.getElementById('status')!;
const clockEl = document.getElementById('clock')!;
const scrub = document.getElementById('scrub') as HTMLInputElement;
const playBtn = document.getElementById('play')!;
const speedSlider = document.getElementById('speed') as HTMLInputElement;

async function loadTrips(): Promise<TripCollection> {
	const cid = new URLSearchParams(location.search).get('cid');
	if (cid) {
		const stored = await tgeompointsFromCollection('', cid);
		return tgeompointsToTrips(stored.map(toLonLat), { timeUnit: 'seconds' });
	}
	const res = await fetch(DATA_URL);
	if (!res.ok)
		throw new Error(`${DATA_URL}: HTTP ${res.status}; run "npm run data" first`);
	const lines = (await res.text()).trim().split('\n');
	const points = lines.map(pointFromHexWKB);
	return tgeompointsToTrips(points, { timeUnit: 'seconds' });
}

function bounds(trips: TripCollection): maplibregl.LngLatBoundsLike {
	let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
	for (const trip of trips.trips)
		for (const [x, y] of trip.path) {
			w = Math.min(w, x); e = Math.max(e, x);
			s = Math.min(s, y); n = Math.max(n, y);
		}
	return [[w, s], [e, n]];
}

async function main() {
	statusEl.textContent = 'loading MEOS…';
	await initMeos();
	statusEl.textContent = 'reading trips…';
	const trips = await loadTrips();
	const [, end] = trips.timeRange;
	statusEl.textContent = `${trips.trips.length} trips`;

	const map = new maplibregl.Map({ container: 'map', style: MAP_STYLE });
	map.fitBounds(bounds(trips), { padding: 40, animate: false });
	const overlay = new MapboxOverlay({ interleaved: true, layers: [] });
	map.addControl(overlay as unknown as maplibregl.IControl);
	map.addControl(new maplibregl.NavigationControl(), 'top-right');

	let clock = 0;          // seconds from the time origin
	let playing = true;
	let last = performance.now();
	playBtn.addEventListener('click', () => {
		playing = !playing;
		playBtn.textContent = playing ? 'pause' : 'play';
	});
	scrub.addEventListener('input', () => {
		clock = (Number(scrub.value) / 1000) * end;
	});

	const frame = (now: number) => {
		if (playing)
			clock = (clock + ((now - last) / 1000) * Number(speedSlider.value)) % end;
		last = now;
		scrub.value = String(Math.round((clock / end) * 1000));
		clockEl.textContent = new Date(trips.timeOrigin + clock * 1000)
			.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
		overlay.setProps({
			layers: [tripsLayer(trips, {
				id: 'trips',
				currentTime: clock,
				trailLength: TRAIL_SECONDS,
				getColor: [23, 120, 190],
				widthMinPixels: 2,
				rounded: true,
			})],
		});
		requestAnimationFrame(frame);
	};
	requestAnimationFrame(frame);
}

main().catch(err => {
	statusEl.textContent = String(err);
	console.error(err);
});
