/**
 * MF Stream — animated fleet: the production-grade animated counterpart of the
 * DB tutorial. Its distinctive feature over a plain DeckGL demo is that **MEOS
 * runs in the browser (WebAssembly)**: the page registers a position query over
 * the whole collection on the tier (`/collections/{cid}/tgsequence/queries`),
 * which plays the positions of every ship, sampled to a viz interval, on the
 * clock of their timestamps at a speed, each tagged with its ship and the
 * number of its sequence. MEOS.js builds a TGeomPoint per ship from what has
 * arrived, a new sequence wherever the number changes, so no ship crosses a
 * gap of its AIS track. Every animation frame, MEOS.js computes the live
 * position of the whole fleet with positionAt of meos.js/viewer on one global
 * clock — massive real-time temporal processing client-side — and DeckGL only
 * draws the result. The clock follows the stream; the scrubber moves it within
 * what has arrived, and once the stream has played once the clock loops over
 * the whole span. The tier skips a client that falls behind, so a page too busy
 * to read the stream holds fewer positions than the stream sent; the panel
 * states how many it holds. A click on a ship or on its row in the list
 * follows it, the camera easing to its position at the clock; a panel states
 * the ships, instants and frame rate.
 */

import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { ScatterplotLayer, PathLayer } from '@deck.gl/layers';
import { initMeos, TGeomPoint, TPoint, TSequenceSet } from 'meos.js';
import { positionAt } from 'meos.js/viewer';

const statusEl = document.getElementById('status')!;
const countEl = document.getElementById('count')!;
const scrub = document.getElementById('scrub') as HTMLInputElement;
const speedEl = document.getElementById('speedval')!;
const playBtn = document.getElementById('playpause')!;
const tnowEl = document.getElementById('tnow')!;
const tstartEl = document.getElementById('tstart')!;
const tendEl = document.getElementById('tend')!;
const chartCanvas = document.getElementById('chart') as HTMLCanvasElement;
const followEl = document.getElementById('following')!;
const followIdEl = document.getElementById('followid')!;
const unfollowBtn = document.getElementById('unfollow')!;
const shipsEl = document.getElementById('ships')!;
const shipCountEl = document.getElementById('shipcount')!;
const statsEl = document.getElementById('stats')!;
const showStats = document.getElementById('showstats') as HTMLInputElement;
const statShipsEl = document.getElementById('statships')!;
const statActiveEl = document.getElementById('statactive')!;
const statInstantsEl = document.getElementById('statinstants')!;
const statFpsEl = document.getElementById('statfps')!;

const params = new URLSearchParams(location.search);
const CID = params.get('cid') ?? 'ships';
const SAMPLE = Number(params.get('sample') ?? 180);   // tier viz-sampling interval (seconds)
const SPEED = Number(params.get('speed') ?? 600);     // seconds of positions played in a second
const INTERVAL_MS = Number(params.get('intervalMs') ?? 100);   // how often the tier sends what is due
const MAX_SHIPS = Number(params.get('ships') ?? 0);   // 0 = all
const RECORD = Number(params.get('record') ?? 0);     // seconds; >0 captures fleet.webm on the GPU

// the clock trails the newest position by one sampling interval, so a ship
// sampled every SAMPLE seconds has its next position before the clock reaches it
const LAG_MS = Math.max(SAMPLE, 60) * 1000;
// how often the ships whose positions arrived are rebuilt in MEOS.js, and
// their trails redrawn
const REBUILD_MS = 1000;
const TRAILS_MS = 5000;

