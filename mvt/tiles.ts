/**
 * The paths of a vector tile that asMVTGeom of MobilityDB cuts. A trip that leaves the tile and
 * comes back is one MultiLineString, whose `times` property lists the times of all its lines one
 * after the other, so each line takes its own share of them.
 */

export interface TileFeature {
	geometry: { type: string; coordinates: unknown };
	properties: Record<string, unknown> | null;
}

export interface TilePath {
	path: [number, number][];
	/** Seconds from the origin of the clock, one per vertex */
	timestamps: number[];
}

/**
 * The paths of the features of a tile, on the clock that starts at `origin`, a Unix time in
 * seconds. A trip that stays on one point in the tile has no path to draw, and is left out.
 */
export function tilePaths(features: Iterable<TileFeature>, origin: number): TilePath[] {
	const paths: TilePath[] = [];
	for (const { geometry: { type, coordinates }, properties } of features) {
		if (type !== 'LineString' && type !== 'MultiLineString') continue;
		const lines = (type === 'LineString' ? [coordinates] : coordinates) as [number, number][][];
		// The text of a PostgreSQL array: {t1,t2,...}
		const times = String(properties?.times).slice(1, -1).split(',').map(t => Number(t) - origin);
		const vertices = lines.reduce((n, line) => n + line.length, 0);
		if (times.length !== vertices)
			throw new Error(`a trip of ${vertices} vertices with ${times.length} times`);
		let first = 0;
		for (const path of lines) {
			paths.push({ path, timestamps: times.slice(first, first + path.length) });
			first += path.length;
		}
	}
	return paths;
}
