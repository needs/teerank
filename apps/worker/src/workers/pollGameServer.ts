import { prisma } from "../prisma";
import { getBlockedPlayers } from "../blockedPlayers";
import { resetPackets, getReceivedPackets, sendRequests, setupSockets } from "../socket";
import { GameServerInfoPacket, unpackGameServerInfoPackets } from "../packets/gameServerInfo";
import { headerBuffer } from "../packet";
import { scheduleUpdatePlayTime, scheduleRankPlayer, PollGameServerJobData, processPollGameServerJobs, wait } from "@teerank/teerank";
import { GameServer, GameServerState, Prisma } from "@prisma/client";
import { upsertPlayers } from "@prisma/client/sql";
import { getEnvInt } from "@teerank/teerank";
import { sortBy, uniqBy } from "lodash";

function stringToCharCode(str: string) {
  return str.split('').map((char) => char.charCodeAt(0));
}

const PACKET_HEADER = Buffer.from([
  ...stringToCharCode('xe'),
  0xff,
  0xff,
  0xff,
  0xff,
]);

const PACKET_GETINFO = Buffer.from([
  ...PACKET_HEADER,
  0xff,
  0xff,
  0xff,
  0xff,
  ...stringToCharCode('gie3'),
  0
]);

const PACKET_GETINFO64 = Buffer.from([
  ...PACKET_HEADER,
  0xff,
  0xff,
  0xff,
  0xff,
  ...stringToCharCode('fstd'),
  0
]);

const REQUEST_GETINFO7 = Buffer.from([...headerBuffer('gie3'), 0]);

const MAX_FAILURE_COUNT = getEnvInt('MAX_FAILURE_COUNT', 30);

function skipPolling(gameServer: GameServer & { gameServerState: GameServerState | null }) {
  if (gameServer.failureCount === 0) {
    return false;
  }

  return Math.random() >= (1.0 / Math.min(gameServer.failureCount, MAX_FAILURE_COUNT));
}

export async function processGameServerInfo(
  gameServer: GameServer & { gameServerState: GameServerState | null },
  gameServerInfo: GameServerInfoPacket,
) {
  const blocked = await getBlockedPlayers();
  const clients = gameServerInfo.clients.filter((client) => !blocked.has(client.name));

  const map = await prisma.map.upsert({
    select: {
      id: true,
    },
    where: {
      name_gameTypeName: {
        name: gameServerInfo.map,
        gameTypeName: gameServerInfo.gameType,
      },
    },
    update: {},
    create: {
      name: gameServerInfo.map,
      gameType: {
        connectOrCreate: {
          create: {
            name: gameServerInfo.gameType,
          },
          where: {
            name: gameServerInfo.gameType,
          },
        },
      },
    },
  });

  // Sort to avoid deadlocks
  const uniqClans = [...new Set(clients.map((client) => client.clan).filter((clan) => clan !== ''))].sort();

  const operations: Prisma.PrismaPromise<unknown>[] = [];

  operations.push(prisma.clan.createMany({
    data: uniqClans.map((clan) => ({
      name: clan,
    })),
    skipDuplicates: true,
  }));

  const uniqClients = sortBy(uniqBy(clients, 'name'), 'name');

  if (uniqClients.length > 0) {
    operations.push(prisma.$queryRawTyped(upsertPlayers(
      uniqClients.map((client) => client.name),
      uniqClients.map((client) => client.clan),
    )));
  }

  const snapshotCreate = prisma.gameServerSnapshot.create({
    select: {
      id: true,
    },
    data: {
      gameServer: {
        connect: {
          id: gameServer.id,
        },
      },

      version: gameServerInfo.version,
      name: gameServerInfo.name,

      map: {
        connect: {
          id: map.id,
        },
      },
      numPlayers: gameServerInfo.numPlayers,
      maxPlayers: gameServerInfo.maxPlayers,
      numClients: gameServerInfo.numClients,
      maxClients: gameServerInfo.maxClients,

      clients: {
        createMany: {
          data: clients.map((client) => ({
            playerName: client.name,
            clanName: client.clan === "" ? undefined : client.clan,
            country: client.country,
            score: client.score,
            inGame: client.inGame,
          })),
        },
      }
    },
  });
  operations.push(snapshotCreate);

  operations.push(prisma.gameServer.update({
    where: {
      id: gameServer.id,
    },
    data: {
      lastSeenAt: new Date(),
      failureCount: 0,
    },
  }));

  const stateClients = clients.map((client) => ({
    playerName: client.name,
    clanName: client.clan === "" ? undefined : client.clan,
    country: client.country,
    score: client.score,
    inGame: client.inGame,
  }));

  operations.push(prisma.gameServerState.upsert({
    select: {
      id: true,
    },
    where: {
      gameServerId: gameServer.id,
    },
    update: {
      version: gameServerInfo.version,
      name: gameServerInfo.name,
      mapId: map.id,
      numPlayers: gameServerInfo.numPlayers,
      maxPlayers: gameServerInfo.maxPlayers,
      numClients: gameServerInfo.numClients,
      maxClients: gameServerInfo.maxClients,

      clients: {
        deleteMany: {},
        createMany: {
          data: stateClients,
        },
      },
    },
    create: {
      gameServerId: gameServer.id,
      version: gameServerInfo.version,
      name: gameServerInfo.name,
      mapId: map.id,
      numPlayers: gameServerInfo.numPlayers,
      maxPlayers: gameServerInfo.maxPlayers,
      numClients: gameServerInfo.numClients,
      maxClients: gameServerInfo.maxClients,

      clients: {
        createMany: {
          data: stateClients,
        },
      },
    },
  }));

  // A single transaction per poll to save db connections
  const results = await prisma.$transaction(operations);
  const snapshot = results[operations.indexOf(snapshotCreate)] as { id: number };

  return snapshot.id;
}

