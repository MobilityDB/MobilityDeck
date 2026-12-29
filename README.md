# MobilityDeck
Integration of MobilityDB with the data visualization framework Deck.gl

![trips_white](https://user-images.githubusercontent.com/26899974/147404223-af4fd3cb-bec3-4a0b-a1a2-6fe90368bab8.gif)

This work was realized by Fabrício Ferreira da Silva in his [Master's Thesis](https://docs.mobilitydb.com/pub/MobilityDB-Kepler.pdf).

## Trips from a file

`files/` draws the BerlinMOD trips MobilityDB ships for the MEOS examples
(`meos/examples/data/berlinmod_trips.csv`) with deck.gl 9 over MapLibre. Every trip is a temporal
point that [MEOS.js](https://github.com/MobilityDB/MEOS.js) reads from its hex WKB in the browser,
and `meos.js/deckgl` turns the trips into the paths and timestamps of `TripsLayer` on one shared
clock, so the page holds no temporal logic of its own.

It needs Node 22 or later and a browser with WebAssembly Memory64 (Chrome or Chromium 133 or
later, or a recent Firefox).

```bash
npm install
npm run data    # files/data/trips.hexwkb, the trips transformed once to longitude and latitude
npm test        # the trips read and turned into TripsLayer data in Node
npm run dev     # then open /files/
```

`npm run data` reads the trips of the MobilityDB commit it names; give it the path or URL of
another `berlinmod_trips.csv` to draw that one.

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

## A Flink stream

`stream/` draws moving objects as a Flink job computes them: positions arrive over MQTT and Kafka,
a PyFlink job writes them to MobilityDB, and a websocket server feeds the deck.gl page. Its README
states how to run each part.

## A MobilityAPI stream

`stream/map/` draws what a continuous query of [MobilityAPI](https://github.com/MobilityDB/MobilityAPI)
streams: one moving feature (`/stream/map/index.html`) or a fleet of ships (`/stream/map/fleet.html`),
each position computed by MEOS.js at the clock from the vertices the stream delivers. `npm run dev`
proxies the requests of the pages to MobilityAPI at `http://localhost:8088`, or at `MFAPI_ORIGIN`.
