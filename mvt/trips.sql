-- The trips of the mvt page in MobilityDB, and the function pg_tileserv publishes as their tiles:
--
--   psql -f mvt/trips.sql < files/data/trips.hexwkb
--
-- A tile holds the trips of one area over one period: the page asks the periods its clock is in,
-- so a map of many trips loads a few hours of them and not their whole life

\set ON_ERROR_STOP on

CREATE EXTENSION IF NOT EXISTS mobilitydb CASCADE;

DROP TABLE IF EXISTS mvt_trips;
CREATE TEMP TABLE lines(id serial, hex text);
\copy lines(hex) FROM pstdin

-- In the coordinates of the web map tiles, so no request transforms a trip
CREATE TABLE mvt_trips AS
  SELECT id, transform(tgeompointFromHexWKB(hex), 3857) AS trip FROM lines;
ALTER TABLE mvt_trips ADD PRIMARY KEY (id);
CREATE INDEX ON mvt_trips USING gist (trip);
VACUUM ANALYZE mvt_trips;

-- The trips of a tile during the given seconds from start. The filter takes the margin that
-- asMVTGeom keeps around a tile, 256 of its 4096 units; times holds the Unix time of every vertex,
-- in seconds, as text since a vector tile has no arrays
CREATE OR REPLACE FUNCTION trips_mvt(z integer, x integer, y integer,
  start timestamptz DEFAULT '2020-06-01 00:00:00+00', seconds integer DEFAULT 3600)
RETURNS bytea AS $$
  WITH period AS (
    SELECT span(start, start + make_interval(secs => seconds)) AS p),
  cut AS (
    SELECT id, asMVTGeom(atTime(trip, p), stbox(ST_TileEnvelope(z, x, y))) AS part
    FROM mvt_trips, period
    WHERE trip && stbox(ST_TileEnvelope(z, x, y, margin => 256.0 / 4096), p)),
  tile AS (
    SELECT id, (part).geom AS geom, (part).times::text AS times
    FROM cut
    WHERE (part).geom IS NOT NULL)
  SELECT ST_AsMVT(tile, 'trips', 4096, 'geom', 'id') FROM tile
$$ LANGUAGE sql STABLE PARALLEL SAFE;

COMMENT ON FUNCTION trips_mvt IS 'The trips of MobilityDB during a period';

SELECT count(*) AS trips, sum(numInstants(trip)) AS instants, min(startTimestamp(trip)) AS first,
  max(endTimestamp(trip)) AS last FROM mvt_trips;