const EPOCH_2000_MS = Date.UTC(2000, 0, 1);
const toTstz = (ms: number): bigint => BigInt(Math.round((ms - EPOCH_2000_MS) * 1000)); // MEOS µs since 2000
const fmtClock = (ms: number): string =>
	new Date(ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
const fmtShort = (ms: number): string =>
	new Date(ms).toISOString().slice(5, 16).replace('T', ' ');

// a position of a ship, with the number of its sequence
interface Fix { ms: number; xy: [number, number]; seq: number; }
// the positions of one sequence of a ship, in timestamp order
interface Seq { ms: number[]; path: [number, number][]; }
interface Ship {
	id: number; fixes: Map<number, Fix>; seqs: Seq[];
	traj: TGeomPoint | null; col: [number, number, number]; dirty: boolean;
}
interface Dot { id: number; position: [number, number]; color: [number, number, number]; }
interface Position { id: number; datetime: string; coordinates: [number, number]; sequence: number; }

// the camera follows a ship this often, zooming in to at least this level
const FOLLOW_MS = 500;
const FOLLOW_ZOOM = 9;

function palette(id: number): [number, number, number] {
	const h = (id * 137.508) % 360;
	const c = 0.65, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = 0.35;
	const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
		: h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
	return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

// --- evolving chart: average speed over ground by ship type, swept by the clock ---
const SHIPTYPE_COLOR: Record<string, [number, number, number]> = {
	Cargo: [44, 123, 182], Tanker: [215, 25, 28], Passenger: [77, 175, 74],
	Fishing: [255, 160, 40], Tug: [152, 78, 163], Pilot: [120, 190, 210],
	HSC: [240, 110, 200], Dredging: [160, 140, 90], SAR: [230, 200, 50],
	Military: [110, 120, 130], Pleasure: [90, 200, 160], Sailing: [200, 180, 90],
	Towing: [180, 120, 70], Other: [120, 130, 140],
};
interface ChartSeries { type: string; color: [number, number, number]; pts: { ms: number; v: number }[]; }
let chartSeries: ChartSeries[] = [];
let chartMaxV = 1;
let chartMinMs = 0, chartMaxMs = 0;

// draw the chart each frame: full curves faint, the portion up to `clockMs` bold,
// a playhead at the current time — the animated sibling of the static category chart
function drawChart(clockMs: number, tminMs: number, tmaxMs: number): void {
	const dpr = window.devicePixelRatio || 1;
	const W = chartCanvas.clientWidth, H = chartCanvas.clientHeight;
	if (chartCanvas.width !== W * dpr || chartCanvas.height !== H * dpr) {
		chartCanvas.width = W * dpr; chartCanvas.height = H * dpr;
	}
	const ctx = chartCanvas.getContext('2d')!;
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.clearRect(0, 0, W, H);
	if (!chartSeries.length || tmaxMs <= tminMs) return;
	const padL = 34, padR = 8, padT = 20, padB = 14;
	const xOf = (ms: number) => padL + ((ms - tminMs) / (tmaxMs - tminMs)) * (W - padL - padR);
	const yOf = (v: number) => padT + (1 - v / chartMaxV) * (H - padT - padB);
	// gridlines + y labels
	ctx.strokeStyle = '#26303a'; ctx.fillStyle = '#5b6b78'; ctx.font = '10px system-ui'; ctx.lineWidth = 1;
	for (let k = 0; k <= 2; k++) {
		const v = (chartMaxV / 2) * k, y = yOf(v);
		ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
		ctx.fillText(v.toFixed(0), 6, y + 3);
	}
	const px = xOf(clockMs);
	for (const s of chartSeries) {
		const col = `rgb(${s.color[0]},${s.color[1]},${s.color[2]})`;
		// faint full curve
		ctx.strokeStyle = `rgba(${s.color[0]},${s.color[1]},${s.color[2]},0.25)`; ctx.lineWidth = 1;
		ctx.beginPath();
		s.pts.forEach((p, i) => (i ? ctx.lineTo(xOf(p.ms), yOf(p.v)) : ctx.moveTo(xOf(p.ms), yOf(p.v))));
		ctx.stroke();
		// bold up to the clock
		ctx.strokeStyle = col; ctx.lineWidth = 1.8; ctx.beginPath();
		let started = false;
		for (const p of s.pts) {
			if (p.ms > clockMs) break;
			const x = xOf(p.ms), y = yOf(p.v);
			started ? ctx.lineTo(x, y) : ctx.moveTo(x, y); started = true;
		}
		ctx.stroke();
	}
	// playhead
	ctx.strokeStyle = '#ffc83c'; ctx.lineWidth = 1; ctx.beginPath();
	ctx.moveTo(px, padT - 4); ctx.lineTo(px, H - padB); ctx.stroke();
	// legend (top, left-to-right)
	let lx = padL + 4; ctx.font = '11px system-ui'; ctx.textBaseline = 'middle';
	for (const s of chartSeries) {
		ctx.fillStyle = `rgb(${s.color[0]},${s.color[1]},${s.color[2]})`;
		ctx.fillRect(lx, 8, 9, 9); lx += 13;
		ctx.fillText(s.type, lx, 13); lx += ctx.measureText(s.type).width + 14;
	}
}

// the sequences of a ship: its positions in timestamp order, a new sequence
// wherever the number of the sequence changes
function sequences(ship: Ship): Seq[] {
	const out: Seq[] = [];
	let no = NaN;
	for (const f of [...ship.fixes.values()].sort((a, b) => a.ms - b.ms)) {
		if (f.seq !== no) { out.push({ ms: [], path: [] }); no = f.seq; }
		out[out.length - 1].ms.push(f.ms);
		out[out.length - 1].path.push(f.xy);
	}
	return out;
}

// a ship's trajectory, built by MEOS.js from the coordinates of its positions
// (tpointseq_make_coords): one sequence per sequence of the stream, a sequence
// set when there are several
function trajectory(ship: Ship): TGeomPoint {
	const seqs = ship.seqs.map(s => TPoint.makeCoords(s.path.map(p => p[0]), s.path.map(p => p[1]), [],
		s.ms.map(toTstz), 4326, false, true, true, 'linear', false));
	if (seqs.length === 1) return seqs[0] as TGeomPoint;
	try {
		return TSequenceSet.make(seqs, true) as TGeomPoint;
	} finally {
		for (const s of seqs) s.free();
	}
}

async function main(): Promise<void> {
	statusEl.textContent = 'initialising MEOS (WebAssembly)…';
	await initMeos();
	speedEl.textContent = `×${SPEED}`;

	// fetch the aggregate time series (avg SOG per ship type) for the evolving chart
	fetch(`/collections/${CID}/timeseries?step=600`).then(async tr => {
		if (!tr.ok) return;
		const ts = (await tr.json()) as { buckets: number[]; series: Record<string, (number | null)[]> };
		const out: ChartSeries[] = [];
		for (const [type, vals] of Object.entries(ts.series)) {
			const pts = ts.buckets.map((b, i) => ({ ms: b * 1000, v: vals[i] })).filter(p => p.v != null) as { ms: number; v: number }[];
			if (pts.length < 2) continue;
			out.push({ type, color: SHIPTYPE_COLOR[type] ?? SHIPTYPE_COLOR.Other, pts });
		}
		// keep the most-populated types so the chart stays legible
		out.sort((a, b) => b.pts.length - a.pts.length);
		chartSeries = out.slice(0, 7);
		chartMaxV = Math.max(1, Math.ceil(Math.max(...chartSeries.flatMap(s => s.pts.map(p => p.v))) / 5) * 5);
		chartMinMs = ts.buckets[0] * 1000;
		chartMaxMs = ts.buckets[ts.buckets.length - 1] * 1000;
	}).catch(() => { /* chart is optional */ });

	// --- map + basemap + controls FIRST so the view shows immediately ---
	const mapOpts: maplibregl.MapOptions = {
		container: 'map',
		style: 'https://basemaps.cartocdn.com/gl/dark-matter-nolabels-gl-style/style.json',
		center: [11, 56], zoom: 5,
	};
	// let the basemap canvas be read back for recording (runtime option)
	(mapOpts as { preserveDrawingBuffer?: boolean }).preserveDrawingBuffer = RECORD > 0;
	const map = new maplibregl.Map(mapOpts);
	// when recording, composite the basemap + DeckGL canvases into recCtx after
	// each DeckGL draw (the buffer is fresh in onAfterRender), and MediaRecorder
	// captures that — a frame-perfect, GPU-rendered video, no screen capture.
	let recCtx: CanvasRenderingContext2D | null = null;
	const overlay = new MapboxOverlay({
		interleaved: false, layers: [],
		getTooltip: ({ object }) => (object ? `ship ${(object as Dot).id}\n${fmtClock(clockMs)}` : null),
		onClick: ({ object }) => { if (object) follow((object as Dot).id); },
		onAfterRender: () => {
			if (!recCtx) return;
			const ml = map.getCanvas();
			recCtx.drawImage(ml, 0, 0, ml.width, ml.height);
			const dk = [...map.getContainer().querySelectorAll('canvas')].find(c => c !== ml) as HTMLCanvasElement | undefined;
			if (dk) recCtx.drawImage(dk, 0, 0, ml.width, ml.height);
		},
	});
	map.addControl(overlay as unknown as maplibregl.IControl);
	map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'top-right');

	function record(seconds: number): void {
		const ml = map.getCanvas();
		const rc = document.createElement('canvas');
		rc.width = ml.width; rc.height = ml.height;
		recCtx = rc.getContext('2d');
		const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
		const chunks: Blob[] = [];
		const mr = new MediaRecorder(rc.captureStream(60), { mimeType: mime, videoBitsPerSecond: 16_000_000 });
		mr.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
		mr.onstop = () => {
			recCtx = null;
			const a = document.createElement('a');
			a.href = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }));
			a.download = 'fleet.webm'; a.click();
			statusEl.textContent = 'recording saved → fleet.webm';
		};
		mr.start();
		statusEl.textContent = `recording ${seconds}s (GPU) → fleet.webm…`;
		setTimeout(() => mr.stop(), seconds * 1000);
	}

	// --- the ships, built from the stream as their positions arrive ---
	const ships = new Map<number, Ship>();
	let instants = 0;
	let firstMs = NaN, newestMs = NaN;   // the span of the positions received
	// the tier sends a position only to the clients connected when it is due,
	// so the page may join after the first: it reads on until the stream,
	// started again from its first position, is back at the first one it read
	let joinedMs = NaN, lastMs = NaN;
	let wrapped = false;
	let complete = false;                 // the stream has played once
	let trails: { path: [number, number][]; color: [number, number, number] }[] = [];
	let trailLayer: PathLayer<{ path: [number, number][]; color: [number, number, number] }> | null = null;

	statusEl.textContent = `registering the position query of "${CID}"…`;
	const base = `/collections/${CID}/tgsequence/queries`;
	const res = await fetch(base, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ intervalMs: INTERVAL_MS, sample: SAMPLE, speed: SPEED }),
	});
	if (!res.ok) {
		throw new Error(`collection "${CID}" cannot be streamed (${res.status}); load it with tutorial/setup/load_ships.sql`);
	}
	const link = (await res.json()) as { queryId: string; channel: string };
	const stop = () => { fetch(`${base}/${link.queryId}`, { method: 'DELETE' }).catch(() => { /* gone */ }); };
	window.addEventListener('pagehide', stop);
	statusEl.textContent = `streaming "${CID}" (query ${link.queryId})`;

	const es = new EventSource(link.channel);
	es.addEventListener('instant', ev => {
		const p = JSON.parse((ev as MessageEvent).data) as Position;
		const ms = Date.parse(p.datetime);
		if (Number.isNaN(ms)) return;
		if (ms < lastMs) wrapped = true;      // the stream starts again from its first position
		lastMs = ms;
		if (Number.isNaN(joinedMs)) joinedMs = firstMs = clockMs = ms;
		if (wrapped && ms >= joinedMs) {
			// the stream has played once: the query is stopped
			complete = true;
			es.close();
			stop();
			statusEl.textContent = `${ships.size} ships · ${instants} positions · stream played · MEOS.js computing positions live`;
			if (RECORD > 0) {
				clockMs = firstMs;                 // start the clip at the first instant
				playing = true;
				setTimeout(() => record(RECORD), 600);
			}
			return;
		}
		firstMs = Math.min(firstMs, ms);
		newestMs = Number.isNaN(newestMs) ? ms : Math.max(newestMs, ms);
		let ship = ships.get(p.id);
		if (!ship) {
			if (MAX_SHIPS > 0 && ships.size >= MAX_SHIPS) return;
			ship = { id: p.id, fixes: new Map(), seqs: [], traj: null, col: palette(p.id), dirty: false };
			ships.set(p.id, ship);
		}
		if (ship.fixes.has(ms)) return;
		ship.fixes.set(ms, { ms, xy: [p.coordinates[0], p.coordinates[1]], seq: p.sequence });
		ship.dirty = true;
		instants++;
	});
	es.onerror = () => {
		if (!complete) statusEl.textContent = 'stream error (is the tier running?)';
	};

	// rebuild in MEOS.js the ships whose positions arrived
	let trailsStale = false;
	setInterval(() => {
		for (const ship of ships.values()) {
			if (!ship.dirty) continue;
			ship.dirty = false;
			trailsStale = true;
			ship.seqs = sequences(ship);
			try {
				const traj = trajectory(ship);
				ship.traj?.free();
				ship.traj = traj;
			} catch { /* keep the last trajectory built */ }
		}
		countEl.textContent = String(ships.size);
	}, REBUILD_MS);

	// redraw the trails of the ships rebuilt since the last redraw
	let fitted = false;
	setInterval(() => {
		if (!trailsStale) return;
		trailsStale = false;
		trails = [...ships.values()].flatMap(s => s.seqs.filter(q => q.path.length >= 2)
			.map(q => ({ path: q.path, color: s.col })));
		trailLayer = new PathLayer<{ path: [number, number][]; color: [number, number, number] }>({
			id: 'trails', data: trails,
			getPath: d => d.path, getColor: d => d.color,
			getWidth: 1, widthUnits: 'pixels', opacity: 0.4, capRounded: true, jointRounded: true,
		});
		if (!fitted && trails.length) {
			let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
			for (const tr of trails) for (const [x, y] of tr.path) {
				minx = Math.min(minx, x); miny = Math.min(miny, y);
				maxx = Math.max(maxx, x); maxy = Math.max(maxy, y);
			}
			if (maxx > minx) {
				map.fitBounds([[minx, miny], [maxx, maxy]], { padding: 40, duration: 0 });
				fitted = true;
			}
		}
	}, TRAILS_MS);

	// --- temporal controller: one global clock following the stream ---
	let playing = true;
	let clockMs = 0, lastT = 0;
	// the latest instant the clock may show: behind the newest position while
	// the stream runs, the last position once it is complete
	const liveEdge = (): number => (complete ? newestMs : newestMs - LAG_MS);
	playBtn.addEventListener('click', () => {
		playing = !playing;
		playBtn.textContent = playing ? '⏸' : '▶';
	});
	scrub.addEventListener('input', () => {
		if (Number.isNaN(firstMs)) return;
		playing = false; playBtn.textContent = '▶';
		clockMs = firstMs + (Number(scrub.value) / 1000) * Math.max(0, liveEdge() - firstMs);
	});

	// the ships at the clock, as the last frame drew them
	let lastDots: Dot[] = [];
	let followId: number | null = null;
	let frames = 0, statT = performance.now();

	function follow(id: number | null): void {
		followId = id;
		followEl.style.display = id === null ? 'none' : '';
		followIdEl.textContent = id === null ? '' : String(id);
		renderList();
	}
	unfollowBtn.addEventListener('click', () => follow(null));

	// one row per ship at the clock: a click follows it, a double click stops
	function renderList(): void {
		const ids = lastDots.map(d => d.id).sort((a, b) => a - b);
		shipCountEl.textContent = String(ids.length);
		shipsEl.replaceChildren(...ids.slice(0, 500).map(id => {
			const row = document.createElement('div');
			row.className = id === followId ? 'ship following' : 'ship';
			row.textContent = id === followId ? `${id} • following` : String(id);
			row.addEventListener('click', () => follow(id));
			row.addEventListener('dblclick', () => follow(null));
			return row;
		}));
	}

	setInterval(() => {
		if (followId === null) return;
		const d = lastDots.find(x => x.id === followId);
		if (d) map.easeTo({ center: d.position, zoom: Math.max(map.getZoom(), FOLLOW_ZOOM), duration: FOLLOW_MS });
	}, FOLLOW_MS);

	setInterval(() => {
		const now = performance.now();
		statFpsEl.textContent = String(Math.round((frames * 1000) / (now - statT)));
		frames = 0; statT = now;
		statShipsEl.textContent = String(ships.size);
		statActiveEl.textContent = String(lastDots.length);
		statInstantsEl.textContent = String(instants);
		renderList();
	}, 500);
	showStats.addEventListener('change', () => { statsEl.style.display = showStats.checked ? '' : 'none'; });

	function frame(t: number): void {
		const dt = lastT ? t - lastT : 0; lastT = t;
		const dots: Dot[] = [];
		if (!Number.isNaN(firstMs)) {
			const edge = liveEdge();
			if (playing) {
				clockMs += dt * SPEED;                         // the pace of the stream
				if (complete && clockMs > edge) clockMs = firstMs;   // loop over the whole span
				else if (clockMs > edge) clockMs = Math.max(firstMs, edge);   // never ahead of the stream
			}
			const tstz = toTstz(clockMs);
			for (const s of ships.values()) {                 // MEOS.js: live position of every ship, this frame
				if (!s.traj) continue;
				const pt = positionAt(s.traj, tstz);         // null when absent / in a gap
				if (pt) dots.push({ id: s.id, position: pt, color: s.col });
			}
			const span = Math.max(1, edge - firstMs);
			scrub.value = String(Math.round(Math.min(1, Math.max(0, (clockMs - firstMs) / span)) * 1000));
			tstartEl.textContent = fmtShort(firstMs);
			tendEl.textContent = fmtShort(Math.max(firstMs, edge));
			tnowEl.textContent = fmtClock(clockMs);
		}
		lastDots = dots;
		frames++;
		overlay.setProps({
			layers: [
				...(trailLayer ? [trailLayer] : []),
				// crisp bright ship heads (the glowing trails carry the glow)
				new ScatterplotLayer<Dot>({
					id: 'dots', data: dots, pickable: true,
					getPosition: d => d.position,
					getFillColor: d => [Math.min(255, d.color[0] + 70), Math.min(255, d.color[1] + 70), Math.min(255, d.color[2] + 70)],
					getRadius: d => (d.id === followId ? 6 : 2.6), radiusUnits: 'pixels', radiusMinPixels: 2,
					updateTriggers: { getRadius: followId },
				}),
			],
		});
		drawChart(clockMs, chartMinMs, chartMaxMs);
		requestAnimationFrame(frame);
	}
	requestAnimationFrame(frame);
}

main().catch(e => { statusEl.textContent = 'error: ' + (e as Error).message; });
