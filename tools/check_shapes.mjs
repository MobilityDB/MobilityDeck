/**
 * Checks what the shapes page draws, in Node: the values of the first trip
 * (shapes/values.ts) and their shapes at every instant, against the position,
 * the speed and the direction of the trip itself.
 */

import { readFileSync } from 'node:fs';
import { initMeos, TFloat, TGeomPoint } from 'meos.js';
import { shapesAt, valueSeries } from 'meos.js/deckgl';
import { poseAngle, tripValues } from '../shapes/values.ts';

const DATA = new URL('../files/data/trips.hexwkb', import.meta.url);

let failures = 0;
const fail = message => { failures++; console.error(`FAIL ${message}`); };
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;

await initMeos();
const trip = TGeomPoint.fromHexWKB(readFileSync(DATA, 'utf8').split('\n')[0]);
const { reach, outline, cell, speed } = tripValues(trip);

// An azimuth of the north, the east, the south and the west, and the angles they are
const winds = TFloat.fromText('Interp=Step;[0@2026-01-01, 1.5707963267948966@2026-01-02, ' +
	'3.141592653589793@2026-01-03, 4.71238898038469@2026-01-04, 6@2026-01-05]');
const angles = valueSeries(poseAngle(winds)).flatMap(s => s.values);
for (const angle of [Math.PI / 2, 0, -Math.PI / 2, Math.PI, 2.5 * Math.PI - 6])
	if (!angles.some(a => near(a, angle, 1e-6))) fail(`no angle ${angle} in ${angles}`);

const times = trip.timestamps();
const [xs, ys] = trip.coords();
const speeds = valueSeries(speed, { precision: 15 }).flatMap(s => s.values);
if (speeds.length !== times.length) fail(`${speeds.length} speeds for ${times.length} instants`);

// Between two instants the vehicle is on the segment between their positions, its circle
// has the radius of its speed and its outline the length of the vehicle along the segment
const M_LAT = 111250, M_LON = 111320 * Math.cos(50.85 * Math.PI / 180);
const seen = { circle: 0, polygon: 0, hexagon: 0 };
let still = 0;
for (let i = 0; i + 1 < times.length; i++) {
	const t = (times[i] + times[i + 1]) / 2n;
	const [x, y] = [(xs[i] + xs[i + 1]) / 2, (ys[i] + ys[i + 1]) / 2];
	for (const shape of shapesAt([reach, outline, cell], t)) {
		seen[shape.type]++;
		if (shape.type === 'circle') {
			if (!near(shape.center[0], x, 1e-6) || !near(shape.center[1], y, 1e-6))
				fail(`instant ${i}: a circle at ${shape.center}, the vehicle at ${x} ${y}`);
			if (!near(shape.radius, 5 * speeds[i], 0.01 + 0.005 * speeds[i]))
				fail(`instant ${i}: a radius of ${shape.radius} m at ${speeds[i]} m/s`);
		}
		if (shape.type === 'polygon') {
			const [a, b, c, d] = shape.polygon[0];
			const [dx, dy] = [(b[0] - a[0]) * M_LON, (b[1] - a[1]) * M_LAT];
			const [ux, uy] = [(xs[i + 1] - xs[i]) * M_LON, (ys[i + 1] - ys[i]) * M_LAT];
			const cos = (dx * ux + dy * uy) / (Math.hypot(dx, dy) * Math.hypot(ux, uy));
			if (!near(Math.hypot(dx, dy), 4.5, 0.05)) fail(`instant ${i}: ${Math.hypot(dx, dy)} m long`);
			if (Math.hypot(ux, uy) > 0.1 && cos < 0.999) fail(`instant ${i}: turned from its path, ${cos}`);
			if (!near((a[0] + c[0]) / 2, x, 1e-6) || !near((b[1] + d[1]) / 2, y, 1e-6))
				fail(`instant ${i}: an outline away from the vehicle`);
		}
	}
	if (speeds[i] === 0) still++;
}
const spans = times.length - 1;
if (seen.circle !== spans || seen.hexagon !== spans || seen.polygon !== spans - still)
	fail(`${JSON.stringify(seen)} for ${spans} spans of time, ${still} at rest`);

console.log(`${spans} spans of time, ${still} at rest: ${JSON.stringify(seen)}; ${failures} failed`);
process.exit(failures ? 1 : 0);
