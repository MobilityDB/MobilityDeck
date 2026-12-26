// Prepare the two forms of the AIS trips that TripsLayer is fed in the bench: GeoJSON and
// typed arrays. MEOS.js reads every trip of bench/data/ais.hexwkb (written by
// bench/prepare_ais.mjs) and meos.js/deckgl turns them into the paths and timestamps of
// TripsLayer on one shared clock, as the files page does with tgeompointsToTrips; the
// timestamps are seconds from the earliest instant. Both forms hold the same numbers:
//
//   ais.geojson       one LineString Feature per trip and line, its timestamps a property;
//                     every line after the first opens with the comma that separates it
//                     from the one before, so the first N lines are the features of the
//                     first N trips
//   ais.geojson.idx   Float64Array: the byte offset where each line ends
//   ais.count         Uint32Array: the number of instants of each trip
//   ais.path          Float64Array: longitude and latitude of every instant, trip after trip
//   ais.time          Float32Array: the timestamp of every instant, trip after trip, a whole
//                     second of the day, which a float holds exactly
//   ais.json          the time origin and range, the bounds, and the counts
//   ais.mfjson.idx    Float64Array: the byte offset where each line of ais.mfjson ends
//   ais.wkb           the WKB of every trip as an engine sends it, in binary, each after
//                     its length (Uint32)
//   ais.wkb.idx       Float64Array: the byte offset where each trip of ais.wkb ends
//
// bench/serve.ts serves the first N trips of every form.
//
//   node bench/prepare_formats.mjs

import { closeSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { initMeos, TGeomPoint } from 'meos.js';
import { tgeompointsToTrips } from 'meos.js/deckgl';

const DATA = new URL('./data/', import.meta.url);
const file = (name) => new URL(name, DATA);

await initMeos();
const points = readFileSync(file('ais.hexwkb'), 'utf8').trim().split('\n')
	.map(hex => TGeomPoint.fromHexWKB(hex));
const { trips, timeOrigin, timeRange } = tgeompointsToTrips(points, { timeUnit: 'seconds' });
for (const p of points) p.free();
if (trips.length !== points.length)
	throw new Error(`${points.length} trips read, ${trips.length} paths: a trip has a gap`);

let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
let instants = 0;
for (const trip of trips) {
	instants += trip.path.length;
	for (const [x, y] of trip.path) {
		w = Math.min(w, x); e = Math.max(e, x);
		s = Math.min(s, y); n = Math.max(n, y);
	}
}

const count = new Uint32Array(trips.length);
const path = new Float64Array(2 * instants);
const time = new Float32Array(instants);
const idx = new Float64Array(trips.length);
const geojson = openSync(file('ais.geojson'), 'w');
let offset = 0;
let k = 0;
trips.forEach((trip, i) => {
	count[i] = trip.path.length;
	for (let j = 0; j < trip.path.length; j++, k++) {
		path[2 * k] = trip.path[j][0];
		path[2 * k + 1] = trip.path[j][1];
		time[k] = trip.timestamps[j];
		if (time[k] !== trip.timestamps[j])
			throw new Error(`trip ${i}: timestamp ${trip.timestamps[j]} is not a float`);
	}
	const line = (i ? ',' : '') + JSON.stringify({
		type: 'Feature',
		geometry: { type: 'LineString', coordinates: trip.path },
		properties: { timestamps: trip.timestamps },
	}) + '\n';
	offset += writeSync(geojson, line);
	idx[i] = offset;
});
closeSync(geojson);
writeFileSync(file('ais.geojson.idx'), idx);
writeFileSync(file('ais.count'), count);
writeFileSync(file('ais.path'), path);
writeFileSync(file('ais.time'), time);
{
	const name = 'ais.mfjson';
	const bytes = readFileSync(file(name));
	const ends = new Float64Array(trips.length);
	let at = 0;
	for (let i = 0; i < ends.length; i++) {
		at = bytes.indexOf(10, at) + 1;
		if (at === 0) throw new Error(`${name}: ${i} lines, ${ends.length} trips`);
		ends[i] = at;
	}
	if (at !== bytes.length) throw new Error(`${name}: more lines than ${ends.length} trips`);
	writeFileSync(file(`${name}.idx`), ends);
}
{
	const wkb = openSync(file('ais.wkb'), 'w');
	const ends = new Float64Array(trips.length);
	let at = 0;
	readFileSync(file('ais.hexwkb'), 'latin1').trimEnd().split('\n').forEach((hex, i) => {
		const bytes = Buffer.from(hex, 'hex');
		at += writeSync(wkb, new Uint8Array(new Uint32Array([bytes.length]).buffer));
		at += writeSync(wkb, bytes);
		ends[i] = at;
	});
	closeSync(wkb);
	writeFileSync(file('ais.wkb.idx'), ends);
}
writeFileSync(file('ais.json'), JSON.stringify({
	trips: trips.length, instants, timeOrigin, timeRange, bounds: [[w, s], [e, n]],
}, null, '\t') + '\n');
console.log(`${trips.length} trips, ${instants} instants written to ${DATA.pathname}`);
