import { minutesToMilliseconds } from "date-fns";
import { prisma } from "./prisma";

const TTL_MS = minutesToMilliseconds(5);

let cached: { names: Promise<Set<string>>; expiresAt: number } | undefined;

export function getBlockedPlayers(): Promise<Set<string>> {
  if (cached === undefined || Date.now() >= cached.expiresAt) {
    const entry = {
      names: prisma.blockedPlayer
        .findMany({ select: { name: true } })
        .then((rows) => new Set(rows.map((row) => row.name))),
      expiresAt: Date.now() + TTL_MS,
    };
    entry.names.catch(() => {
      if (cached === entry) {
        cached = undefined;
      }
    });
    cached = entry;
  }

  return cached.names;
}
