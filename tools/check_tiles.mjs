// Check the paths the mvt page takes from a vector tile: each line of a trip in several parts
// keeps its own times, a trip that stays on one point draws nothing, and a trip whose times and
// vertices do not match is refused.
//
//   node tools/check_tiles.mjs

import { isDeepStrictEqual } from 'node:util';
import { tilePaths } from '../mvt/tiles.ts';

const line = (type, coordinates, times) => ({ geometry: { type, coordinates }, properties: { times } });
// Three lines of 2, 3 and 2 vertices: from the third line on, the times start after both others
const parts = [[[0, 0], [1, 0]], [[2, 0], [3, 0], [4, 0]], [[5, 0], [6, 0]]];

let failures = 0;
const check = (what, got, expected) => {
	if (isDeepStrictEqual(got, expected)) return;
	failures++;
	console.log(`FAILED: ${what}: ${JSON.stringify(got)} for ${JSON.stringify(expected)}`);
};

check('a line', tilePaths([line('LineString', parts[1], '{110,120,130}')], 100),
	[{ path: parts[1], timestamps: [10, 20, 30] }]);
check('a trip in three lines',
	tilePaths([line('MultiLineString', parts, '{101,102,103,104,105,106,107}')], 100),
	[{ path: parts[0], timestamps: [1, 2] }, { path: parts[1], timestamps: [3, 4, 5] },
		{ path: parts[2], timestamps: [6, 7] }]);
check('a trip on one point', tilePaths([line('Point', [0, 0], '{101}'),
	line('MultiPoint', parts[0], '{101,102}')], 100), []);
let refused = false;
try { tilePaths([line('LineString', parts[1], '{101,102}')], 100); } catch { refused = true; }
check('a trip with fewer times than vertices refused', refused, true);

console.log(`tiles: ${failures} failed`);
process.exit(failures ? 1 : 0);