async function getGameServer(jobData: PollGameServerJobData) {
  if (jobData.gameServerId) {
    return await prisma.gameServer.findUniqueOrThrow({
      where: {
        id: jobData.gameServerId,
      },
      include: {
        gameServerState: true,
      },
    });
  } else if (jobData.ip && jobData.port) {
    return await prisma.gameServer.findUniqueOrThrow({
      where: {
        ip_port: {
          ip: jobData.ip,
          port: jobData.port,
        }
      },
      include: {
        gameServerState: true,
      },
    });
  }

  throw new Error(`Game server not found: ${jobData.ip}:${jobData.port} (${jobData.gameServerId})`);
}

async function processor(jobData: PollGameServerJobData) {
  const gameServer = await getGameServer(jobData);

  if (skipPolling(gameServer)) {
    return;
  }

  const sockets = await setupSockets();

  sendRequests(sockets, gameServer.ip, gameServer.port, [PACKET_GETINFO, PACKET_GETINFO64], REQUEST_GETINFO7);

  await wait(2000);

  const receivedPackets = getReceivedPackets(sockets, gameServer.ip, gameServer.port);

  try {
    const gameServerInfo = unpackGameServerInfoPackets(receivedPackets.packets);

    if (gameServerInfo !== undefined) {
      const snapshotId = await processGameServerInfo(gameServer, gameServerInfo);

      await Promise.all([
        scheduleUpdatePlayTime({ snapshotId }),
        scheduleRankPlayer({ snapshotId })
      ]);
    } else {
      await prisma.gameServerState.deleteMany({
        where: {
          gameServerId: gameServer.id,
        },
      });

      await prisma.gameServer.update({
        where: {
          id: gameServer.id,
        },
        data: {
          failureCount: {
            increment: 1,
          },
        },
      });
    }
  } catch (e) {
    console.warn(`${gameServer.ip}:${gameServer.port}: ${e}`)
  }

  resetPackets(sockets, gameServer.ip, gameServer.port);
}

export async function startPollGameServerWorker() {
  return processPollGameServerJobs(processor);
}
