/**
 * Trips from vector tiles: pg_tileserv publishes the function of mvt/trips.sql, by which MobilityDB
 * cuts its trips by area and by period, and the page draws the tiles of the periods its clock is
 * in. The tiles of the next period load while a period plays, and those of the last one leave once
 * their trails have faded. MobilityDB cuts and encodes, so the page needs no MEOS.
 */

import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { MVTLayer, TripsLayer } from '@deck.gl/geo-layers';
import { tilePaths, type TileFeature, type TilePath } from './tiles';

const TILES = `${import.meta.env.VITE_TILESERV ?? 'http://localhost:7800'}/public.trips_mvt/{z}/{x}/{y}.pbf`;
const MAP_STYLE = 'https://basemaps.cartocdn.com/gl/positron-nolabels-gl-style/style.json';
const PERIOD_SECONDS = 3600;
const TRAIL_SECONDS = 180;

// The trips of files/data/trips.hexwkb: Brussels, and the days they run
const BOUNDS: maplibregl.LngLatBoundsLike = [[4.25, 50.77], [4.48, 50.92]];
const BEGIN = Date.UTC(2020, 5, 1) / 1000;
const END = Date.UTC(2020, 5, 12) / 1000;

const statusEl = document.getElementById('status')!;
const clockEl = document.getElementById('clock')!;
const scrub = document.getElementById('scrub') as HTMLInputElement;
const playBtn = document.getElementById('play')!;
const speedSlider = document.getElementById('speed') as HTMLInputElement;

/** The trips of a period, a number of PERIOD_SECONDS from BEGIN, at the clock */
function periodLayer(period: number, clock: number) {
	const start = new Date((BEGIN + period * PERIOD_SECONDS) * 1000).toISOString();
	return new MVTLayer<unknown, { currentTime: number }>({
		id: `period-${period}`,
		data: `${TILES}?start=${encodeURIComponent(start)}&seconds=${PERIOD_SECONDS}`,
		binary: false,
		// The layer draws its tiles again when one of its properties changes, so it holds the clock
		currentTime: clock,
		onTileLoad: tile => {
			tile.content = tilePaths((tile.content ?? []) as TileFeature[], BEGIN) as never;
		},
		onTileError: err => {
			statusEl.textContent = `${err.message}: is pg_tileserv running?`;
		},
		renderSubLayers: props => new TripsLayer<TilePath>(props as object, {
			id: `${props.id}-trips`,
			data: props.data as unknown as TilePath[],
			getPath: d => d.path,
			getTimestamps: d => d.timestamps,
			currentTime: clock,
			trailLength: TRAIL_SECONDS,
			getColor: [23, 120, 190],
			widthMinPixels: 2,
			capRounded: true,
			jointRounded: true,
		}),
	});
}

/** The layers of the clock: its period, the next one, and the last one until its trails fade */
function layers(clock: number) {
	const periods = Math.ceil((END - BEGIN) / PERIOD_SECONDS);
	const now = Math.floor(clock / PERIOD_SECONDS);
	const shown = [now, (now + 1) % periods];
	if (now > 0 && clock < now * PERIOD_SECONDS + TRAIL_SECONDS) shown.push(now - 1);
	return shown.map(period => periodLayer(period, clock));
}

const map = new maplibregl.Map({ container: 'map', style: MAP_STYLE });
map.fitBounds(BOUNDS, { padding: 40, animate: false });
const overlay = new MapboxOverlay({ interleaved: true, layers: [] });
map.addControl(overlay as unknown as maplibregl.IControl);
map.addControl(new maplibregl.NavigationControl(), 'top-right');

const end = END - BEGIN;
let clock = 6.5 * 3600;   // seconds from BEGIN: the morning, 08:30 in Brussels
let playing = true;
let last = performance.now();
playBtn.addEventListener('click', () => {
	playing = !playing;
	playBtn.textContent = playing ? 'pause' : 'play';
});
scrub.addEventListener('input', () => {
	clock = (Number(scrub.value) / 1000) * (end - 1);
});

function frame(now: number) {
	if (playing)
		clock = (clock + ((now - last) / 1000) * Number(speedSlider.value)) % end;
	last = now;
	scrub.value = String(Math.round((clock / end) * 1000));
	clockEl.textContent = new Date((BEGIN + clock) * 1000)
		.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
	overlay.setProps({ layers: layers(clock) });
	requestAnimationFrame(frame);
}
statusEl.textContent = `tiles of ${PERIOD_SECONDS / 60} minutes`;
requestAnimationFrame(frame);
