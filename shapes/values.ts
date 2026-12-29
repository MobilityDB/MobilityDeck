/**
 * The values the shapes page draws, each derived from one trip by MEOS: the
 * circle the vehicle reaches in a few seconds at its speed, its outline turned
 * along its path, the H3 cell it is in, and its speed.
 */

import {
	FloatSpan, Geometry, TCBuffer, TFloat, TGeomPoint, TH3Index, TPose, TRGeometry,
} from 'meos.js';

// The CRS the lengths are measured in: Belgian Lambert 72, in meters, for the trips of Brussels
const METERS = 31370;
// The seconds of travel the circle shows
const REACH_SECONDS = 5;
// A vehicle 4.5 m long and 1.8 m wide, its front on the positive x axis
const OUTLINE = 'Polygon((-2.25 -0.9,2.25 -0.9,2.25 0.9,-2.25 0.9,-2.25 -0.9))';
const H3_RESOLUTION = 10;

export interface TripValues {
	trip: TGeomPoint;
	reach: TCBuffer;
	outline: TRGeometry;
	cell: TH3Index;
	speed: TFloat;
}

function known<T>(value: T | null, name: string): T {
	if (value === null) throw new Error(`the trip has no ${name}`);
	return value;
}

/**
 * The angle of a pose, counterclockwise from the x axis in ]-pi, pi], of an
 * azimuth, clockwise from the north in [0, 2 pi[: pi/2 less the azimuth, and a
 * turn more for an azimuth of 3/2 pi or above.
 */
export function poseAngle(azimuth: TFloat): TFloat {
	const angle = (from: number, to: number, less: number) => {
		using part = azimuth.atSpan(FloatSpan.make(from, to));
		return part && TFloat.tSub(less, part);
	};
	const east = angle(0, 1.5 * Math.PI, 0.5 * Math.PI);
	const west = angle(1.5 * Math.PI, 2 * Math.PI, 2.5 * Math.PI);
	return known(east ? east.merge(west) : west, 'direction');
}

/**
 * The values of a trip in longitude and latitude. Speed and direction are
 * constant between two instants, so each is taken as a linear value with a gap
 * where it changes: a point and a step value make one that turns or grows
 * between two instants. The outline has no value while the vehicle stands,
 * where it has no direction.
 */
export function tripValues(trip: TGeomPoint): TripValues {
	const planar = trip.transform(METERS);
	const speed = known(planar.speed(true), 'speed') as TFloat;
	const azimuth = known(planar.azimuth(), 'direction') as TFloat;
	const reach = speed.setInterp('linear').tMul(REACH_SECONDS);
	const pose = TPose.make(planar, poseAngle(azimuth).setInterp('linear'));
	return {
		trip,
		reach: known(TCBuffer.make(planar, reach), 'circle'),
		outline: known(TRGeometry.fromGeometryTpose(Geometry.fromText(OUTLINE, METERS),
			known(pose, 'pose')), 'outline'),
		cell: trip.toTh3index(H3_RESOLUTION) as TH3Index,
		speed,
	};
}
