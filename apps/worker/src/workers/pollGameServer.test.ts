import { prismaMock } from "../../test/mockPrisma";
import { ServerHeader } from "../packet";
import { GameServerInfoPacket } from "../packets/gameServerInfo";
import { GameServer, GameServerSnapshot, GameServerState } from "@prisma/client";
import { processGameServerInfo } from "./pollGameServer";
import { getBlockedPlayers } from "../blockedPlayers";

jest.mock('../blockedPlayers');
const blockedPlayersMock = jest.mocked(getBlockedPlayers);

beforeEach(() => {
  blockedPlayersMock.mockResolvedValue(new Set());
});

const newGameServer = (): GameServer & { gameServerState: GameServerState | null } => ({
  id: 1,
  ip: 'localhost',
  port: 8303,
  lastSeenAt: new Date(),
  failureCount: 0,
  playTime: BigInt(0),
  createdAt: new Date(),
  updatedAt: new Date(),
  masterServerId: null,
  gameServerState: null,
});

const newGameServerInfo = (clients: GameServerInfoPacket['clients']): GameServerInfoPacket => ({
  version: 'version',
  name: 'name',
  gameType: 'gameType',
  map: 'map',
  numPlayers: clients.filter((client) => client.inGame).length,
  maxPlayers: clients.length,
  numClients: clients.length,
  maxClients: clients.length,
  clients,
});

const mockMap = {
  id: 1,
  name: 'map',
  gameTypeName: 'gameType',
  createdAt: new Date(),
  playTime: BigInt(0),
  playerCount: 0,
  clanCount: 0,
  gameServerCount: 0,
};

test('processGameServerInfo', async () => {
  const clients = [
    {
      name: 'name1',
      clan: 'clan1',
      country: 1,
      score: 100,
      inGame: false,
      _origin: ServerHeader.Vanilla,
    },
    {
      name: 'name2',
      clan: 'clan2',
      country: 2,
      score: 200,
      inGame: true,
      _origin: ServerHeader.Vanilla,
    },
  ]

  const gameServer = newGameServer();
  const gameServerInfo = newGameServerInfo(clients);

  prismaMock.map.upsert.mockResolvedValue(mockMap);
  prismaMock.gameServerSnapshot.create.mockResolvedValue({
    id: 1,
  } as unknown as GameServerSnapshot);
  // Array-form transaction: resolve the already-built operation promises.
  prismaMock.$transaction.mockImplementation(((operations: Promise<unknown>[]) => Promise.all(operations)) as never);

  await processGameServerInfo(gameServer, gameServerInfo);

  expect(prismaMock.clan.createMany).toHaveBeenCalledWith({
    data: [{ name: 'clan1' }, { name: 'clan2' }],
    skipDuplicates: true
  });

  // Players are upserted in one multi-row statement taking parallel
  // name/clan arrays.
  expect(prismaMock.$queryRawTyped).toHaveBeenCalledTimes(1);
  const playerUpsert = prismaMock.$queryRawTyped.mock.calls[0][0] as unknown as { sql: string; values: unknown[] };
  expect(playerUpsert.sql).toContain('INSERT INTO "Player"');
  expect(playerUpsert.values).toEqual([['name1', 'name2'], ['clan1', 'clan2']]);

  expect(prismaMock.gameServerSnapshot.create).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({
      clients: {
        createMany: {
          data: [
            {
              playerName: 'name1',
              clanName: 'clan1',
              country: 1,
              score: 100,
              inGame: false,
            },
            {
              playerName: 'name2',
              clanName: 'clan2',
              country: 2,
              score: 200,
              inGame: true,
            }
          ]
        }
      }
    })
  }));
});

test('processGameServerInfo drops blocked players before any write', async () => {
  const clients = [
    { name: 'kept', clan: 'clan1', country: 1, score: 100, inGame: true, _origin: ServerHeader.Vanilla },
    { name: 'blocked', clan: 'clan2', country: 2, score: 200, inGame: true, _origin: ServerHeader.Vanilla },
  ];

  blockedPlayersMock.mockResolvedValue(new Set(['blocked']));
  prismaMock.map.upsert.mockResolvedValue(mockMap);
  prismaMock.gameServerSnapshot.create.mockResolvedValue({ id: 1 } as unknown as GameServerSnapshot);
  prismaMock.$transaction.mockImplementation(((operations: Promise<unknown>[]) => Promise.all(operations)) as never);

  await processGameServerInfo(newGameServer(), newGameServerInfo(clients));

  expect(prismaMock.clan.createMany).toHaveBeenCalledWith({ data: [{ name: 'clan1' }], skipDuplicates: true });

  const playerUpsert = prismaMock.$queryRawTyped.mock.calls[0][0] as unknown as { values: unknown[] };
  expect(playerUpsert.values).toEqual([['kept'], ['clan1']]);

  const snapshot = prismaMock.gameServerSnapshot.create.mock.calls[0][0].data as { numClients: number; clients: { createMany: { data: { playerName: string }[] } } };
  expect(snapshot.clients.createMany.data.map((client) => client.playerName)).toEqual(['kept']);
  // Reported counts stay as the server sent them.
  expect(snapshot.numClients).toBe(2);

  const state = prismaMock.gameServerState.upsert.mock.calls[0][0].create as { clients: { createMany: { data: { playerName: string }[] } } };
  expect(state.clients.createMany.data.map((client) => client.playerName)).toEqual(['kept']);
});
