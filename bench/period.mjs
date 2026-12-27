// Run pair (d) of VS4 over bench/period.html: the trips of each period of two hours of the
// day, simplified, by MEOS.js in the browser against MobilityDB, for every size and run.
// bench/engine.sql loads the set in the database that the PG* variables of libpq name.
// Every period is appended to bench/data/period.ndjson; for each size, the medians over the
// periods and runs are printed, with the once-only load the browser's way needs.
//
//   node bench/period.mjs [--sizes 100,250,500,1000,2000,5000,0] [--runs 3] [--rounds 1]
//                         [--set ais] [--tolerance 0.0001]

import { appendFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { build, preview } from 'vite';
import { chromium } from 'playwright';

const { values: opts } = parseArgs({
	options: {
		sizes: { type: 'string', default: '100,250,500,1000,2000,5000,0' },
		runs: { type: 'string', default: '3' },
		rounds: { type: 'string', default: '1' },
		set: { type: 'string', default: 'ais' },
		tolerance: { type: 'string', default: '0.0001' },
	},
});
const RESULTS = new URL('./data/period.ndjson', import.meta.url);

const median = (xs) => {
	const s = [...xs].sort((a, b) => a - b);
	const m = s.length >> 1;
	return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

await build({ logLevel: 'warn' });
const server = await preview({ preview: { port: 4179, strictPort: true }, logLevel: 'warn' });
// The page draws nothing, so a headless browser measures what a browser on a GPU would
const browser = await chromium.launch();
const runAt = new Date().toISOString();
const table = [];
try {
	for (const size of opts.sizes.split(',').map(Number)) {
		const loads = [];
		const periods = [];
		let trips = 0;
		for (let run = 1; run <= Number(opts.runs); run++) {
			const page = await browser.newPage();
			const ask = new URLSearchParams({
				set: opts.set, trips: size, rounds: opts.rounds, tolerance: opts.tolerance,
			});
			await page.goto(`http://localhost:4179/bench/period.html?${ask}`);
			await page.waitForFunction(() => window.BENCH_RESULT !== undefined, null,
				{ timeout: 600_000, polling: 500 });
			const r = await page.evaluate(() => window.BENCH_RESULT);
			await page.close();
			if (!r.ok) throw new Error(`${opts.set} ${size}: ${r.error}`);
			trips = r.trips;
			loads.push(r.load);
			for (const p of r.periods) {
				periods.push(p);
				appendFileSync(RESULTS, JSON.stringify({
					run_at: runAt, set: opts.set, tolerance: r.tolerance, trips, run, ...p, load: r.load,
				}) + '\n');
			}
		}
		const of = (key) => median(periods.map(p => p[key]));
		const first = periods.slice(0, periods.length / Number(opts.runs));
		const sum = (key) => first.reduce((n, p) => n + p[key], 0);
		table.push([trips, of('paths'), of('instants'), of('browser_ms').toFixed(1),
			of('engine_ms').toFixed(1), of('engine_query_ms').toFixed(1),
			of('engine_main_thread_ms').toFixed(1), (of('engine_bytes') / 1024).toFixed(0),
			`${periods.filter(p => p.browser_ms < p.engine_ms).length}/${periods.length}`,
			median(loads.map(l => l.fetch_ms + l.decode_ms)).toFixed(0),
			(loads[0].payload_bytes / 2 ** 20).toFixed(1),
			// Every run compares the same answers, so one run states the paths that differ
			`${sum('different_paths')}/${sum('paths')}`]);
		console.log(`${opts.set} ${trips}: ${table.at(-1).join(' ')}`);
	}
} finally {
	await browser.close();
	await new Promise(resolve => server.httpServer.close(resolve));
}
console.log(['\ntrips', 'paths', 'instants', 'browser_ms', 'engine_ms', 'query_ms',
	'engine_main_thread_ms', 'answer_KiB', 'browser_first', 'load_once_ms', 'load_MiB',
	'different_paths'].join('\t'));
for (const row of table) console.log(row.join('\t'));
process.exit(0);
