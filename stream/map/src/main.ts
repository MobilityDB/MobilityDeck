/**
 * MF Stream — animated map.
 *
 * Registers a geometry continuous query on the MobilityAPI tier, subscribes to
 * its Server-Sent Events position stream, and animates the moving feature over a
 * MapLibre basemap with DeckGL. The temporal logic runs in the browser via
 * MEOS.js (WebAssembly): the streamed vertices are assembled into a TGeomPoint,
 * and `positionAt` of meos.js/viewer interpolates the position at the animation clock, so the
 * dot moves smoothly between the vertices the stream delivers. A new sequence
 * starts wherever the number of the sequence in the stream changes, so over a
 * gap the feature has no position and no trail joins its two sides.
 */

import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { ScatterplotLayer, PathLayer } from '@deck.gl/layers';
import { initMeos, type TGeomPoint } from 'meos.js';
import { positionAt } from 'meos.js/viewer';
import { sequences, toTstz, trajectory, type Fix } from './sequences.ts';

const statusEl = document.getElementById('status')!;
const posEl = document.getElementById('pos')!;
const countEl = document.getElementById('count')!;

const params = new URLSearchParams(location.search);
const CID = params.get('cid') ?? 'stream_demo';
const FID = params.get('fid') ?? '1';
const INTERVAL_MS = Number(params.get('intervalMs') ?? 500);
// Optional windowed-aggregate overlay: a property aggregated over a COUNT window.
const AGG_PROP = params.get('aggProp') ?? 'speed';
const AGG = (params.get('agg') ?? 'AVG').toUpperCase();
const WSIZE = Number(params.get('window') ?? 5);

const aggLineEl = document.getElementById('aggLine')!;
const aggEl = document.getElementById('agg')!;
const aggNameEl = document.getElementById('aggName')!;
const aggPropEl = document.getElementById('aggProp')!;

// The latest window aggregate, used to colour the moving dot.
let latestAgg: number | null = null;
let aggLo = Infinity;
let aggHi = -Infinity;

// Blue → yellow → red ramp over the observed aggregate range.
function aggColor(v: number): [number, number, number] {
	if (!Number.isFinite(aggLo) || aggHi <= aggLo) return [215, 25, 28];
	const x = Math.max(0, Math.min(1, (v - aggLo) / (aggHi - aggLo)));
	const stops: Array<[number, [number, number, number]]> = [
		[0, [44, 123, 182]],
		[0.5, [255, 200, 60]],
		[1, [215, 25, 28]],
	];
	for (let i = 1; i < stops.length; i++) {
		if (x <= stops[i][0]) {
			const [x0, c0] = stops[i - 1];
			const [x1, c1] = stops[i];
			const f = (x - x0) / (x1 - x0 || 1);
			return [0, 1, 2].map(k => Math.round(c0[k] + (c1[k] - c0[k]) * f)) as [number, number, number];
		}
	}
	return stops[stops.length - 1][1];
}

// Accumulated trajectory vertices, keyed by their source timestamp so the looped
// replay does not grow the path. Each vertex carries an ordered clock in ms and
// the number of its sequence in the stream.
const seen = new Set<string>();
const verts: Fix[] = [];
// the vertices of each sequence, in timestamp order: one trail each
let paths: [number, number][][] = [];
let traj: TGeomPoint | null = null;
let startMs = 0;
let endMs = 0;

// Build the trajectory from the vertices, a new sequence wherever the number of the
// sequence changes, so the feature is absent over a gap rather than drawn across it,
// as the fleet page builds each ship.
function rebuild(): void {
	if (verts.length < 2) return;
	const seqs = sequences(verts);
	const next = trajectory(seqs);
	traj?.free();
	traj = next;
	paths = seqs.map(s => s.path);
	startMs = seqs[0].ms[0];
	endMs = seqs[seqs.length - 1].ms.at(-1)!;
}

