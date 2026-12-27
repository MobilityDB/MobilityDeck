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
