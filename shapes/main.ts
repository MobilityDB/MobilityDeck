/**
 * The shapes of a trip: the circle the vehicle reaches in five seconds, its
 * outline turned along its path and the H3 cell it is in, with a chart of its
 * speed whose cursor follows the clock. MEOS derives each value from the trip
 * (shapes/values.ts) and answers its shape at every frame (`shapesAt`); the
 * page moves the clock and keeps the vehicle in view.
 */

import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { initMeos, TGeomPoint } from 'meos.js';
import {
	shapesAt, tgeompointsToTrips, valueSeries, type Shape, type ValueSegment,
} from 'meos.js/deckgl';
import { shapesLayer, tripsLayer } from 'meos.js/deckgl/layer';
import { tripValues } from './values';

type Color = [number, number, number, number];

const DATA_URL = new URL('../files/data/trips.hexwkb', import.meta.url).href;
const MAP_STYLE = 'https://basemaps.cartocdn.com/gl/positron-nolabels-gl-style/style.json';
const FILL: Record<Shape['type'], Color> = {
	hexagon: [120, 130, 145, 40],
	circle: [23, 120, 190, 60],
	polygon: [200, 60, 30, 230],
};
const LINE: Record<Shape['type'], Color> = {
	hexagon: [120, 130, 145, 200],
	circle: [23, 120, 190, 200],
	polygon: [120, 30, 10, 255],
};

const statusEl = document.getElementById('status')!;
const clockEl = document.getElementById('clock')!;
const pick = document.getElementById('trip') as HTMLSelectElement;
const scrub = document.getElementById('scrub') as HTMLInputElement;
const playBtn = document.getElementById('play')!;
const speedSlider = document.getElementById('speed') as HTMLInputElement;
const chart = document.getElementById('chart') as HTMLCanvasElement;

/** The speed over the trip, faint, and bold up to the clock, as #drawChart of stream/map draws it. */
function drawSpeed(series: ValueSegment[], clock: number, end: number): void {
	const dpr = window.devicePixelRatio || 1;
	const [W, H] = [chart.clientWidth, chart.clientHeight];
	if (chart.width !== W * dpr || chart.height !== H * dpr)
		[chart.width, chart.height] = [W * dpr, H * dpr];
	const ctx = chart.getContext('2d')!;
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.clearRect(0, 0, W, H);
	const top = series.reduce((m, s) => s.values.reduce((a, v) => Math.max(a, v), m), 1);
	const x = (s: number) => 30 + (s / end) * (W - 36);
	const y = (v: number) => 8 + (1 - v / top) * (H - 16);
	ctx.fillStyle = '#555';
	ctx.font = '10px system-ui';
	ctx.fillText((top * 3.6).toFixed(0), 4, y(top) + 4);
	ctx.fillText('0', 4, y(0) + 2);
	// A speed holds until the next instant
	const curve = (until: number) => {
		ctx.beginPath();
		for (const { timestamps, values } of series)
			timestamps.forEach((s, i) => {
				if (s > until) return;
				if (i === 0) ctx.moveTo(x(s), y(values[i]));
				else ctx.lineTo(x(s), y(values[i]));
				ctx.lineTo(x(Math.min(until, timestamps[i + 1] ?? s)), y(values[i]));
			});
		ctx.stroke();
	};
	ctx.strokeStyle = 'rgba(23, 120, 190, 0.3)';
	curve(end);
	ctx.strokeStyle = 'rgb(23, 120, 190)';
	curve(clock);
	ctx.strokeStyle = 'rgb(200, 60, 30)';
	ctx.beginPath();
	ctx.moveTo(x(clock), 4);
	ctx.lineTo(x(clock), H - 4);
	ctx.stroke();
}

function load(hex: string) {
	const values = tripValues(TGeomPoint.fromHexWKB(hex));
	const trips = tgeompointsToTrips([values.trip], { timeUnit: 'seconds' });
	const series = valueSeries(values.speed, { timeUnit: 'seconds', timeOrigin: trips.timeOrigin });
	statusEl.textContent = `${values.trip.numInstants()} instants`;
	return { values, trips, series, start: values.trip.startTimestamptz() };
}

async function main() {
	statusEl.textContent = 'loading MEOS…';
	await initMeos();
	const res = await fetch(DATA_URL);
	if (!res.ok)
		throw new Error(`${DATA_URL}: HTTP ${res.status}; run "npm run data" first`);
	const lines = (await res.text()).trim().split('\n');
	lines.forEach((_line, i) => pick.add(new Option(`trip ${i + 1}`, String(i))));

	const map = new maplibregl.Map({ container: 'map', style: MAP_STYLE, zoom: 17 });
	const overlay = new MapboxOverlay({ interleaved: true, layers: [] });
	map.addControl(overlay as unknown as maplibregl.IControl);
	map.addControl(new maplibregl.NavigationControl(), 'top-right');

	let shown = load(lines[0]);
	let clock = 0;          // seconds from the start of the trip
	let playing = true;
	let last = performance.now();
	pick.addEventListener('change', () => {
		shown = load(lines[Number(pick.value)]);
		clock = 0;
	});
	playBtn.addEventListener('click', () => {
		playing = !playing;
		playBtn.textContent = playing ? 'pause' : 'play';
	});
	scrub.addEventListener('input', () => {
		clock = (Number(scrub.value) / 1000) * shown.trips.timeRange[1];
	});

	const frame = (now: number) => {
		const { values, trips, series, start } = shown;
		const [, end] = trips.timeRange;
		if (playing)
			clock = (clock + ((now - last) / 1000) * Number(speedSlider.value)) % end;
		last = now;
		scrub.value = String(Math.round((clock / end) * 1000));
		clockEl.textContent = new Date(trips.timeOrigin + clock * 1000)
			.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
		const shapes = shapesAt([values.cell, values.reach, values.outline],
			start + BigInt(Math.round(clock * 1e6)));
		for (const shape of shapes)
			if (shape.type === 'circle') map.setCenter(shape.center);
		drawSpeed(series, clock, end);
		overlay.setProps({
			layers: [
				tripsLayer(trips, {
					id: 'path', currentTime: clock, trailLength: 60,
					getColor: [23, 120, 190], widthMinPixels: 2,
				}),
				...shapesLayer(shapes, {
					id: 'shapes', stroked: true, lineWidthMinPixels: 1,
					getFillColor: d => FILL[d.type],
					getLineColor: d => LINE[d.type],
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
