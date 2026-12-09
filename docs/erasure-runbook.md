# Player erasure — handling a data removal request

Teerank has no accounts, so a request is always "remove nickname X". The system
is a `BlockedPlayer` table plus a filter at both ingestion edges (game server
polls in `pollGameServer.ts`, DDNet imports in `applyChunk.ts`). The worker
reloads the table every 5 minutes, so no redeploy is needed.

Everything keyed by player *name* cascades from `Player`, so deleting that one
row erases the name from Postgres. Rollup and DDNet tables key by the integer
`Player.id` with no foreign key; they keep rows that nothing can resolve back
to a name, which is anonymization. The player page returns 404 for a missing
row and the sitemap never lists players.

## 1. Block and delete

Open a psql shell on the database machine:

```
fly ssh console -a teerankio-postgres2 -C "bash -c 'PGPASSWORD=\$OPERATOR_PASSWORD psql -h localhost -U postgres -d teerank'"
```

Then, in one transaction (names are case-sensitive, copy the exact nickname):

```sql
BEGIN;
INSERT INTO "BlockedPlayer" ("name") VALUES ('Feakynt') ON CONFLICT DO NOTHING;
DELETE FROM "Player" WHERE "name" = 'Feakynt';
COMMIT;
```

The cascade touches `GameServerClient` (indexed on `playerName`), so the
delete finishes in seconds even for an active player.

### Optional: zero residue

Only if the requester insists on deleting rather than anonymizing. Fetch the id
*before* the delete above and run this in the same transaction:

```sql
-- SELECT "id" FROM "Player" WHERE "name" = 'Feakynt';  -- e.g. 123456
DELETE FROM "PlayerDay"           WHERE "playerId" = 123456;
DELETE FROM "PlayerPartner"       WHERE "playerId" = 123456 OR "partnerId" = 123456;
DELETE FROM "DdnetPlayer"         WHERE "playerId" = 123456;
DELETE FROM "DdnetRaceBest"       WHERE "playerId" = 123456;
DELETE FROM "DdnetRecord"         WHERE "playerId" = 123456;
DELETE FROM "DdnetTeamRacePlayer" WHERE "playerId" = 123456;
DELETE FROM "DdnetPartner"        WHERE "playerId" = 123456 OR "partnerId" = 123456;
DELETE FROM "DdnetPartnerMap"     WHERE "playerId" = 123456 OR "partnerId" = 123456;
```

Map, game type, clan and global counts keep the player's past contribution.
That is aggregate statistical data with no link to a person; leave it.

## 2. Verify

- `https://teerank.io/player/<name>` returns 404.
- The name no longer appears in `/search?query=<name>`.
- After 5 minutes, poll a server the player is on: no new `Player` row.

## 3. Reply

> Hello,
>
> Done. Your player profile and every record stored under your nickname
> (clan, play time, ratings, server appearances, DDNet finishes) have been
> deleted from our database, not just hidden, and the nickname is now on a
> blocklist so our collector discards it from future server polls and DDNet
> imports.
>
> A few things to know:
>
> - Teeworlds nicknames are not unique and not authenticated. The block is an
>   exact match on the nickname you gave us, so it also hides anyone else who
>   uses that exact name, and does not cover variants.
> - Aggregate counters (players per map, per game type, per clan) keep your
>   past contribution as an anonymous number.
> - We keep a non-public cold archive of raw server polls older than 48 hours.
>   It is not served by the website or any API. Entries written from now on
>   exclude your nickname; earlier files still contain it. [Pick one: we have
>   rewritten the affected files / we will not rewrite it; it is retained for
>   N months.]
> - The data came from public game servers and from ddnet.org, which publish
>   it independently of us. Search engines may also hold cached copies of the
>   old page; those expire on their own now that it returns 404.
>
> Reply to this message if the name reappears or if you have further
> questions.

## Cold archive (R2)

Parquet files under the `teerank` bucket hold `playerName` in plain text for
polls older than 48 hours. Nothing public reads them. The blocklist filters
new rows at the source, so only files written before the request contain the
name. Rewriting them is a one-off job (the worker already has `readParquet`),
worth doing only on an explicit demand; otherwise disclose the archive and its
retention in the reply.

## Undo

```sql
DELETE FROM "BlockedPlayer" WHERE "name" = 'Feakynt';
```

The player is recreated on the next sighting with a *new* id, so rows from
before the erasure stay orphaned.
