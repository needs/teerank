import { prismaMock } from "../test/mockPrisma";
import { getBlockedPlayers } from "./blockedPlayers";

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

test('getBlockedPlayers caches the list and refreshes it after the TTL', async () => {
  jest.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  prismaMock.blockedPlayer.findMany.mockResolvedValue([{ name: 'a', createdAt: new Date() }]);

  expect(await getBlockedPlayers()).toEqual(new Set(['a']));
  expect(await getBlockedPlayers()).toEqual(new Set(['a']));
  expect(prismaMock.blockedPlayer.findMany).toHaveBeenCalledTimes(1);

  prismaMock.blockedPlayer.findMany.mockResolvedValue([]);
  jest.advanceTimersByTime(6 * 60 * 1000);

  expect(await getBlockedPlayers()).toEqual(new Set());
  expect(prismaMock.blockedPlayer.findMany).toHaveBeenCalledTimes(2);
});

test('getBlockedPlayers retries after a failed load', async () => {
  jest.setSystemTime(new Date('2026-01-02T00:00:00Z'));
  prismaMock.blockedPlayer.findMany.mockRejectedValue(new Error('down'));
  await expect(getBlockedPlayers()).rejects.toThrow('down');

  prismaMock.blockedPlayer.findMany.mockResolvedValue([{ name: 'b', createdAt: new Date() }]);
  expect(await getBlockedPlayers()).toEqual(new Set(['b']));
});
