# Frame and load times

The bench measures how fast deck.gl loads and plays the same trips in different forms: the ships
of one day of the MobilityDB workshop (Danish Maritime Authority, 1 June 2023), 5439 trips and
7 516 525 instants.

```bash
npm run bench:data       # the trips, from the AIS file of the day
npm run bench:formats    # the forms the pages read
npm run bench            # every size, 5 runs of each form
```

Under WSL the browser needs an X display (`DISPLAY`) to draw on the GPU; `bench/run.mjs` states it.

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
