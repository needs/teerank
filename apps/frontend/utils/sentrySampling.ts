import { isbot } from 'isbot';
import { z } from 'zod';

const DEFAULT_TRACES_SAMPLE_RATE = 0.01;

export const tracesSampleRate = z
  .string()
  .trim()
  .min(1)
  .pipe(z.coerce.number().min(0).max(1))
  .catch(DEFAULT_TRACES_SAMPLE_RATE)
  .parse(process.env.SENTRY_TRACES_SAMPLE_RATE);

export const ignoreTransactions = [
  '/monitoring',
  '/_next/',
  '/favicon.ico',
  '/robots.txt',
  '/sitemap',
];

type SamplingContext = {
  normalizedRequest?: { headers?: Record<string, string | undefined> };
};

export function tracesSampler({ normalizedRequest }: SamplingContext) {
  return isbot(normalizedRequest?.headers?.['user-agent'])
    ? 0
    : tracesSampleRate;
}
