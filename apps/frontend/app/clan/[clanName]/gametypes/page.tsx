import { paramsSchema } from '../schema';
import { z } from 'zod';
import { notFound } from 'next/navigation';
import prisma from '../../../../utils/prisma';
import { GameTypeList } from '../../../../components/GameTypeList';
import { searchParamPageSchema } from '../../../../utils/page';
import { encodeString } from '../../../../utils/encoding';
import { Metadata } from 'next';

export async function generateMetadata(props: {
  params: Promise<z.infer<typeof paramsSchema>>;
}): Promise<Metadata> {
  const params = await props.params;
  const { clanName } = paramsSchema.parse(params);

  return {
    title: `Clan ${clanName} - Maps`,
    description: `List of ranked maps for ${clanName}`,
    alternates: {
      canonical: `https://teerank.io/clan/${encodeString(clanName)}/gametypes`,
    },
  };
}

export default async function Index(props: {
  params: Promise<z.infer<typeof paramsSchema>>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const { clanName } = paramsSchema.parse(params);
  const { page } = searchParamPageSchema.parse(searchParams);

  const clan = await prisma.clan.findUnique({
    select: {
      _count: {
        select: {
          clanInfoGameTypes: true,
        },
      },

      clanInfoGameTypes: {
        select: {
          gameTypeName: true,
          playTime: true,
        },
        orderBy: {
          playTime: 'desc',
        },
        take: 100,
        skip: (page - 1) * 100,
      },
    },
    where: {
      name: clanName,
    },
  });

  if (clan === null) {
    return notFound();
  }

  return (
    <GameTypeList
      gameTypeCount={clan._count.clanInfoGameTypes}
      gameTypes={clan.clanInfoGameTypes.map((clanInfoGameType, index) => ({
        rank: (page - 1) * 100 + index + 1,
        name: clanInfoGameType.gameTypeName ?? '',
        playTime: clanInfoGameType.playTime,
      }))}
    />
  );
}
