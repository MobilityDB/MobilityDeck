// Prepare the AIS trips the bench pages read, as tools/prepare_trips.mjs prepares the
// BerlinMOD trips of the files page. The ships are those of the AIS module of the
// MobilityDB workshop (docs/AIS.xml of MobilityDB-workshop), built from the same day of
// the Danish Maritime Authority's AIS (aisdk-2023-06-01.csv, a member of
// http://aisdata.ais.dk/2023/aisdk-2023-06.zip) by the same steps: the positions within
// longitude -16.1 to 32.88 and latitude 40.18 to 84.17, one per ship and timestamp
// (AISInputFiltered); one temporal point per ship of all its positions in time order
// (Ships.Trip); the ships whose trip is 0 m long or 1500 km or longer in SRID 25832
// deleted. MEOS.js builds each trip and writes it in longitude and latitude (SRID 4326)
// twice: its extended hex WKB, one per line, to bench/data/ais.hexwkb, and its MF-JSON,
// one per line, to bench/data/ais.mfjson.
//
//   node bench/prepare_ais.mjs <aisdk-2023-06-01.csv> [duckdb]
//
// The DuckDB shell (the second argument, or `duckdb` on the PATH) reads the CSV and
// writes the positions to bench/data/positions.csv, removed once read; nothing else of
// DuckDB is needed.

import { execFileSync } from 'node:child_process';
import { createReadStream, createWriteStream, mkdirSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { initMeos, TGeomPoint } from 'meos.js';

const SOURCE = process.argv[2];
const DUCKDB = process.argv[3] ?? 'duckdb';
if (!SOURCE) {
	console.error('usage: node bench/prepare_ais.mjs <aisdk-2023-06-01.csv> [duckdb]');
	process.exit(2);
}
const DATA = new URL('./data/', import.meta.url);
mkdirSync(DATA, { recursive: true });
const POSITIONS = fileURLToPath(new URL('positions.csv', DATA));

// AISInputFiltered of the workshop in time order. Its DISTINCT ON (MMSI, T) keeps any one
// row of a ship's timestamp; here the one of least longitude, then latitude, so every
// run keeps the same row.
execFileSync(DUCKDB, ['-c', `
COPY (
  SELECT DISTINCT ON (MMSI, T) MMSI, epoch(T)::BIGINT, Longitude, Latitude
  FROM (SELECT MMSI, "# Timestamp" AS T, Longitude, Latitude
    FROM read_csv('${SOURCE}', timestampformat = '%d/%m/%Y %H:%M:%S'))
  WHERE Longitude BETWEEN -16.1 AND 32.88 AND Latitude BETWEEN 40.18 AND 84.17
  ORDER BY MMSI, T, Longitude, Latitude)
TO '${POSITIONS}' (FORMAT csv, HEADER false)`], { stdio: 'inherit' });

const iso = (t) => new Date(t * 1000).toISOString().replace('T', ' ').replace('.000Z', '+00');

// MEOS's WKB variant that writes the SRID (WKB_EXTENDED of postgis_ext_defs.h)
const WKB_EXTENDED = 0x04;
// The workshop's DELETE FROM Ships WHERE length(Trip) = 0 OR length(Trip) >= 1500000
const MAX_LENGTH = 1500000;

await initMeos();
const hex = createWriteStream(new URL('ais.hexwkb', DATA));
const mfjson = createWriteStream(new URL('ais.mfjson', DATA));
const write = async (stream, text) => {
	if (!stream.write(text + '\n')) await once(stream, 'drain');
};
let ship = null;
let rows = [];
let ships = 0;
let positions = 0;
let deleted = 0;
const flush = async () => {
	if (!rows.length) return;
	const trip = TGeomPoint.fromEWKT(`SRID=4326;[${rows.join(', ')}]`);
	const projected = trip.transform(25832);
	const length = projected.length(false);
	projected.free();
	if (length === 0 || length >= MAX_LENGTH) deleted++;
	else {
		await write(hex, trip.asHexWKB(WKB_EXTENDED));
		await write(mfjson, trip.asMFJSON(0, 0, 6));
		ships++;
		positions += rows.length;
	}
	trip.free();
	rows = [];
};
let filtered = 0;
for await (const line of createInterface({ input: createReadStream(POSITIONS) })) {
	filtered++;
	const [mmsi, t, lon, lat] = line.split(',');
	if (mmsi !== ship) {
		await flush();
		ship = mmsi;
	}
	rows.push(`POINT(${lon} ${lat})@${iso(Number(t))}`);
}
await flush();
hex.end();
mfjson.end();
await Promise.all([once(hex, 'finish'), once(mfjson, 'finish')]);
rmSync(POSITIONS);
console.log(`${filtered} positions filtered; ${deleted} ships deleted by length; ` +
	`${ships} ships, ${positions} positions written to ${DATA.pathname}`);
