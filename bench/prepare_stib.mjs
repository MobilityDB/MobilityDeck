// Prepare the STIB trips the bench pages read, as bench/prepare_ais.mjs prepares the AIS
// ships. The runs are those of the STIB module of the MobilityDB workshop
// (docs/STIB_realtime.xml of MobilityDB-workshop), built from the same day of the vehicle
// positions of MobilityTwin.Brussels, Monday 16 November 2026 in UTC, whose file the
// module names (stib_2026-11-16.parquet), by the same steps: one temporal point per
// vehicle run in SRID 31370, a new sequence starting where two consecutive positions are
// more than 1000 m or 2 minutes apart (TSequenceSet.makeGaps of MEOS.js, the constructor
// tgeompointSeqSetGaps of MobilityDB); the sequences of a single position removed, and
// the runs left with none. MEOS.js writes each run in longitude and latitude (SRID 4326)
// twice: its extended hex WKB, one per line, to bench/data/stib.hexwkb, and its MF-JSON,
// one per line, to bench/data/stib.mfjson.
//
//   node bench/prepare_stib.mjs <stib_2026-11-16.parquet> [duckdb]
//
// The DuckDB shell (the second argument, or `duckdb` on the PATH) reads the file and
// writes the positions to bench/data/stib_positions.csv, removed once read; nothing else
// of DuckDB is needed.

import { execFileSync } from 'node:child_process';
import { createReadStream, createWriteStream, mkdirSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { initMeos, TGeomPoint, TSequenceSet } from 'meos.js';

const SOURCE = process.argv[2];
const DUCKDB = process.argv[3] ?? 'duckdb';
if (!SOURCE) {
	console.error('usage: node bench/prepare_stib.mjs <stib_2026-11-16.parquet> [duckdb]');
	process.exit(2);
}
const DATA = new URL('./data/', import.meta.url);
mkdirSync(DATA, { recursive: true });
const POSITIONS = fileURLToPath(new URL('stib_positions.csv', DATA));

execFileSync(DUCKDB, ['-c', `
COPY (
  SELECT uuid || '|' || lineId || '|' || routeId, lon, lat,
    strftime(make_timestamp(round(timestamp * 1000000)::BIGINT), '%Y-%m-%d %H:%M:%S.%f+00')
  FROM '${SOURCE}'
  ORDER BY uuid, lineId, routeId, timestamp)
TO '${POSITIONS}' (FORMAT csv, HEADER false)`], { stdio: 'inherit' });

// MEOS's WKB variant that writes the SRID (WKB_EXTENDED of postgis_ext_defs.h)
const WKB_EXTENDED = 0x04;
// The gaps of the workshop's appendInstant(tgeompoint(geom, t), 'linear', 1000.0,
// interval '2 minutes')
const MAX_DISTANCE = 1000;
const MAX_TIME = { time: 120000000n, day: 0, month: 0 };

await initMeos();
const hex = createWriteStream(new URL('stib.hexwkb', DATA));
const mfjson = createWriteStream(new URL('stib.mfjson', DATA));
const write = async (stream, text) => {
	if (!stream.write(text + '\n')) await once(stream, 'drain');
};
let run = null;
let rows = [];
let runs = 0;
let sequences = 0;
let instants = 0;
const flush = async () => {
	if (rows.length > 1) {
		const positions = TGeomPoint.fromEWKT(`SRID=4326;{${rows.join(', ')}}`);
		const projected = positions.transform(31370);
		const points = projected.instants();
		const whole = TSequenceSet.makeGaps(points, 'Linear', MAX_TIME, MAX_DISTANCE);
		const parts = whole.sequences();
		const moving = parts.filter(s => s.numInstants() > 1);
		if (moving.length) {
			const trip = TSequenceSet.make(moving);
			const lonlat = trip.transform(4326);
			await write(hex, lonlat.asHexWKB(WKB_EXTENDED));
			await write(mfjson, lonlat.asMFJSON(0, 0, 6));
			runs++;
			sequences += moving.length;
			instants += trip.numInstants();
			trip.free();
			lonlat.free();
		}
		for (const t of [positions, projected, ...points, whole, ...parts]) t.free();
	}
	rows = [];
};
let read = 0;
for await (const line of createInterface({ input: createReadStream(POSITIONS) })) {
	read++;
	const [id, lon, lat, t] = line.split(',');
	if (id !== run) {
		await flush();
		run = id;
	}
	rows.push(`POINT(${lon} ${lat})@${t}`);
}
await flush();
hex.end();
mfjson.end();
await Promise.all([once(hex, 'finish'), once(mfjson, 'finish')]);
rmSync(POSITIONS);
console.log(`${read} positions; ${runs} runs, ${sequences} sequences, ${instants} instants ` +
	`written to ${DATA.pathname}`);
