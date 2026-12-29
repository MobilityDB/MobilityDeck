/**
 * The trip of a moving feature from the positions a continuous query of
 * MobilityAPI streams: one sequence of a TGeomPoint per sequence of the stream,
 * so no trip crosses a gap of its track.
 */

import { TGeomPoint, TPoint, TSequenceSet } from 'meos.js';

const EPOCH_2000_MS = Date.UTC(2000, 0, 1);

/** The timestamp of MEOS, microseconds from 2000, of milliseconds from the Unix epoch */
export const toTstz = (ms: number): bigint => BigInt(Math.round((ms - EPOCH_2000_MS) * 1000));

/** A position of a feature, with the number of its sequence */
export interface Fix { ms: number; xy: [number, number]; seq: number; }

/** The positions of one sequence of a feature, in timestamp order */
export interface Seq { ms: number[]; path: [number, number][]; }

/**
 * The sequences of a feature: its positions in timestamp order, a new sequence
 * wherever the number of the sequence changes
 */
export function sequences(fixes: Iterable<Fix>): Seq[] {
	const out: Seq[] = [];
	let no = NaN;
	for (const f of [...fixes].sort((a, b) => a.ms - b.ms)) {
		if (f.seq !== no) { out.push({ ms: [], path: [] }); no = f.seq; }
		out[out.length - 1].ms.push(f.ms);
		out[out.length - 1].path.push(f.xy);
	}
	return out;
}

/**
 * The trajectory MEOS.js builds from the coordinates of the positions
 * (tpointseq_make_coords): a sequence, or a sequence set when there are several
 */
export function trajectory(sequences: Seq[]): TGeomPoint {
	const seqs = sequences.map(s => TPoint.makeCoords(s.path.map(p => p[0]), s.path.map(p => p[1]), null,
		s.ms.map(toTstz), 4326, false, true, true, 'linear', false));
	if (seqs.length === 1) return seqs[0] as TGeomPoint;
	try {
		return TSequenceSet.make(seqs, true) as TGeomPoint;
	} finally {
		for (const s of seqs) s.free();
	}
}
