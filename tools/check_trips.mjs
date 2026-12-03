// Check the data path of the files page in Node: every trip of
// files/data/trips.hexwkb is read by MEOS.js and turned by meos.js/deckgl into
// TripsLayer data, which must keep each trip's instants, hold longitude and
// latitude, and never go back in time.
//
//   node tools/check_trips.mjs [path-of-a-trips.hexwkb]

import { readFileSync } from 'node:fs';
import { initMeos, TGeomPoint } from 'meos.js';
import { tgeompointsToTrips } from 'meos.js/deckgl';

const DATA = process.argv[2] ?? new URL('../files/data/trips.hexwkb', import.meta.url);

await initMeos();
const points = readFileSync(DATA, 'utf8').trim().split('\n')
	.map(hex => TGeomPoint.fromHexWKB(hex));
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

console.log(`${points.length} temporal points, ${trips.trips.length} paths, ` +
	`${vertices} vertices, ${end} s; ${failures} failed`);
process.exit(failures ? 1 : 0);
