/**
 * One clock over stored trips and a stream. The stored trips span an extent
 * known when they are read; the stream spans from its first position to its
 * watermark, the time up to which it is complete, and grows as events arrive.
 * The clock runs through the first and then the second and never passes the
 * watermark, since beyond it a trip without a position is not yet known to
 * have none. A time between the two, which neither holds, is stepped over, so
 * the slider spends no length on it.
 *
 * Every time is in milliseconds from the Unix epoch.
 */

/** An extent of time, its bounds included */
export type Extent = [start: number, end: number];

/**
 * The clock. The one of the fleet page (stream/map/src/fleet.ts) runs over a
 * stream alone, up to its #liveEdge, the newest position less one sampling
 * interval; here the watermark the server states is that edge.
 */
export class Clock {
	/** The time of the clock, NaN until there is a trip to show */
	now = NaN;
	private readonly stored: Extent | null;
	private stream: Extent | null = null;

	constructor(stored: Extent | null) {
		this.stored = stored;
		if (stored) this.now = stored[0];
	}

	/** The watermark of the stream, or null before its first event with one */
	get watermark(): number | null {
		return this.stream ? this.stream[1] : null;
	}

	/**
	 * Take the watermark of an event and the time of its position. The watermark
	 * of a replay that starts again goes back; what the page has read stays read,
	 * so the greatest one is kept.
	 */
	arrive(time: number, watermark: number): void {
		if (Number.isNaN(watermark)) return;
		const start = Number.isNaN(time) ? watermark : Math.min(time, watermark);
		this.stream = this.stream
			? [Math.min(this.stream[0], start), Math.max(this.stream[1], watermark)]
			: [start, watermark];
		if (Number.isNaN(this.now)) this.now = this.stream[0];
	}

	/** The extents the clock runs through, in time order, one when the two meet */
	extents(): Extent[] {
		const both = [this.stored, this.stream].filter(e => e !== null)
			.sort((a, b) => a[0] - b[0]);
		if (both.length === 2 && both[1][0] <= both[0][1])
			return [[both[0][0], Math.max(both[0][1], both[1][1])]];
		return both;
	}

	/** The length of the extents, without the time between them */
	private length(): number {
		return this.extents().reduce((n, [a, b]) => n + (b - a), 0);
	}

	/** How far into the extents a time is */
	private offset(time: number): number {
		return this.extents().reduce((n, [a, b]) => n + Math.min(Math.max(time - a, 0), b - a), 0);
	}

	/** Set the clock to an offset into the extents, held within them */
	private setOffset(offset: number): void {
		const extents = this.extents();
		if (extents.length === 0) return;
		let left = Math.max(offset, 0);
		for (const [a, b] of extents) {
			if (left <= b - a) {
				this.now = a + left;
				return;
			}
			left -= b - a;
		}
		this.now = extents[extents.length - 1][1];
	}

	/** Move the clock by a time, waiting at the end for the stream to go on */
	advance(ms: number): void {
		if (!Number.isNaN(this.now)) this.setOffset(this.offset(this.now) + ms);
	}

	/** The place of the clock on a slider, from 0 to 1 */
	get fraction(): number {
		const length = this.length();
		return length > 0 ? this.offset(this.now) / length : 0;
	}

	/** Set the clock to a place on a slider, from 0 to 1 */
	seek(fraction: number): void {
		this.setOffset(fraction * this.length());
	}

	/** The place on the slider where the stored trips end and the stream alone goes on */
	get seam(): number {
		const length = this.length();
		return this.stored && length > 0 ? this.offset(this.stored[1]) / length : 0;
	}

	/** Whether the clock is past the stored trips, in what the stream alone tells */
	get live(): boolean {
		return this.stream !== null && (this.stored === null || this.now > this.stored[1]);
	}
}
