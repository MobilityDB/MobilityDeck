# MF Stream — animated map

Browser front-ends for the streaming tutorial. Two pages, both registering a
**position continuous query** on the MobilityAPI tier, subscribing to its
Server-Sent Events position stream, and animating moving features over a
[MapLibre](https://maplibre.org/) basemap with [DeckGL](https://deck.gl/). All
temporal logic runs in the browser via [MEOS.js](https://github.com/MobilityDB/MEOS.js)
(WebAssembly): the streamed vertices are assembled into a `TGeomPoint`, and
`positionAt` of `meos.js/viewer` interpolates the position at the animation clock, so a dot
moves smoothly between the vertices the stream delivers.

- **`fleet.html`** — the **animated counterpart of the DB tutorial**, over the
  same `ships` collection (the one day of Danish AIS loaded by
  MobilityAPI's [`tutorial/setup/load_ships.sql`](https://github.com/MobilityDB/MobilityAPI/blob/master/tutorial/setup/load_ships.sql)). It registers one query over the
  whole collection (`/collections/{cid}/tgsequence/queries`), which plays the
  positions of every ship, sampled every `sample` seconds, on the clock of their
  timestamps `speed` times faster than real time. Each position carries its
  ship and the number of its sequence, and MEOS.js starts a new sequence of the
  ship's `TGeomPoint` wherever that number changes, so a ship is absent over a
  gap of its AIS track rather than drawn across it. The clock follows the
  stream; the scrubber moves it within what has arrived, and once the stream
  has played once the clock loops over the whole day. A chart of the average
  speed over ground per ship type, read from `/collections/{cid}/timeseries`,
  is swept by the clock.
  A click on a ship, or on its row in the list of the ships at the clock, follows
  it, the camera easing to its position every half second; a double click on the
  row or the stop button ends it. A panel, hidden by unticking *statistics*,
  states the ships built, those at the clock, the positions read and the frame
  rate, and a ship's tooltip names it with the clock. The tier skips a client
  that falls behind the stream, so a page too busy to read it holds fewer
  positions than the stream sends; the panel states how many it holds.
- **`index.html`** — a minimal single-feature map.

## Common base with the static tutorial

The animated tutorial uses the **same data and setup script** as the static
notebook tutorial: load the `ships` collection once with
MobilityAPI's [`tutorial/setup/load_ships.sql`](https://github.com/MobilityDB/MobilityAPI/blob/master/tutorial/setup/load_ships.sql), then either notebook (request–response) or
`fleet.html` (animated) runs over it. Point the fleet at another collection,
or play it otherwise, with
`?cid=<collection>&ships=<n>&sample=<seconds>&speed=<factor>&intervalMs=<ms>`
(by default all ships, `sample=180`, `speed=600`, a day in 144 s, and
`intervalMs=100`).

## Requirements

- A browser with **WebAssembly Memory64** (Chrome/Chromium 133+ or recent
  Firefox) — MEOS.js is compiled with `MEMORY64=1`.
- **Node 22+** to run the dev server.
- The MobilityAPI tier running with a moving feature loaded (the
  `stream_demo` collection, feature `1`, by default). Build and run it per the
  [MobilityAPI README](https://github.com/MobilityDB/MobilityAPI).

## Run

From the root of MobilityDeck:

```bash
npm install
npm run build && npm run preview   # serves the production build on http://localhost:4173
```

The pages are `/stream/map/index.html` and `/stream/map/fleet.html`.

`preview` serves the bundled MEOS.js wasm as a hashed asset, so it loads
reliably; both `dev` and `preview` proxy `/collections` to the tier at
`http://localhost:8088` (override with `MFAPI_ORIGIN`).

Open the printed URL. The page registers the query, opens the stream, and
animates the feature. Point it at another feature with query parameters:

```
?cid=<collection>&fid=<feature id>&intervalMs=<pacing>
```

## How it fits

```
MobilityAPI  POST …/tgsequence/queries        → cquery link object
             GET  …/queries/{id}/stream (SSE)  → {datetime, coordinates, sequence}
                                                 (and id, over a collection)
   │  EventSource
   ▼
browser:  positions → TGeomPoint (MEOS.js/WASM) → positionAt(clock)
                    → DeckGL PathLayer (trail) + ScatterplotLayer (dot) over MapLibre
```

The tier holds no MEOS and streams only the stored positions; the browser does
the temporal interpolation.

## Windowed-aggregate speed

Alongside the position stream, `index.html` registers a windowed-aggregate query
on the feature's `speed` property (`AVG` over a `COUNT` window of the last
observations; `?aggProp=`, `?agg=` and `?window=` choose others). Each delivered
value scales the colour ramp and colours the feature's dot. The speed feed degrades silently if the property is
absent or the tier was built without the in-process aggregate engine
(`-tags meos`) — the position animation still runs.
