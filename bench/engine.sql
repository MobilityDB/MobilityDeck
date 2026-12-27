-- The trips of a set of the bench in MobilityDB, for bench/period.mjs:
--
--   psql -v set=ais -f bench/engine.sql < bench/data/ais.hexwkb
--
-- One table per set, trips_ais or trips_stib, its rows numbered in the order of the file, so
-- the first N trips are those every page of the bench reads

\set ON_ERROR_STOP on
\set trips trips_ :set

CREATE EXTENSION IF NOT EXISTS mobilitydb CASCADE;

DROP TABLE IF EXISTS :trips;
CREATE TEMP TABLE lines(id serial, hex text);
\copy lines(hex) FROM pstdin

CREATE TABLE :trips AS
  SELECT id, tgeompointFromHexWKB(hex) AS trip FROM lines;
ALTER TABLE :trips ADD PRIMARY KEY (id);
CREATE INDEX ON :trips USING gist (trip);
VACUUM ANALYZE :trips;

SELECT count(*) AS trips, sum(numInstants(trip)) AS instants FROM :trips;
