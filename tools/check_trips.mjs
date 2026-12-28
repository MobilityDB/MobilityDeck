// Check the data path of the files page in Node: every trip of
// files/data/trips.hexwkb is read by MEOS.js and turned by meos.js/deckgl into
// TripsLayer data, which must keep each trip's instants, hold longitude and
// latitude, and never go back in time. The first trip written as each type the
// page reads gives the path of the trip, and a type it does not draw is refused.
//
//   node tools/check_trips.mjs [path-of-a-trips.hexwkb]

import { readFileSync } from 'node:fs';
import { initMeos, TCBuffer, TFloat, TGeomPoint } from 'meos.js';
import { tgeompointsToTrips } from 'meos.js/deckgl';
import { pointFromHexWKB } from '../files/trips.ts';

const DATA = process.argv[2] ?? new URL('../files/data/trips.hexwkb', import.meta.url);

await initMeos();
const points = readFileSync(DATA, 'utf8').trim().split('\n')
	.map(pointFromHexWKB);
const trips = tgeompointsToTrips(points, { timeUnit: 'seconds' });

let failures = 0;
const fail = (what) => { failures++; console.log(`FAILED: ${what}`); };

const instants = points.reduce((n, p) => n + p.numInstants(), 0);
const vertices = trips.trips.reduce((n, t) => n + t.path.length, 0);
if (points.some(p => p.SRID() !== 4326)) fail('a trip not in SRID 4326');
if (vertices !== instants)
	fail(`${vertices} vertices drawn for ${instants} instants`);
trips.trips.forEach((t, i) => {
	if (t.path.length !== t.timestamps.length)
		fail(`trip ${i}: ${t.path.length} positions, ${t.timestamps.length} timestamps`);
	if (t.path.some(([x, y]) => !(x > -180 && x < 180 && y > -90 && y < 90)))
		fail(`trip ${i}: a position outside longitude and latitude`);
	if (t.timestamps.some((s, k) => k > 0 && s < t.timestamps[k - 1]))
		fail(`trip ${i}: time goes back`);
});
const [start, end] = trips.timeRange;
if (!(start === 0 && end > 0)) fail(`time range [${start}, ${end}]`);

// The first trip as a tgeompoint in SRID 3857, as a tgeogpoint and as the center of a
// tcbuffer, whose coordinates may differ from the trip's by the rounding of a transform
const WKB_EXTENDED = 0x04;
const trip = points[0];
const planar = trip.transform(3857);
const [xs, ys] = planar.coords();
const circles = TCBuffer.fromText('SRID=3857;[' + xs.slice(0, 50).map((x, i) =>
	`Cbuffer(Point(${x} ${ys[i]}),${10 + i})@${new Date(i * 60000).toISOString()}`).join(', ') + ']');
const [tx, ty] = trip.coords();
for (const [type, value] of Object.entries(
	{ tgeompoint: planar, tgeogpoint: trip.toTgeogpoint(), tcbuffer: circles })) {
	const [x, y] = pointFromHexWKB(value.asHexWKB(WKB_EXTENDED)).coords();
	if (x.length !== value.numInstants())
		fail(`${type}: ${x.length} positions for ${value.numInstants()} instants`);
	if (x.some((xi, i) => Math.abs(xi - tx[i]) > 1e-9 || Math.abs(y[i] - ty[i]) > 1e-9))
		fail(`${type}: a path other than the trip's`);
}
try {
	pointFromHexWKB(TFloat.fromText('[1@2026-01-01, 2@2026-01-02]').asHexWKB(WKB_EXTENDED));
	fail('a tfloat drawn as a trip');
} catch (err) {
	if (!(err instanceof TypeError)) throw err;
}

console.log(`${points.length} temporal points, ${trips.trips.length} paths, ` +
	`${vertices} vertices, ${end} s; ${failures} failed`);
process.exit(failures ? 1 : 0);
