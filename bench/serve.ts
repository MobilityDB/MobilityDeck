/**
 * The bench's data server: a Vite plugin serving, on the dev and preview servers, the
 * first N trips (all of them when N is 0 or absent) of the forms that
 * bench/prepare_formats.mjs writes to bench/data for a set (ais or stib), so one copy of the data serves every
 * size the bench measures, as the bench of MOVE asks its server for a scenario of N trips.
 *
 *   /bench/<set>.geojson?trips=N   a GeoJSON FeatureCollection of the paths of the first
 *                                  N trips, one per sequence
 *   /bench/<set>.arrays?trips=N    the same paths as typed arrays, in one buffer:
 *                                  Uint32 P (the paths), Uint32 K (their instants), Uint32 N,
 *                                  4 bytes of padding,
 *                                  Float64 longitude and latitude of the K instants,
 *                                  Float32 their K timestamps,
 *                                  Uint32 the P + 1 start indices of the paths
 *   /bench/<set>.wkb?trips=N       the first N trips, each its length (Uint32) and its WKB
 *   /bench/<set>.mfjson?trips=N    the first N trips, one MF-JSON a line
 *   /bench/<set>.period?trips=N&from=T&to=T&tolerance=D
 *                                  the first N trips restricted to the period from T to T
 *                                  and simplified by MobilityDB, laid out as .wkb;
 *                                  X-Query-Ms states the time of the query
 *   /bench/<set>.tiles?cut=C       the tiles of bench/tiles.sql, cut by space or time: [x, y, t],
 *                                  t null for a tile of the whole day
 *   /bench/<set>.tile?cut=C&x=X&y=Y&t=T&trips=N
 *                                  the pieces of the first N trips in a tile, as .wkb
 *   /bench/<set>.json              the time origin and range, the bounds, and the counts
 *
 * Every response states its length, so the page reads the time of its transfer whole.
 */

import { createReadStream, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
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

// The database bench/engine.sql fills, named by the PG* variables of libpq; the pages of
// the other pairs never open it
let pool: pg.Pool | undefined;
// The requests a browser sends at once to one server
const CONNECTIONS = 6;

async function servePeriod(set: string, n: number, ask: URLSearchParams, res: ServerResponse) {
	return serveQuery(res,
		`SELECT asBinary(douglasPeuckerSimplify(atTime(trip, $2::tstzspan), $3)) AS wkb
		 FROM trips_${set}
		 WHERE trip && $2::tstzspan AND id <= $1
		 ORDER BY id`,
		[n, `[${ask.get('from')}, ${ask.get('to')}]`, Number(ask.get('tolerance'))]);
}

async function serveTile(set: string, n: number, ask: URLSearchParams, res: ServerResponse) {
	const cut = ask.get('cut') === 'time' ? 'time' : 'space';
	return serveQuery(res,
		`SELECT asBinary(trip) AS wkb FROM tiles_${cut}_${set}
		 WHERE x = $2 AND y = $3 ${cut === 'time' ? 'AND t = $4' : ''} AND id <= $1
		 ORDER BY id`,
		[n, ...(cut === 'time' ? ['x', 'y', 't'] : ['x', 'y']).map(k => Number(ask.get(k)))]);
}

async function serveTiles(set: string, ask: URLSearchParams, res: ServerResponse) {
	const time = ask.get('cut') === 'time';
	pool ??= new pg.Pool({ max: CONNECTIONS });
	const { rows } = await pool.query({
		text: `SELECT DISTINCT x, y, ${time ? 't' : 'NULL::int'} FROM tiles_${time ? 'time' : 'space'}_${set}`,
		rowMode: 'array',
	});
	res.setHeader('Content-Type', 'application/json');
	res.end(JSON.stringify(rows));
}

// The WKB a query answers, one trip a row
async function serveQuery(res: ServerResponse, sql: string, values: unknown[]) {
	pool ??= new pg.Pool({ max: CONNECTIONS });
	const start = performance.now();
	const { rows } = await pool.query<{ wkb: Buffer | null }>(sql, values);
	res.setHeader('X-Query-Ms', performance.now() - start);
	// A trip whose gap spans the period asked answers NULL
	const body = Buffer.concat(rows.flatMap(({ wkb }) => {
		if (!wkb) return [];
		const length = Buffer.alloc(4);
		length.writeUInt32LE(wkb.length);
		return [length, wkb];
	}));
	res.setHeader('Content-Type', 'application/octet-stream');
	res.setHeader('Content-Length', body.length);
	res.end(body);
}

async function serveBench(req: IncomingMessage, res: ServerResponse, next: Next) {
	const url = new URL(req.url ?? '/', 'http://localhost');
	const asks = /^\/bench\/(ais|stib)\.(json|geojson|arrays|wkb|mfjson|period|tiles|tile)$/.exec(url.pathname);
	if (!asks) return next();
	const [, set, form] = asks;
	const meta = JSON.parse(readFileSync(`${DATA}${set}.json`, 'utf8'));
	const asked = Number(url.searchParams.get('trips') ?? 0);
	const n = asked > 0 ? Math.min(asked, meta.trips) : meta.trips;
	res.setHeader('Cache-Control', 'no-store');

	if (form === 'json') {
		res.setHeader('Content-Type', 'application/json');
		res.end(JSON.stringify(meta));
		return;
	}
	if (form === 'period') return servePeriod(set, n, url.searchParams, res);
	if (form === 'tiles') return serveTiles(set, url.searchParams, res);
	if (form === 'tile') return serveTile(set, n, url.searchParams, res);
	if (form === 'geojson') {
		const idx = view(Float64Array, `${set}.geojson.idx`);
		const head = '{"type":"FeatureCollection","features":[\n';
		const tail = ']}\n';
		res.setHeader('Content-Type', 'application/geo+json');
		res.setHeader('Content-Length', head.length + idx[n - 1] + tail.length);
		res.write(head);
		await stream(res, `${DATA}${set}.geojson`, 0, idx[n - 1]);
		res.end(tail);
		return;
	}
	if (form === 'wkb' || form === 'mfjson') {
		const name = `${set}.${form}`;
		const size = view(Float64Array, `${name}.idx`)[n - 1];
		res.setHeader('Content-Type', form === 'wkb' ? 'application/octet-stream' : 'text/plain');
		res.setHeader('Content-Length', size);
		await stream(res, DATA + name, 0, size);
		res.end();
		return;
	}
	const paths = view(Uint32Array, `${set}.paths`)[n - 1];
	const count = view(Uint32Array, `${set}.count`);
	const starts = new Uint32Array(paths + 1);
	for (let i = 0; i < paths; i++) starts[i + 1] = starts[i] + count[i];
	const k = starts[paths];
	const header = new Uint32Array([paths, k, n, 0]);
	res.setHeader('Content-Type', 'application/octet-stream');
	res.setHeader('Content-Length', 16 + 16 * k + 4 * k + 4 * (paths + 1));
	res.write(Buffer.from(header.buffer));
	await stream(res, `${DATA}${set}.path`, 0, 16 * k);
	await stream(res, `${DATA}${set}.time`, 0, 4 * k);
	res.end(Buffer.from(starts.buffer));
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
