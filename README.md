# MobilityDeck
Integration of MobilityDB with the data visualization framework Deck.gl

![trips_white](https://user-images.githubusercontent.com/26899974/147404223-af4fd3cb-bec3-4a0b-a1a2-6fe90368bab8.gif)

This work was realized by Fabrício Ferreira da Silva in his [Master's Thesis](https://docs.mobilitydb.com/pub/MobilityDB-Kepler.pdf).

## Trips from a file or a collection

`files/` draws the BerlinMOD trips MobilityDB ships for the MEOS examples
(`meos/examples/data/berlinmod_trips.csv`) with deck.gl 9 over MapLibre. Every trip is a temporal
point that [MEOS.js](https://github.com/MobilityDB/MEOS.js) reads from its hex WKB in the browser,
and `meos.js/deckgl` turns the trips into the paths and timestamps of `TripsLayer` on one shared
clock, so the page holds no temporal logic of its own.

It needs Node 22 or later and a browser with WebAssembly Memory64 (Chrome or Chromium 133 or
later, or a recent Firefox). The pages use a MEOS.js newer than its last release, which
`npm run meosjs` builds with Docker into `vendor/meos.js`, once for each commit
`tools/build_meosjs.sh` names.

```bash
npm run meosjs  # vendor/meos.js, some minutes the first time
npm install
npm run data    # files/data/trips.hexwkb, the trips transformed once to longitude and latitude
npm test        # the trips read and turned into TripsLayer data in Node
npm run dev     # then open /files/
```

`npm run data` reads the trips of the MobilityDB commit it names; give it the path or URL of
another `berlinmod_trips.csv` to draw that one.

With `?cid=<collection>` the page draws the moving features of that collection of
[MobilityAPI](https://github.com/MobilityDB/MobilityAPI) instead, in whatever coordinate system it
states. The dev and preview servers proxy `/collections` to MobilityAPI at `http://localhost:8088`,
or at `MFAPI_ORIGIN`. MobilityAPI serves the collections of MobilityDB and of the other engines it
has a backend for.

To draw values of your own, write them one per line to `files/data/trips.hexwkb` as
`asHexEWKB` gives them, with their SRID. A `tgeompoint` and a `tgeogpoint` are drawn as they are, a
`tcbuffer` by its center. A `tnpoint` holds a position on a road network that the page does not
have, so convert it in the database, `asHexEWKB(trip::tgeompoint)`.

## Trips from vector tiles

`mvt/` draws the same trips from the vector tiles MobilityDB cuts, so a map loads the trips of the
area it shows and of the hours its clock is in, whatever their number. `mvt/trips.sql` loads the
trips and creates `trips_mvt`, a function that [pg_tileserv](https://github.com/CrunchyData/pg_tileserv)
publishes: a tile of one area and one period, cut by `atTime` and `asMVTGeom` and encoded by
`ST_AsMVT`. The page asks the hour its clock is in and the next one, and drops an hour once its
trails have faded.

It needs MobilityDB 1.4 (its master) and pg_tileserv.

```bash
npm run data                                         # the trips, as above
createdb mvt
psql -d mvt -f mvt/trips.sql < files/data/trips.hexwkb
DATABASE_URL="host=localhost dbname=mvt" pg_tileserv
npm run dev                                          # then open /mvt/
```

`VITE_TILESERV` names a pg_tileserv other than `http://localhost:7800`. To draw other trips, give
`mvt/trips.sql` their file and set the bounds and the days at the top of `mvt/main.ts`.

A tile keeps the path of a trip to its own resolution and the time of each vertex it keeps, in whole
seconds. `asMVTGeom` simplifies a trip in step with its time, so a vehicle keeps its speeds and its
stops; a tile cannot repeat a vertex, so a stop ends one line and the next line starts when the
vehicle moves on. With its argument `syncdist` false, `asMVTGeom` simplifies the shape of the path
alone, which gives a map that shows no time fewer vertices. `files/` draws every instant.

## The shapes of a trip

`shapes/` draws the types beyond points along one trip: a `tcbuffer` as the circle the vehicle
reaches in five seconds at its speed, a `trgeometry` as the outline of the vehicle turned along its
path, a `th3index` as the H3 cell it is in, and a `tfloat`, its speed, as a chart whose cursor
follows the clock. MEOS.js derives the four values from the trip in the browser
(`shapes/values.ts`); at each frame `shapesAt` of `meos.js/deckgl` answers their shapes, each
computed by MEOS, and `shapesLayer` draws them. A vehicle at rest has no direction, so only its cell
and its trail are drawn.

It reads the same trips as `files/`: `npm run data`, then `npm run dev` and open `/shapes/`.

## A Flink stream

`stream/` draws moving objects as a Flink job computes them: positions arrive over MQTT and Kafka,
a PyFlink job writes them to MobilityDB, and a websocket server feeds the deck.gl page. Its README
states how to run each part.

## A MobilityAPI stream

`stream/map/` draws what a continuous query of [MobilityAPI](https://github.com/MobilityDB/MobilityAPI)
streams: one moving feature (`/stream/map/index.html`) or a fleet of ships (`/stream/map/fleet.html`),
each position computed by MEOS.js at the clock from the vertices the stream delivers. `npm run dev`
proxies the requests of the pages to MobilityAPI at `http://localhost:8088`, or at `MFAPI_ORIGIN`.

## Stored and live trips on one clock

`live/` draws the trips a collection of MobilityAPI stores and the trips a continuous query streams,
on one clock: the slider passes from the stored trips to the live ones and steps over the time neither
holds. MEOS.js holds both as temporal points, reads the stored ones in the coordinate system of the
collection and transforms them to longitude and latitude. The clock stops at the watermark, the time up
to which the stream is complete, and goes on as the watermark does. A ship without a position at the
clock, inside a gap of its track or past its last position, is drawn hollow at the last one received.

`npm run dev`, then open `/live/?stored=<collection>&live=<collection>`. `sample` asks for a position
every so many seconds, `speed` for a replay so many times faster than the time of the trips, 60 by
default. The page reads the member `watermark` of the events and the crs of the binary answers.
