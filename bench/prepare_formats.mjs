// Prepare the forms of one set of trips that the bench pages read: GeoJSON and typed arrays,
// which TripsLayer is fed, and the MF-JSON and WKB an engine answers. MEOS.js reads every
// trip of bench/data/<set>.hexwkb (ais, written by bench/prepare_ais.mjs, or stib, by
// bench/prepare_stib.mjs) and meos.js/deckgl turns it into the paths and timestamps of
// TripsLayer, one path per sequence, on one shared clock, as the files page does with
// tgeompointsToTrips; the timestamps are seconds from the earliest instant. GeoJSON and
// arrays hold the same paths, and timestamps equal as floats, which TripsLayer draws from:
//
//   <set>.geojson      one line per trip, a LineString Feature per path, its timestamps a
//                      property; every feature after the first opens with the comma that
//                      separates it from the one before, so the first N lines are the
//                      features of the first N trips
//   <set>.geojson.idx  Float64Array: the byte offset where each line ends
//   <set>.paths        Uint32Array: the number of paths up to the end of each trip
//   <set>.count        Uint32Array: the number of instants of each path
//   <set>.path         Float64Array: longitude and latitude of every instant, path after path
//   <set>.time         Float32Array: the timestamp of every instant, path after path
//   <set>.json         the time origin and range, the bounds, the counts, and the farthest
//                      a float of <set>.time lies from its timestamp, in seconds
//   <set>.mfjson.idx   Float64Array: the byte offset where each line of <set>.mfjson ends
//   <set>.wkb          the WKB of every trip as an engine sends it, in binary, each after
//                      its length (Uint32)
//   <set>.wkb.idx      Float64Array: the byte offset where each trip of <set>.wkb ends
//
// bench/serve.ts serves the first N trips of every form.
//
//   node bench/prepare_formats.mjs [ais|stib]

import { closeSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { initMeos, TGeomPoint } from 'meos.js';
import { tgeompointToTrips } from 'meos.js/deckgl';

const DATA = new URL('./data/', import.meta.url);
const SET = process.argv[2] ?? 'ais';
const file = (name) => new URL(`${SET}.${name}`, DATA);

await initMeos();
const points = readFileSync(file('hexwkb'), 'utf8').trim().split('\n')
	.map(hex => TGeomPoint.fromHexWKB(hex));
// The earliest instant of all the trips, in Unix milliseconds
const timeOrigin = points.reduce((first, p) => Math.min(first,
	...tgeompointToTrips(p, { timeOrigin: 0, timeUnit: 'milliseconds' }).map(t => t.timestamps[0])),
Infinity);
// The paths of every trip, one per sequence
const trips = points.map(p => tgeompointToTrips(p, { timeOrigin, timeUnit: 'seconds' }));
for (const p of points) p.free();
const paths = trips.flat();

let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
let instants = 0;
let last = 0;
for (const { path, timestamps } of paths) {
	instants += path.length;
	last = Math.max(last, timestamps[timestamps.length - 1]);
	for (const [x, y] of path) {
		w = Math.min(w, x); e = Math.max(e, x);
		s = Math.min(s, y); n = Math.max(n, y);
	}
}

const ends = new Uint32Array(trips.length);
const count = new Uint32Array(paths.length);
const path = new Float64Array(2 * instants);
const time = new Float32Array(instants);
const idx = new Float64Array(trips.length);
const geojson = openSync(file('geojson'), 'w');
let offset = 0;
let k = 0;
let c = 0;
let rounding = 0;
trips.forEach((trip, i) => {
	let line = '';
	for (const part of trip) {
		line += (c ? ',' : '') + JSON.stringify({
			type: 'Feature',
			geometry: { type: 'LineString', coordinates: part.path },
			properties: { timestamps: part.timestamps },
		});
		count[c++] = part.path.length;
		for (let j = 0; j < part.path.length; j++, k++) {
			path[2 * k] = part.path[j][0];
			path[2 * k + 1] = part.path[j][1];
			time[k] = part.timestamps[j];
			rounding = Math.max(rounding, Math.abs(time[k] - part.timestamps[j]));
		}
	}
	ends[i] = c;
	offset += writeSync(geojson, line + '\n');
	idx[i] = offset;
});
closeSync(geojson);
writeFileSync(file('geojson.idx'), idx);
writeFileSync(file('paths'), ends);
writeFileSync(file('count'), count);
writeFileSync(file('path'), path);
writeFileSync(file('time'), time);
{
	const name = 'mfjson';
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
	const wkb = openSync(file('wkb'), 'w');
	const ends = new Float64Array(trips.length);
	let at = 0;
	readFileSync(file('hexwkb'), 'latin1').trimEnd().split('\n').forEach((hex, i) => {
		const bytes = Buffer.from(hex, 'hex');
		at += writeSync(wkb, new Uint8Array(new Uint32Array([bytes.length]).buffer));
		at += writeSync(wkb, bytes);
		ends[i] = at;
	});
	closeSync(wkb);
	writeFileSync(file('wkb.idx'), ends);
}
writeFileSync(file('json'), JSON.stringify({
	trips: trips.length, paths: paths.length, instants, timeOrigin, timeRange: [0, last],
	bounds: [[w, s], [e, n]], rounding,
}, null, '\t') + '\n');
console.log(`${SET}: ${trips.length} trips, ${paths.length} paths, ${instants} instants, ` +
	`timestamps within ${rounding} s of their floats, written to ${DATA.pathname}`);
