// Run a pair of VS4 over bench/trips.html on a set of trips (--set ais or stib), GeoJSON against typed arrays or, with --formats
// mfjson,wkb, the MF-JSON parsed against the arrays of tpoint_coords, for every size and
// run, at the sizes and runs of the bench of MOVE (100, 250, 500, 1000, 2000, 5000 and all
// trips, 5 runs each, the first 10 frames of a run dropped), each run playing the day
// for 10 s after its first frame. Vite builds the pages and serves them with the data of
// bench/serve.ts; Chromium, driven by Playwright, opens one page per format, size and run,
// the two formats taking turns. Every result is appended to bench/data/results.ndjson; the
// medians of each size and their ratios are printed.
//
//   node bench/run.mjs [--sizes 100,250,500,1000,2000,5000,0] [--runs 5] [--seconds 10]
//                      [--formats geojson,arrays] [--set ais] [--view all]
//
// The formats space,time run bench/tiles.html, the tiles of bench/tiles.sql in the database
// that the PG* variables of libpq name, over the whole set or, with --view near, a part.

import { appendFileSync, existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { build, preview } from 'vite';
import { chromium } from 'playwright';

const { values: opts } = parseArgs({
	options: {
		sizes: { type: 'string', default: '100,250,500,1000,2000,5000,0' },
		runs: { type: 'string', default: '5' },
		seconds: { type: 'string', default: '10' },
		formats: { type: 'string', default: 'geojson,arrays' },
		set: { type: 'string', default: 'ais' },
		view: { type: 'string', default: 'all' },
	},
});
const SIZES = opts.sizes.split(',').map(Number);
const RUNS = Number(opts.runs);
const SECONDS = Number(opts.seconds);
const FORMATS = opts.formats.split(',');
const PAGE = FORMATS.every(f => f === 'space' || f === 'time') ? 'tiles' : 'trips';
const FRAME_WARMUP = 10;
const RESULTS = new URL('./data/results.ndjson', import.meta.url);

const median = (xs) => {
	const s = [...xs].sort((a, b) => a - b);
	const m = s.length >> 1;
	return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// The measures of one run: the load times, and the medians of its frames after the warm-up
function measures(r) {
	const frames = r.frames.slice(FRAME_WARMUP);
	return {
		fetch_ms: r.load.fetch_end_ms - r.load.fetch_start_ms,
		parse_ms: r.load.parse_end_ms - r.load.fetch_end_ms,
		first_frame_ms: r.load.first_frame_ms - r.load.parse_end_ms,
		frame_cpu_ms: median(frames.map(f => f.frame_cpu_ms)),
		frame_interval_ms: median(frames.map(f => f.frame_interval_ms)),
		frames: r.frames.length,
		...(PAGE === 'tiles' && {
			longest_interval_ms: Math.max(...frames.map(f => f.frame_interval_ms)),
			late_frames: r.late_frames,
			total_bytes: r.total_bytes,
			requests: r.requests,
		}),
	};
}

await build({ logLevel: 'warn' });
const server = await preview({ preview: { port: 4179, strictPort: true }, logLevel: 'warn' });
const origin = 'http://localhost:4179';
// The browser draws on the GPU. Under WSL (where /dev/dxg reaches the host's GPU) that
// takes a headed Chromium on Mesa's D3D12 driver, since a headless one draws on the CPU
// (SwiftShader), whose frames say nothing of a browser on a GPU; it opens on the X display
// of DISPLAY, best an Xvfb, whose windows no one closes or covers during the run.
// MESA_D3D12_DEFAULT_ADAPTER_NAME, when set, names the GPU it takes.
const wsl = existsSync('/dev/dxg');
const browser = await chromium.launch({
	headless: !wsl,
	args: ['--use-angle=gl', '--ignore-gpu-blocklist', ...(wsl ? ['--ozone-platform=x11'] : [])],
	env: wsl ? { ...process.env, GALLIUM_DRIVER: 'd3d12', LD_LIBRARY_PATH: '/usr/lib/wsl/lib' }
		: process.env,
});

async function open(format, size, seconds) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
	page.on('pageerror', err => console.error(`[${format} ${size}]`, err));
	await page.goto(`${origin}/bench/${PAGE}.html?set=${opts.set}&format=${format}` +
		`&trips=${size}&seconds=${seconds}&view=${opts.view}`);
	await page.waitForFunction(() => window.BENCH_RESULT !== undefined, null,
		{ timeout: (seconds + 120) * 1000, polling: 1000 });
	const result = await page.evaluate(() => window.BENCH_RESULT);
	await page.close();
	if (!result.ok) throw new Error(`${format} ${size}: ${result.error}`);
	return result;
}

// The WebGL renderer the pages draw with, read on a blank page of the same browser
const blank = await browser.newPage();
const renderer = await blank.evaluate(() => {
	const gl = document.createElement('canvas').getContext('webgl2');
	return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
});
await blank.close();
console.log(`renderer: ${renderer}`);

const runAt = new Date().toISOString();
const table = [];
try {
	// The first pages of a browser compile the shaders of the layer, a frame taking seconds;
	// short pages of each format run until one draws no frame longer than a second, so no
	// measured run pays for it
	for (const format of FORMATS)
		for (let i = 1; ; i++) {
			const r = await open(format, 100, 3);
			const worst = Math.max(...r.frames.map(f => f.frame_cpu_ms));
			console.log(`warm-up ${format} ${i}: ${r.frames.length} frames, longest ` +
				`${worst.toFixed(0)} ms`);
			if (worst < 1000) break;
			if (i === 10) throw new Error(`${format}: a frame still takes ${worst} ms`);
		}
	for (const size of SIZES) {
		// Each round runs both forms, the one that goes first alternating, so a load of the
		// machine that rises or falls over the runs weighs on both and leaves their ratio
		const runs = Object.fromEntries(FORMATS.map(f => [f, []]));
		for (let run = 1; run <= RUNS; run++) {
			for (const format of run % 2 ? FORMATS : [...FORMATS].reverse()) {
				const result = await open(format, size, SECONDS);
				const m = measures(result);
				appendFileSync(RESULTS, JSON.stringify({
					run_at: runAt, renderer, set: opts.set, view: opts.view, size, format, run,
					trips: result.trips, paths: result.paths,
					instants: result.instants, payload_bytes: result.load.payload_bytes, ...m,
				}) + '\n');
				console.log(`${format} ${size || 'all'} run ${run}: ${JSON.stringify(m)}`);
				runs[format].push({ ...m, trips: result.trips, bytes: result.load.payload_bytes });
			}
		}
		const row = { size };
		for (const format of FORMATS)
			row[format] = Object.fromEntries(Object.keys(runs[format][0])
				.map(k => [k, median(runs[format].map(r => r[k]))]));
		table.push(row);
	}
} finally {
	await browser.close();
	await new Promise(resolve => server.httpServer.close(resolve));
}

const KEYS = ['bytes', 'fetch_ms', 'parse_ms', 'first_frame_ms', 'frame_cpu_ms',
	'frame_interval_ms', ...(PAGE === 'tiles'
		? ['longest_interval_ms', 'late_frames', 'total_bytes', 'requests'] : [])];
const [first, second] = FORMATS;
console.log(`\nmedians over the runs, ${first} / ${second} (ratio)`);
console.log(['trips', ...KEYS].join('\t'));
for (const row of table)
	console.log([row[first].trips, ...KEYS.map(k => {
		const g = row[first][k];
		const a = row[second][k];
		return `${g.toFixed(1)} / ${a.toFixed(1)} (${(g / a).toFixed(2)})`;
	})].join('\t'));
