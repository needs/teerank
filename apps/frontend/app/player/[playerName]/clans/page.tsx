import { paramsSchema } from '../schema';
import { z } from 'zod';
import { notFound } from 'next/navigation';
import { searchParamPageSchema } from '../../../../utils/page';
import prisma from '../../../../utils/prisma';
import { ClanList } from '../../../../components/ClanList';

export const metadata = {
  title: 'Player - Clans',
  description: 'A Teeworlds player',
};

export default async function Index(props: {
  params: Promise<z.infer<typeof paramsSchema>>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const { playerName } = paramsSchema.parse(params);
  const { page } = searchParamPageSchema.parse(searchParams);

  const player = await prisma.player.findUnique({
    select: {
      _count: {
        select: {
          clanPlayerInfos: {
            where: {
              playerName,
            },
          },
        },
      },

      clanPlayerInfos: {
        select: {
          clanName: true,
          playTime: true,
          clan: {
            select: {
              activePlayerCount: true,
            },
          },
        },
        where: {
          playerName,
        },
        orderBy: {
          playTime: 'desc',
        },
        take: 100,
        skip: (page - 1) * 100,
      },
    },
    where: {
      name: playerName,
    },
  });

  if (player === null) {
    return notFound();
  }

  return (
    <ClanList
      clanCount={player._count.clanPlayerInfos}
      clans={player.clanPlayerInfos.map((clanPlayerInfo, index) => ({
        rank: (page - 1) * 100 + index + 1,
        name: clanPlayerInfo.clanName,
        playerCount: clanPlayerInfo.clan.activePlayerCount,
        playTime: clanPlayerInfo.playTime,
      }))}
    />
  );
}
