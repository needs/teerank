import { paramsSchema } from '../schema';
import { z } from 'zod';
import { permanentRedirect } from 'next/navigation';
import { encodeString } from '../../../../utils/encoding';

export default async function Index(props: {
  params: Promise<z.infer<typeof paramsSchema>>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const { playerName } = paramsSchema.parse(params);
  const query = searchParams['show'] === 'maps' ? '?show=maps' : '';

  permanentRedirect(`/player/${encodeString(playerName)}${query}`);
}
