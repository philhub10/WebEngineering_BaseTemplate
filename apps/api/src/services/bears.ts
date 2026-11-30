import type { Cache } from '../cache/cache.js';
import { NotFoundError } from '../errors.js';
import type { BearRepository } from '../repositories/bear-repository.js';
import type { Bear } from '../schemas/bear.js';

export async function loadBears(
  bears: BearRepository,
  cache: Cache<Bear[]>,
  q?: string
): Promise<Bear[]> {
  const term = q?.toLowerCase() ?? ''; // zod already trimmed it
  return await cache.get(
    `list:q=${term}`,
    async () => await bears.list(term === '' ? undefined : term)
  );
}

// Seed, refresh, or any other write to the bears.
export function onBearsChanged(cache: Cache<Bear[]>): void {
  cache.invalidate();
}

export async function loadBear(
  bears: BearRepository,
  id: string
): Promise<Bear> {
  const bear = await bears.findById(id);
  if (bear === null) {
    throw new NotFoundError(`No bear with id "${id}"`);
  }
  return bear;
}
