/**
 * The playing of a day that the pages of the bench share: `seconds` of wall clock after the
 * first frame, from the time `begin` of the day round to it, the layers of each time drawn
 * at once, and for every frame the time of the frame function and the time since the start
 * of the frame before.
 */

import type { Deck, Layer } from '@deck.gl/core';

export interface Frame {
	frame_cpu_ms: number;
	frame_interval_ms: number;
}

// Deck.setProps keeps the layers for the next tick of deck.gl's own loop, which updates
// them and redraws; the frame function updates them itself, through the layer manager
// that tick calls, so its time spans the update and the draw of the frame, as the time
// of MOVE's player spans its setData. The tick that follows finds nothing to do.
function applyLayers(deck: Deck) {
	(deck as unknown as { layerManager: { updateLayers(): void } | null })
		.layerManager?.updateLayers();
}

export async function play(deck: Deck, layers: (clock: number) => Layer[], end: number,
	seconds: number, begin = 0): Promise<{ frames: Frame[]; firstFrame: number }> {
	const frames: Frame[] = [];
	let firstFrame: number | null = null;
	let lastStart: number | null = null;
	let clock = begin;
	const speed = end / seconds;            // the whole day in `seconds` of wall clock
	let last = performance.now();

	await new Promise<void>(resolve => {
		const frame = (now: number) => {
			const t0 = performance.now();
			clock = (clock + ((now - last) / 1000) * speed) % end;
			last = now;
			deck.setProps({ layers: layers(clock) });
			applyLayers(deck);
			deck.redraw('bench');
			const t1 = performance.now();
			if (firstFrame === null) firstFrame = t1;
			frames.push({
				frame_cpu_ms: t1 - t0,
				frame_interval_ms: lastStart === null ? t1 - t0 : t0 - lastStart,
			});
			lastStart = t0;
			if ((t1 - firstFrame) / 1000 >= seconds) resolve();
			else requestAnimationFrame(frame);
		};
		requestAnimationFrame(frame);
	});
	return { frames, firstFrame: firstFrame! };
}