async function main(): Promise<void> {
	statusEl.textContent = 'initialising MEOS (WebAssembly)…';
	await initMeos();

	const map = new maplibregl.Map({
		container: 'map',
		style: 'https://demotiles.maplibre.org/style.json',
		center: [12.5, 55.7],
		zoom: 11,
	});
	const overlay = new MapboxOverlay({ interleaved: true, layers: [] });
	map.addControl(overlay as unknown as maplibregl.IControl);

	statusEl.textContent = 'registering geometry query…';
	const base = `/collections/${CID}/items/${FID}/tgsequence/queries`;
	const res = await fetch(base, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ intervalMs: INTERVAL_MS }),
	});
	if (!res.ok) {
		statusEl.textContent = `query registration failed (${res.status})`;
		return;
	}
	const link = (await res.json()) as { queryId: string; channel: string };
	statusEl.textContent = `streaming ${CID}/${FID} (query ${link.queryId})`;

	let centred = false;
	const es = new EventSource(link.channel);
	es.addEventListener('instant', ev => {
		const data = JSON.parse((ev as MessageEvent).data) as {
			datetime: string;
			coordinates: [number, number];
			sequence?: number;
		};
		if (seen.has(data.datetime)) return;
		seen.add(data.datetime);
		const [lon, lat] = data.coordinates;
		// A parseable timestamp keeps the real spacing; otherwise space the
		// vertices evenly so the animation still flows.
		const parsed = Date.parse(data.datetime);
		const ms = Number.isNaN(parsed) ? verts.length * 1000 : parsed;
		verts.push({ ms, xy: [lon, lat], seq: data.sequence ?? 1 });
		countEl.textContent = String(verts.length);
		rebuild();
		if (!centred) {
			map.setCenter([lon, lat]);
			centred = true;
		}
	});
	es.onerror = () => {
		statusEl.textContent = 'stream error (is the tier running?)';
	};

	// Optional overlay: a windowed aggregate of a property, shown live and used to
	// colour the dot. Degrades silently if the property or the aggregate engine is
	// unavailable (the position animation still runs).
	void setupAggOverlay();

	// A clock loops over the trajectory's time span; MEOS interpolates the
	// position at the clock, so the dot moves smoothly between the vertices.
	const PERIOD_MS = 8000;
	function frame(t: number): void {
		if (traj && endMs > startMs) {
			const phase = (t % PERIOD_MS) / PERIOD_MS;
			const clock = startMs + phase * (endMs - startMs);
			// inside a gap the feature has no position: only its trails are drawn
			const pt = positionAt(traj, toTstz(clock));
			posEl.textContent = pt ? `${pt[0].toFixed(4)}, ${pt[1].toFixed(4)}` : 'in a gap';
			overlay.setProps({
				layers: [
					new PathLayer({
						id: 'trail',
						data: paths.filter(p => p.length >= 2).map(path => ({ path })),
						getPath: (d: { path: [number, number][] }) => d.path,
						getColor: [23, 120, 190],
						getWidth: 2,
						widthUnits: 'pixels',
					}),
					new ScatterplotLayer({
						id: 'dot',
						data: pt ? [{ position: pt }] : [],
						getPosition: (d: { position: [number, number] }) => d.position,
						getRadius: 4,
						radiusUnits: 'pixels',
						stroked: true,
						getLineColor: [255, 255, 255],
						getLineWidth: 1,
						lineWidthUnits: 'pixels',
						getFillColor: [...(latestAgg != null ? aggColor(latestAgg) : [23, 120, 190]), 230] as [number, number, number, number],
					}),
				],
			});
		}
		requestAnimationFrame(frame);
	}
	requestAnimationFrame(frame);
}

// setupAggOverlay registers a windowed-aggregate query on a property and streams
// its results into the HUD. It returns quietly if the property is absent or the
// aggregate engine is not built in (the map still animates the position).
async function setupAggOverlay(): Promise<void> {
	const res = await fetch(`/collections/${CID}/items/${FID}/tproperties/${AGG_PROP}/queries`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			aggregation: AGG,
			window: { type: 'COUNT', size: WSIZE },
			intervalMs: INTERVAL_MS,
		}),
	}).catch(() => null);
	if (!res || !res.ok) return;
	const link = (await res.json()) as { channel: string };
	aggNameEl.textContent = AGG;
	aggPropEl.textContent = AGG_PROP;
	aggLineEl.style.display = '';
	const es = new EventSource(link.channel);
	es.addEventListener('instant', ev => {
		const d = JSON.parse((ev as MessageEvent).data) as { value: number };
		latestAgg = d.value;
		aggLo = Math.min(aggLo, d.value);
		aggHi = Math.max(aggHi, d.value);
		aggEl.textContent = d.value.toFixed(2);
	});
}

main().catch(e => {
	statusEl.textContent = 'error: ' + (e as Error).message;
});
