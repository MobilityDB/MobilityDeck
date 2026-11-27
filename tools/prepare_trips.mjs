// Prepare the trips the files page reads: the BerlinMOD trips MobilityDB ships
// for the MEOS examples (meos/examples/data/berlinmod_trips.csv, hex WKB in
// SRID 3857), transformed once to longitude and latitude (SRID 4326) by MEOS.js
// and written one hex WKB per line to files/data/trips.hexwkb.
//
//   node tools/prepare_trips.mjs [path-or-url-of-berlinmod_trips.csv]

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { initMeos, TGeomPoint } from 'meos.js';

// The MobilityDB commit whose data the page shows
const MOBILITYDB_COMMIT = '2615cf60aa11de953016e7932bce51819a1b4b04';
const SOURCE = process.argv[2] ??
	`https://raw.githubusercontent.com/MobilityDB/MobilityDB/${MOBILITYDB_COMMIT}` +
	'/meos/examples/data/berlinmod_trips.csv';
const OUTPUT = new URL('../files/data/trips.hexwkb', import.meta.url);

async function read(source) {
	if (/^https?:/.test(source)) {
		const res = await fetch(source);
		if (!res.ok) throw new Error(`${source}: HTTP ${res.status}`);
		return res.text();
	}
	return readFileSync(source, 'utf8');
}

// MEOS's WKB variant that writes the SRID (WKB_EXTENDED of postgis_ext_defs.h), so each line
// read back states SRID 4326
const WKB_EXTENDED = 0x04;

await initMeos();
const lines = (await read(SOURCE)).trim().split('\n');
const header = lines.shift().split(',');
const col = header.indexOf('trip');
if (col < 0) throw new Error(`no trip column in ${header.join(',')}`);

const out = [];
for (const line of lines) {
	const trip = TGeomPoint.fromHexWKB(line.split(',')[col]);
	out.push(trip.transform(4326).asHexWKB(WKB_EXTENDED));
}
mkdirSync(new URL('.', OUTPUT), { recursive: true });
writeFileSync(OUTPUT, out.join('\n') + '\n');
console.log(`${out.length} trips written to ${OUTPUT.pathname}`);
