/**
 * The trips an engine answers in binary, as bench/serve.ts sends them: each its length
 * (Uint32) and its WKB. points reads them with MEOS; decodeWkb gives the arrays that
 * tpoint_coords answers for each of them, on the clock of the bench.
 */

import { TGeomPoint } from 'meos.js';
import { tgeompointToTrips, type Trip } from 'meos.js/deckgl';

export function* points(buf: ArrayBuffer): Generator<TGeomPoint> {
	const view = new DataView(buf);
	for (let at = 0; at < buf.byteLength;) {
		const length = view.getUint32(at, true);
		yield TGeomPoint.fromBinary(new Uint8Array(buf, at + 4, length));
		at += 4 + length;
	}
}

export function decodeWkb(buf: ArrayBuffer, timeOrigin: number): Trip[] {
	const trips: Trip[] = [];
	for (const point of points(buf)) {
		trips.push(...tgeompointToTrips(point, { timeOrigin, timeUnit: 'seconds' }));
		point.free();
	}
	return trips;
}
