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

## A Flink stream

`stream/` draws moving objects as a Flink job computes them: positions arrive over MQTT and Kafka,
a PyFlink job writes them to MobilityDB, and a websocket server feeds the deck.gl page. Its README
states how to run each part.

## A MobilityAPI stream

`stream/map/` draws what a continuous query of [MobilityAPI](https://github.com/MobilityDB/MobilityAPI)
streams: one moving feature (`/stream/map/index.html`) or a fleet of ships (`/stream/map/fleet.html`),
each position computed by MEOS.js at the clock from the vertices the stream delivers. `npm run dev`
proxies the requests of the pages to MobilityAPI at `http://localhost:8088`, or at `MFAPI_ORIGIN`.
