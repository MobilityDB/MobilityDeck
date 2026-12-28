/**
 * The temporal point drawn for a value of a file: a tgeompoint or a tgeogpoint
 * itself, a tcbuffer by its center, each in longitude and latitude. MEOS.js
 * reads the type from the WKB, so a file may hold values of several types.
 */

import { TCBuffer, Temporal, TGeogPoint, TGeomPoint } from 'meos.js';

const LONLAT = 4326;

export function pointFromHexWKB(hex: string): TGeomPoint | TGeogPoint {
	const value = Temporal.fromHexWKB(hex);
	if (value instanceof TGeogPoint)
		return value;
	// The circles of a tcbuffer are planar, so its center is transformed, not the tcbuffer
	const point = value instanceof TCBuffer ? value.toTgeompoint() : value;
	if (!(point instanceof TGeomPoint))
		throw new TypeError(`a ${value.constructor.name} is not drawn; ` +
			'write a tnpoint as the tgeompoint its database converts it to');
	return point.SRID() === LONLAT ? point : point.transform(LONLAT);
}
