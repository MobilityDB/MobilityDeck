-- The trips of a set cut into tiles, for bench/tiles.html, after bench/engine.sql:
--
--   psql -v set=ais -v zoom=5 -f bench/tiles.sql
--   psql -v set=stib -v zoom=12 -f bench/tiles.sql
--
-- The grid is that of the web map tiles of a zoom, over EPSG:3857: tiles_space_<set> holds the
-- trips cut by spaceSplit, one row per tile and trip, and tiles_time_<set> those cut by
-- spaceTimeSplit, one row per tile, two hours of the day (t, from 0) and trip. The pieces are
-- kept in longitude and latitude, the coordinates the pages draw

\set ON_ERROR_STOP on
\set trips trips_ :set
\set space tiles_space_ :set
\set time tiles_time_ :set
\timing on

SELECT 40075016.68557849 / 2 ^ :zoom AS size, 20037508.342789244 AS half \gset
SELECT date_trunc('day', min(startTimestamp(trip)), 'UTC') AS day FROM :trips \gset

DROP TABLE IF EXISTS :space;
CREATE TABLE :space AS
  WITH cut AS (
    SELECT id, (spaceSplit(transform(trip, 3857), :size, ST_Point(-:half, -:half, 3857))).*
    FROM :trips)
  SELECT round((ST_X(point) + :half) / :size)::int AS x,
    (2 ^ :zoom - 1 - round((ST_Y(point) + :half) / :size))::int AS y,
    id, transform(tpoint, 4326) AS trip
  FROM cut;
CREATE INDEX ON :space (x, y, id);
VACUUM ANALYZE :space;

DROP TABLE IF EXISTS :time;
CREATE TABLE :time AS
  WITH cut AS (
    SELECT id, (spaceTimeSplit(transform(trip, 3857), :size, interval '2 hours',
      ST_Point(-:half, -:half, 3857), timestamptz :'day')).*
    FROM :trips)
  SELECT round((ST_X(point) + :half) / :size)::int AS x,
    (2 ^ :zoom - 1 - round((ST_Y(point) + :half) / :size))::int AS y,
    round(extract(epoch FROM time - timestamptz :'day') / 7200)::int AS t,
    id, transform(tpoint, 4326) AS trip
  FROM cut;
CREATE INDEX ON :time (t, x, y, id);
VACUUM ANALYZE :time;

SELECT 'space' AS cut, count(DISTINCT (x, y)) AS tiles, count(*) AS pieces,
  sum(numInstants(trip)) AS instants, sum(duration(trip)) AS duration FROM :space
UNION ALL
SELECT 'space and time', count(DISTINCT (x, y, t)), count(*), sum(numInstants(trip)),
  sum(duration(trip)) FROM :time
UNION ALL
SELECT 'none', NULL, count(*), sum(numInstants(trip)), sum(duration(trip)) FROM :trips;
