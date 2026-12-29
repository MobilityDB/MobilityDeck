// Check the clock that runs from stored trips into a stream: it steps over the
// time neither holds, never passes the watermark, waits there and goes on when
// the watermark does, and the slider gives back the time it is set to. Then check
// the live trips: MEOS answers a feature's position between two that arrived, and
// inside a gap or past its last position the feature is at the last one received.
//
//   node tools/check_clock.mjs

import { initMeos } from 'meos.js';
import { Clock } from '../live/clock.ts';
import { LiveTrips } from '../live/stream.ts';

let failures = 0;
const equal = (what, got, expected) => {
	if (JSON.stringify(got) === JSON.stringify(expected)) return;
	failures++;
	console.log(`FAILED: ${what}: ${JSON.stringify(got)}, not ${JSON.stringify(expected)}`);
};

// Stored trips over [0, 100] and a stream that starts at 1000
const clock = new Clock([0, 100]);
equal('the clock starts at the stored trips', clock.now, 0);
clock.advance(150);
equal('without a stream the clock waits at the end', [clock.now, clock.live], [100, false]);
clock.arrive(1000, 1000);
clock.arrive(1050, 1050);
equal('the time neither holds is no extent', clock.extents(), [[0, 100], [1000, 1050]]);
clock.advance(20);
equal('the clock steps from the stored trips to the stream', [clock.now, clock.live], [1020, true]);
clock.advance(500);
equal('the clock waits at the watermark', clock.now, 1050);
clock.arrive(1040, 1050);
equal('a position that arrives late leaves the watermark', clock.watermark, 1050);
clock.arrive(1100, 1100);
clock.advance(500);
equal('the clock goes on with the watermark', clock.now, 1100);
clock.arrive(1000, 1000);
equal('a replay that starts again leaves the watermark', clock.watermark, 1100);
clock.arrive(NaN, NaN);
equal('an event without a watermark leaves it', clock.watermark, 1100);
equal('the stored trips take half of the slider', clock.seam, 0.5);
for (const [fraction, time] of [[0, 0], [0.25, 50], [0.75, 1050], [1, 1100]]) {
	clock.seek(fraction);
	equal(`the slider at ${fraction}`, [clock.now, clock.fraction], [time, fraction]);
}

// A stream that starts within the stored trips goes on from them
const meeting = new Clock([0, 100]);
meeting.arrive(50, 50);
equal('a stream within the stored trips', meeting.extents(), [[0, 100]]);
meeting.arrive(150, 150);
equal('a stream past the stored trips', meeting.extents(), [[0, 150]]);

// A stream alone
const alone = new Clock(null);
equal('no trip, no time', [alone.now, alone.fraction, alone.watermark], [NaN, 0, null]);
alone.advance(10);
alone.arrive(5, 5);
equal('a stream alone starts the clock', [alone.now, alone.live], [5, true]);

// A feature whose track has a gap from 08:10 to 08:20, its positions out of order,
// and one with a single position
await initMeos();
const at = time => `2026-01-01T${time}:00Z`;
const ms = time => Date.parse(at(time));
const live = new LiveTrips();
const event = (id, time, x, sequence, watermark = time) =>
	live.take({ id, datetime: at(time), coordinates: [x, 50], sequence, watermark: at(watermark) });
event(1, '08:10', 2, 1);
equal('an event answers its time and its watermark', event(1, '08:00', 1, 1, '08:10'),
	{ time: ms('08:00'), watermark: ms('08:10') });
event(1, '08:20', 5, 2);
event(1, '08:30', 6, 2);
event(2, '08:05', 9, 1);
equal('the trips are built once their positions arrive', [live.rebuild(), live.rebuild(), live.size], [true, false, 2]);
event(1, '08:30', 7, 2);
equal('a position that arrives again changes no trip', live.rebuild(), false);
const heads = time => live.headsAt(ms(time)).map(h => [h.id, h.position[0], h.known, h.since === ms(time)]);
equal('before the first position', heads('07:59'), []);
equal('between two positions', heads('08:05'), [['1', 1.5, true, true], ['2', 9, true, true]]);
equal('inside the gap', heads('08:15'), [['1', 2, false, false], ['2', 9, false, false]]);
equal('after the gap', heads('08:25'), [['1', 5.5, true, true], ['2', 9, false, false]]);
equal('past the last position', live.headsAt(ms('08:40')).map(h => [h.known, h.since]),
	[[false, ms('08:30')], [false, ms('08:05')]]);

console.log(`the clock over stored trips and a stream; ${failures} failed`);
process.exit(failures ? 1 : 0);
