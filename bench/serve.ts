/**
 * The bench's data server: a Vite plugin serving, on the dev and preview servers, the
 * first N trips (all of them when N is 0 or absent) of the two forms that
 * bench/prepare_formats.mjs writes to bench/data, so one copy of the data serves every
 * size the bench measures, as the bench of MOVE asks its server for a scenario of N trips.
 *
 *   /bench/ais.geojson?trips=N   a GeoJSON FeatureCollection of the first N trips
 *   /bench/ais.arrays?trips=N    the same trips as typed arrays, in one buffer:
 *                                Uint32 N, Uint32 K (their instants), 8 bytes of padding,
 *                                Float64 longitude and latitude of the K instants,
 *                                Float32 their K timestamps,
 *                                Uint32 the N + 1 start indices of the trips
 *   /bench/ais.wkb?trips=N       the first N trips, each its length (Uint32) and its WKB
 *   /bench/ais.mfjson?trips=N    the first N trips, one MF-JSON a line
 *   /bench/ais.json              the time origin and range, the bounds, and the counts
 *
 * Every response states its length, so the page reads the time of its transfer whole.
 */

import { createReadStream, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { Connect, Plugin } from 'vite';

const DATA = fileURLToPath(new URL('./data/', import.meta.url));

type Next = () => void;

// A typed view of a whole file of bench/data; the bytes of a small file may sit inside
// a pooled buffer, so the view takes their offset
function view<T>(Type: { new(b: ArrayBuffer, o: number, n: number): T; BYTES_PER_ELEMENT: number },
	name: string): T {
	const b = readFileSync(DATA + name);
	return new Type(b.buffer as ArrayBuffer, b.byteOffset, b.length / Type.BYTES_PER_ELEMENT);
}

function stream(res: ServerResponse, path: string, start: number, end: number): Promise<void> {
	if (end <= start) return Promise.resolve();
	return new Promise((resolve, reject) => {
		const s = createReadStream(path, { start, end: end - 1 });
		s.on('error', reject);
		s.on('end', resolve);
		s.pipe(res, { end: false });
	});
}

async function serveBench(req: IncomingMessage, res: ServerResponse, next: Next) {
	const url = new URL(req.url ?? '/', 'http://localhost');
	if (!url.pathname.startsWith('/bench/ais.')) return next();
	const meta = JSON.parse(readFileSync(DATA + 'ais.json', 'utf8'));
	const asked = Number(url.searchParams.get('trips') ?? 0);
	const n = asked > 0 ? Math.min(asked, meta.trips) : meta.trips;
	res.setHeader('Cache-Control', 'no-store');

	if (url.pathname === '/bench/ais.json') {
		res.setHeader('Content-Type', 'application/json');
		res.end(JSON.stringify(meta));
		return;
	}
	if (url.pathname === '/bench/ais.geojson') {
		const idx = view(Float64Array, 'ais.geojson.idx');
		const head = '{"type":"FeatureCollection","features":[\n';
		const tail = ']}\n';
		res.setHeader('Content-Type', 'application/geo+json');
		res.setHeader('Content-Length', head.length + idx[n - 1] + tail.length);
		res.write(head);
		await stream(res, DATA + 'ais.geojson', 0, idx[n - 1]);
		res.end(tail);
		return;
	}
	if (url.pathname === '/bench/ais.wkb' || url.pathname === '/bench/ais.mfjson') {
		const name = url.pathname.slice('/bench/'.length);
		const size = view(Float64Array, `${name}.idx`)[n - 1];
		res.setHeader('Content-Type', name === 'ais.wkb' ? 'application/octet-stream' : 'text/plain');
		res.setHeader('Content-Length', size);
		await stream(res, DATA + name, 0, size);
		res.end();
		return;
	}
	if (url.pathname === '/bench/ais.arrays') {
		const count = view(Uint32Array, 'ais.count');
		const starts = new Uint32Array(n + 1);
		for (let i = 0; i < n; i++) starts[i + 1] = starts[i] + count[i];
		const k = starts[n];
		const header = new Uint32Array([n, k, 0, 0]);
		res.setHeader('Content-Type', 'application/octet-stream');
		res.setHeader('Content-Length', 16 + 16 * k + 4 * k + 4 * (n + 1));
		res.write(Buffer.from(header.buffer));
		await stream(res, DATA + 'ais.path', 0, 16 * k);
		await stream(res, DATA + 'ais.time', 0, 4 * k);
		res.end(Buffer.from(starts.buffer));
		return;
	}
	next();
}

export function benchData(): Plugin {
	const use = (server: { middlewares: Connect.Server }) => {
		server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: Next) => {
			serveBench(req, res, next).catch(err => {
				res.statusCode = 500;
				res.end(String(err));
			});
		});
	};
	return { name: 'bench-data', configureServer: use, configurePreviewServer: use };
}
