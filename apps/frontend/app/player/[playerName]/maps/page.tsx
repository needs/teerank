import { paramsSchema } from '../schema';
import { z } from 'zod';
import { permanentRedirect } from 'next/navigation';
import { encodeString } from '../../../../utils/encoding';

export default async function Index(props: {
  params: Promise<z.infer<typeof paramsSchema>>;
}) {
  const params = await props.params;
  const { playerName } = paramsSchema.parse(params);

  permanentRedirect(`/player/${encodeString(playerName)}?show=maps`);
}
