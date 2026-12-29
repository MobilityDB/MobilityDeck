/**
 * The trips a continuous query over a collection of MobilityAPI streams, as the
 * page draws them on its clock. Each event is one position of one feature with
 * the watermark of the stream, the time up to which the stream is complete.
 */

import type { TGeomPoint } from 'meos.js';
import { positionAt } from 'meos.js/viewer';
import { sequences, toTstz, trajectory, type Fix, type Seq } from '../stream/map/src/sequences.ts';

/** An event of the query (api/streaming-asyncapi.yaml of MobilityAPI) */
export interface PositionEvent {
	id: string | number;
	datetime: string;
	coordinates: [number, number];
	sequence: number;
	watermark?: string;
}

interface LiveTrip {
	fixes: Map<number, Fix>;
	seqs: Seq[];
	point: TGeomPoint | null;
	stale: boolean;
}

/** Where a feature of the stream is at the clock */
export interface Head {
	id: string;
	position: [number, number];
	/** Whether MEOS answers the position; otherwise it is the last one received before the clock */
	known: boolean;
	/** The time of the position when it is the last one received */
	since: number;
}

export class LiveTrips {
	private readonly trips = new Map<string, LiveTrip>();

	get size(): number {
		return this.trips.size;
	}

	/**
	 * Take an event, and answer the time of its position and its watermark, each
	 * NaN when the event has none that can be read
	 */
	take(event: PositionEvent): { time: number; watermark: number } {
		const time = Date.parse(event.datetime);
		const watermark = Date.parse(event.watermark ?? '');
		if (Number.isNaN(time)) return { time, watermark };
		const id = String(event.id);
		let trip = this.trips.get(id);
		if (!trip) {
			trip = { fixes: new Map(), seqs: [], point: null, stale: false };
			this.trips.set(id, trip);
		}
		if (!trip.fixes.has(time)) {
			trip.fixes.set(time, {
				ms: time, xy: [event.coordinates[0], event.coordinates[1]], seq: event.sequence,
			});
			trip.stale = true;
		}
		return { time, watermark };
	}

	/** Build in MEOS.js the trips whose positions arrived, and answer whether there are any */
	rebuild(): boolean {
		let changed = false;
		for (const trip of this.trips.values()) {
			if (!trip.stale) continue;
			const seqs = sequences(trip.fixes.values());
			const point = trajectory(seqs);
			trip.point?.free();
			trip.point = point;
			trip.seqs = seqs;
			trip.stale = false;
			changed = true;
		}
		return changed;
	}

	/** The temporal points built, which stay owned by the trips */
	points(): TGeomPoint[] {
		return [...this.trips.values()].flatMap(t => (t.point ? [t.point] : []));
	}

	/** The features with a position at the clock or before it */
	headsAt(ms: number): Head[] {
		const heads: Head[] = [];
		for (const [id, trip] of this.trips) {
			if (!trip.point) continue;
			const position = positionAt(trip.point, toTstz(ms));
			if (position) {
				heads.push({ id, position, known: true, since: ms });
				continue;
			}
			const before = trip.seqs.findLast(s => s.ms[0] <= ms);
			if (before) {
				const last = before.path.length - 1;
				heads.push({ id, position: before.path[last], known: false, since: before.ms[last] });
			}
		}
		return heads;
	}
}
