/**
 * Bench of pair (a) of VS4: TripsLayer fed GeoJSON against TripsLayer fed typed arrays,
 * on the AIS trips that bench/serve.ts serves. The page reads the first `trips` trips
 * (all when 0) in the `format` asked (geojson or arrays), draws them on a deck.gl canvas
 * with no basemap, so no tile enters the times, and plays the day for `seconds` seconds
 * of wall clock after its first frame, so a form slow to its first frame has as many. It measures as the bench of MOVE measures its player: the fetch, the
 * parse into what the layer reads, the end of the first frame, and for every frame the
 * time of the frame function (frame_cpu_ms: the layer of that time and its synchronous redraw)
 * and the time since the start of the frame before (frame_interval_ms). The result is
 * left in window.BENCH_RESULT for bench/run.mjs.
 *
 *   /bench/trips.html?format=geojson&trips=1000&seconds=60
 */

import { Deck, type MapViewState } from '@deck.gl/core';
import { TripsLayer } from '@deck.gl/geo-layers';

type Format = 'geojson' | 'arrays';

interface Feature {
	geometry: { coordinates: [number, number][] };
	properties: { timestamps: number[] };
}

interface Arrays {
	length: number;
	startIndices: Uint32Array;
	attributes: {
		getPath: { value: Float64Array; size: 2 };
		getTimestamps: { value: Float32Array; size: 1 };
	};
}

interface Frame {
	frame_cpu_ms: number;
	frame_interval_ms: number;
}

declare global {
	interface Window { BENCH_RESULT?: unknown }
}

const params = new URLSearchParams(location.search);
const format = (params.get('format') ?? 'geojson') as Format;
const trips = Number(params.get('trips') ?? 0);
const seconds = Number(params.get('seconds') ?? 60);
const statusEl = document.getElementById('status')!;

// The typed arrays of /bench/ais.arrays, as bench/serve.ts lays them out
function readArrays(buf: ArrayBuffer): Arrays {
	const [n, k] = new Uint32Array(buf, 0, 2);
	const path = new Float64Array(buf, 16, 2 * k);
	const time = new Float32Array(buf, 16 + 16 * k, k);
	const startIndices = new Uint32Array(buf, 16 + 20 * k, n + 1);
	return {
		length: n,
		startIndices,
		attributes: {
			getPath: { value: path, size: 2 },
			getTimestamps: { value: time, size: 1 },
		},
	};
}

// The accessors stay the same objects every frame, so deck.gl keeps the attributes it
// built at the first frame
const geojsonProps = {
	getPath: (f: Feature) => f.geometry.coordinates,
	getTimestamps: (f: Feature) => f.properties.timestamps,
};
const arraysProps = { _pathType: 'open' as const };

// Deck.setProps keeps the layers for the next tick of deck.gl's own loop, which updates
// them and redraws; the frame function updates them itself, through the layer manager
// that tick calls, so its time spans the update and the draw of the frame, as the time
// of MOVE's player spans its setData. The tick that follows finds nothing to do.
function applyLayers(deck: Deck) {
	(deck as unknown as { layerManager: { updateLayers(): void } | null })
		.layerManager?.updateLayers();
}

async function main() {
	if (format !== 'geojson' && format !== 'arrays')
		throw new Error(`format ${format}: geojson or arrays`);
	const meta = await (await fetch('/bench/ais.json')).json();
	const [[w, s], [e, n]] = meta.bounds as [[number, number], [number, number]];
	const end = meta.timeRange[1] as number;

	const fetchStart = performance.now();
	const res = await fetch(`/bench/ais.${format}?trips=${trips}`);
	if (!res.ok) throw new Error(`/bench/ais.${format}: HTTP ${res.status}`);
	let data: Feature[] | Arrays;
	let bytes: number;
	let parseEnd: number;
	let fetchEnd: number;
	let count: number;
	if (format === 'geojson') {
		const text = await res.text();
		fetchEnd = performance.now();
		bytes = text.length;
		data = (JSON.parse(text) as { features: Feature[] }).features;
		parseEnd = performance.now();
		count = data.length;
	} else {
		const buf = await res.arrayBuffer();
		fetchEnd = performance.now();
		bytes = buf.byteLength;
		data = readArrays(buf);
		parseEnd = performance.now();
		count = data.length;
	}
	statusEl.textContent = `${format}: ${count} trips, ${bytes} bytes`;

	const viewState: MapViewState = {
		longitude: (w + e) / 2, latitude: (s + n) / 2, zoom: 4.5, pitch: 0, bearing: 0,
	};
	const deck = new Deck({
		canvas: 'deck',
		initialViewState: viewState,
		controller: false,
		layers: [],
	});
	const layer = (currentTime: number) => new TripsLayer({
		id: 'trips',
		data: data as never,
		...(format === 'geojson' ? geojsonProps : arraysProps),
		currentTime,
		trailLength: 600,
		getColor: [23, 120, 190],
		widthMinPixels: 2,
	});

	const frames: Frame[] = [];
	let firstFrame: number | null = null;
	let lastStart: number | null = null;
	let clock = 0;
	const speed = end / seconds;            // the whole day in `seconds` of wall clock
	let last = performance.now();

	await new Promise<void>(resolve => {
		const frame = (now: number) => {
			const t0 = performance.now();
			clock = (clock + ((now - last) / 1000) * speed) % end;
			last = now;
			deck.setProps({ layers: [layer(clock)] });
			applyLayers(deck);
			deck.redraw('bench');
			const t1 = performance.now();
			if (firstFrame === null) firstFrame = t1;
			frames.push({
				frame_cpu_ms: t1 - t0,
				frame_interval_ms: lastStart === null ? t1 - t0 : t0 - lastStart,
			});
			lastStart = t0;
			if ((t1 - firstFrame) / 1000 >= seconds) resolve();
			else requestAnimationFrame(frame);
		};
		requestAnimationFrame(frame);
	});

	window.BENCH_RESULT = {
		ok: true,
		format,
		trips: count,
		instants: format === 'arrays' ? (data as Arrays).attributes.getTimestamps.value.length
			: (data as Feature[]).reduce((a, f) => a + f.properties.timestamps.length, 0),
		load: {
			fetch_start_ms: fetchStart,
			fetch_end_ms: fetchEnd,
			parse_end_ms: parseEnd,
			first_frame_ms: firstFrame,
			payload_bytes: bytes,
		},
		frames,
	};
	deck.finalize();
	statusEl.textContent = `${format}: ${count} trips, ${frames.length} frames, done`;
}

main().catch(err => {
	statusEl.textContent = String(err);
	window.BENCH_RESULT = { ok: false, error: String(err) };
	console.error(err);
});
