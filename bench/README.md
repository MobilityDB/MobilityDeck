# Frame and load times

The bench measures how fast deck.gl loads and plays the same trips in different forms, over two sets
of trips of the MobilityDB workshop:

- `ais`, the ships of one day (Danish Maritime Authority, 1 June 2023): 5439 trips and 7 516 525
  instants, few trips of many instants;
- `stib`, the bus, tram and metro runs of one day in Brussels (STIB-MIVB, 16 November 2026, collected
  by [MobilityTwin.Brussels](https://mobilitytwin.brussels), doi 10.1145/3589132.3625634): 23 875
  trips and 1 513 338 instants, many trips of few instants, some with gaps. The STIB chapter of the
  workshop names the file of the day.

```bash
npm run bench:data -- <the AIS file of the day>            # the trips of ais
node bench/prepare_stib.mjs <stib_2026-11-16.parquet>      # the trips of stib
npm run bench:formats -- ais                               # the forms the pages read
npm run bench -- --set ais                                 # every size, 5 runs of each form
```

Under WSL the browser needs an X display (`DISPLAY`) to draw on the GPU; `bench/run.mjs` states it.

The tables of the first two sections are those of the ships; the vehicles follow.

## GeoJSON against typed arrays

`TripsLayer` fed GeoJSON features against the same layer fed typed arrays (`Float64Array` paths,
`Float32Array` timestamps, start indices). Medians of 5 runs of each form, the two forms taking
turns, on an NVIDIA GeForce RTX 3060 Laptop GPU under WSL. The machine ran other work, so the
ratio of the two forms is the result, not the times. The load is the fetch, the parse and the
first frame.

| Trips | Instants | Load, GeoJSON | Load, arrays | Ratio of a round, lowest to highest | Frame interval, GeoJSON | Frame interval, arrays |
|---:|---:|---:|---:|---:|---:|---:|
| 100 | 125 182 | 442 ms | 237 ms | 1.19 to 2.07 | 16.7 ms | 16.7 ms |
| 250 | 317 923 | 473 ms | 319 ms | 0.91 to 1.91 | 16.7 ms | 16.7 ms |
| 500 | 469 884 | 482 ms | 390 ms | 1.14 to 2.01 | 16.7 ms | 16.7 ms |
| 1000 | 726 392 | 605 ms | 464 ms | 1.29 to 2.19 | 16.7 ms | 17.1 ms |
| 2000 | 2 035 381 | 1986 ms | 710 ms | 1.85 to 4.10 | 19.2 ms | 17.4 ms |
| 5000 | 6 583 644 | 8007 ms | 2434 ms | 1.92 to 4.75 | 39.9 ms | 41.6 ms |
| 5439 | 7 516 525 | 17 224 ms | 3357 ms | 4.17 to 6.13 | 54.2 ms | 59.2 ms |

Typed arrays load faster, by more as the trips grow, and need no parse. Once loaded, the two forms
play alike.

## MF-JSON against the arrays of `tpoint_coords`

The trips as an engine answers them, decoded in the browser by `meos.js/deckgl` into the same paths
and timestamps: their MF-JSON, which JavaScript parses, or their WKB in binary, which MEOS reads and
whose `tpoint_coords` answers the arrays of coordinates and timestamps.

```bash
npm run bench -- --formats mfjson,wkb
```

The measures are those of the section above, on the same GPU, the machine running little else. The
decoder is `meos.js/deckgl` of MEOS.js main at `7533d91c`, over the MEOS.js 2.0.0-beta.1 that
`package.json` names. The decoder of that release calls MEOS once per timestamp, which makes the
arrays slower than these figures.

| Trips | Instants | Load, MF-JSON | Load, `tpoint_coords` | Ratio of a round, lowest to highest | Decoding, MF-JSON | Decoding, `tpoint_coords` |
|---:|---:|---:|---:|---:|---:|---:|
| 100 | 125 182 | 277 ms | 241 ms | 1.03 to 1.18 | 92 ms | 85 ms |
| 250 | 317 923 | 570 ms | 493 ms | 1.15 to 1.24 | 218 ms | 182 ms |
| 500 | 469 884 | 702 ms | 601 ms | 0.91 to 1.22 | 334 ms | 242 ms |
| 1000 | 726 392 | 996 ms | 792 ms | 1.04 to 1.26 | 487 ms | 376 ms |
| 2000 | 2 035 381 | 2580 ms | 2088 ms | 1.19 to 1.47 | 1309 ms | 959 ms |
| 5000 | 6 583 644 | 10 205 ms | 8672 ms | 1.09 to 1.28 | 4272 ms | 2982 ms |
| 5439 | 7 516 525 | 12 531 ms | 10 622 ms | 0.76 to 1.49 | 4878 ms | 3519 ms |

The arrays of `tpoint_coords` load first in 33 of the 35 rounds, and the WKB takes 0.63 of the bytes
of the MF-JSON. Once loaded, the two play alike. The files page reads its trips through
`tpoint_coords`.

## The vehicles of Brussels

The same two comparisons over `stib`, on the same GPU, the machine running little else.

```bash
npm run bench -- --set stib
npm run bench -- --set stib --formats mfjson,wkb
```

GeoJSON against typed arrays:

| Trips | Instants | Load, GeoJSON | Load, arrays | Ratio of a round, lowest to highest |
|---:|---:|---:|---:|---:|
| 100 | 6625 | 153 ms | 163 ms | 0.82 to 1.04 |
| 250 | 15 942 | 177 ms | 173 ms | 0.91 to 1.11 |
| 500 | 32 874 | 184 ms | 183 ms | 0.97 to 1.08 |
| 1000 | 63 287 | 219 ms | 189 ms | 1.11 to 1.71 |
| 2000 | 125 168 | 264 ms | 204 ms | 1.24 to 1.35 |
| 5000 | 310 341 | 393 ms | 225 ms | 1.60 to 1.78 |
| 23 875 | 1 513 338 | 1312 ms | 385 ms | 3.06 to 3.55 |

MF-JSON against the arrays of `tpoint_coords`, with the decoder of the section above:

| Trips | Instants | Load, MF-JSON | Load, `tpoint_coords` | Ratio of a round, lowest to highest |
|---:|---:|---:|---:|---:|
| 100 | 6625 | 134 ms | 138 ms | 0.89 to 1.00 |
| 250 | 15 942 | 146 ms | 144 ms | 0.96 to 1.06 |
| 500 | 32 874 | 161 ms | 160 ms | 0.98 to 1.01 |
| 1000 | 63 287 | 206 ms | 190 ms | 1.06 to 1.12 |
| 2000 | 125 168 | 288 ms | 246 ms | 1.13 to 1.18 |
| 5000 | 310 341 | 544 ms | 422 ms | 1.21 to 1.30 |
| 23 875 | 1 513 338 | 2150 ms | 1630 ms | 1.14 to 1.40 |

Up to 500 trips the forms load alike. From 1000 trips on, the typed arrays and the arrays of
`tpoint_coords` load first in every round, by more as the trips grow. Every form plays at 60 frames
per second at every size.

## A period of the trips, by the browser or by the engine

The trips of a period of two hours, cut to it and simplified (`atTime`, then
`douglasPeuckerSimplify` with a tolerance of 0.0001 degrees), as a viewer asks for them when its
user picks a period. The browser computes them with MEOS.js on the trips it holds; the engine,
MobilityDB, computes them with the same two functions, and the browser fetches the answer in WKB and
decodes it. Both end with the arrays `TripsLayer` reads, and nothing is drawn.

```bash
export PGHOST=<host> PGUSER=<user> PGDATABASE=<database>        # a database for the bench
psql -v set=ais -f bench/engine.sql < bench/data/ais.hexwkb     # the trips in MobilityDB
npm run bench:period -- --set ais
```

Medians over the 12 periods of the day and 3 runs of each size, the two ways taking turns at going
first, after a round that warms them up. *Ratio* is the time of the browser over that of the engine
for the whole day, the lowest and the highest of the runs. *Held once* is what the browser fetches
and decodes before its first period.

| Set | Trips | Browser | Engine | Ratio | of it, the query | Answer of the engine | Held once |
|---|---:|---:|---:|---:|---:|---:|---:|
| `ais` | 100 | 41 ms | 36 ms | 1.03 to 1.07 | 31 ms | 73 KiB | 98 ms, 3.5 MiB |
| `ais` | 250 | 112 ms | 88 ms | 1.17 to 1.23 | 79 ms | 201 KiB | 242 ms, 8.8 MiB |
| `ais` | 500 | 161 ms | 143 ms | 1.06 to 1.16 | 125 ms | 285 KiB | 415 ms, 13.0 MiB |
| `ais` | 1000 | 197 ms | 186 ms | 1.08 to 1.09 | 167 ms | 434 KiB | 463 ms, 20.1 MiB |
| `ais` | 2000 | 425 ms | 425 ms | 1.11 to 1.22 | 385 ms | 1007 KiB | 1347 ms, 56.3 MiB |
| `ais` | 5000 | 1467 ms | 1297 ms | 1.12 to 1.18 | 1166 ms | 3728 KiB | 3525 ms, 182.2 MiB |
| `ais` | 5439 | 1667 ms | 1494 ms | 1.10 to 1.14 | 1351 ms | 4401 KiB | 3334 ms, 208.0 MiB |
| `stib` | 100 | 1.8 ms | 5.8 ms | 0.36 to 0.36 | 2.5 ms | 13 KiB | 19 ms, 0.2 MiB |
| `stib` | 250 | 3.2 ms | 7.6 ms | 0.49 to 0.53 | 4.2 ms | 33 KiB | 25 ms, 0.4 MiB |
| `stib` | 500 | 8.3 ms | 13 ms | 0.67 to 0.69 | 7.8 ms | 79 KiB | 39 ms, 0.9 MiB |
| `stib` | 1000 | 14 ms | 19 ms | 0.69 to 0.73 | 13 ms | 150 KiB | 65 ms, 1.8 MiB |
| `stib` | 2000 | 30 ms | 37 ms | 0.75 to 0.77 | 26 ms | 323 KiB | 98 ms, 3.5 MiB |
| `stib` | 5000 | 72 ms | 92 ms | 0.79 to 0.81 | 62 ms | 782 KiB | 227 ms, 8.7 MiB |
| `stib` | 23 875 | 422 ms | 422 ms | 1.00 to 1.01 | 224 ms | 3845 KiB | 841 ms, 42.3 MiB |

The engine answers the ships first, by 3 to 23 % over a day; the browser answers up to 5000 vehicles
first, and the two take as long on all of them. The browser's way holds the main thread for its whole
time, so the map stands still meanwhile, 1.7 s for all ships; the engine's way holds it for the
decoding alone, 0.11 s. The browser and the engine run on one machine, so the times hold no delay of
a network: over one, the engine's way adds the transfer of each answer, and the browser's way that of
the whole trips, once.

The two ways answer the same instants at the same coordinates, bit for bit, but for one path of the
45 016 of the ships: two of its instants stand equally far from the line within the rounding of the
distances, and each way keeps another one. MobilityDB #4190 decides these distances exactly; both
versions measured precede it.

The engine is MobilityDB 1.4.0-beta1 on PostgreSQL 18.3 with a GiST index on the trips, one
connection and `shared_buffers` of 1 GB; the browser runs MEOS.js 2.0.0-beta.1 with the decoder
stated above.

## Tiles cut by space, or by space and time

The trips in the tiles of a map, as MobilityDB cuts them: by `spaceSplit`, a tile holding its trips
of the whole day, or by `spaceTimeSplit`, a tile holding two hours of them. The page asks the tiles
its map shows in WKB, decodes them as above, and draws a `TripsLayer` per tile. It opens at 08:00 and
plays the 24 hours that follow in 20 s. Cut by space, every tile comes before the first frame. Cut by
space and time, the tiles of 08:00 to 10:00 come before it, those of the next two hours while a period
plays, and a period leaves once its trails have faded.

```bash
psql -v set=ais -v zoom=5 -f bench/tiles.sql       # after bench/engine.sql; -v set=stib -v zoom=12
npm run bench -- --set ais --formats space,time --runs 3 --seconds 20
npm run bench -- --set ais --formats space,time --runs 3 --seconds 20 --sizes 0 --view near
```

Medians of 3 runs of each form, the two taking turns, on the GPU above, the machine running little
else. The load goes from the list of the tiles to the end of the first frame. *Near* is the map closer
to a part of the set, the Danish straits or the centre of Brussels.

| Set | Trips | Load, space | Load, space and time | Ratio of a round, lowest to highest | Before the first frame, space | Before the first frame, space and time | Frame interval, space | Frame interval, space and time | Longest interval, space | Longest interval, space and time |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `ais` | 100 | 296 ms | 220 ms | 1.2 to 1.5 | 3.5 MiB | 0.4 MiB | 16.6 ms | 16.7 ms | 42 ms | 81 ms |
| `ais` | 250 | 519 ms | 239 ms | 2.1 to 2.2 | 8.8 MiB | 1.0 MiB | 17.3 ms | 16.7 ms | 86 ms | 55 ms |
| `ais` | 500 | 705 ms | 252 ms | 2.7 to 2.9 | 13.0 MiB | 1.5 MiB | 16.9 ms | 16.8 ms | 100 ms | 60 ms |
| `ais` | 1000 | 1014 ms | 301 ms | 3.2 to 3.5 | 20.1 MiB | 2.4 MiB | 20.2 ms | 16.7 ms | 40 ms | 62 ms |
| `ais` | 2000 | 2500 ms | 456 ms | 5.3 to 5.5 | 56.3 MiB | 5.9 MiB | 52.3 ms | 17.0 ms | 60 ms | 119 ms |
| `ais` | 5000 | 7344 ms | 922 ms | 7.9 to 8.4 | 182.1 MiB | 17.0 MiB | 149.5 ms | 27.4 ms | 167 ms | 183 ms |
| `ais` | 5439 | 8713 ms | 1006 ms | 8.3 to 8.9 | 207.9 MiB | 19.1 MiB | 167.3 ms | 30.1 ms | 186 ms | 208 ms |
| `stib` | 100 | 251 ms | 233 ms | 0.9 to 1.2 | 0.2 MiB | 0.0 MiB | 16.7 ms | 16.6 ms | 125 ms | 84 ms |
| `stib` | 250 | 256 ms | 246 ms | 0.9 to 1.2 | 0.5 MiB | 0.1 MiB | 16.7 ms | 16.7 ms | 151 ms | 78 ms |
| `stib` | 500 | 287 ms | 251 ms | 1.1 to 1.2 | 1.0 MiB | 0.1 MiB | 16.7 ms | 16.6 ms | 44 ms | 91 ms |
| `stib` | 1000 | 344 ms | 266 ms | 1.2 to 1.4 | 1.9 MiB | 0.2 MiB | 16.7 ms | 16.7 ms | 27 ms | 104 ms |
| `stib` | 2000 | 433 ms | 285 ms | 1.5 to 1.5 | 3.7 MiB | 0.4 MiB | 16.6 ms | 17.2 ms | 42 ms | 123 ms |
| `stib` | 5000 | 689 ms | 307 ms | 2.0 to 3.6 | 9.1 MiB | 1.1 MiB | 16.9 ms | 16.8 ms | 31 ms | 114 ms |
| `stib` | 23 875 | 2343 ms | 554 ms | 4.2 to 4.4 | 44.3 MiB | 5.3 MiB | 34.7 ms | 16.9 ms | 37 ms | 121 ms |
| `ais`, near | 5439 | 8648 ms | 1038 ms | 8.1 to 10.0 | 207.9 MiB | 19.1 MiB | 143.9 ms | 28.0 ms | 209 ms | 200 ms |
| `stib`, near | 23 875 | 1844 ms | 431 ms | 4.3 to 4.5 | 29.7 MiB | 3.6 MiB | 24.2 ms | 16.8 ms | 28 ms | 82 ms |

The tiles cut by space and time load first in every round from 500 vehicles and from 100 ships on, by
more as the trips grow: all ships in 1.0 s against 8.7 s. Their frames follow one another faster where
the trips are many, since the map holds a few hours of them: 30 ms against 167 ms for all ships, and
17 ms against 35 ms for all vehicles. They come in more requests, 60 against 6 for the ships and 150
against 13 for the vehicles, and in 1 to 2 % more bytes over the day, a piece ending at each cut; a
frame of 0.05 to 0.2 s shows during the playing. No frame waited for its tiles, on a server of the
same machine. A map near a part of the ships loads as much as the whole, since the tiles of zoom 5
that it shows hold nearly all of them.
