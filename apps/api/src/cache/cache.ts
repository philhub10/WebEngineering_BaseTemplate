import { LRUCache } from 'lru-cache';

// TTL jitter of ±10 %, so entries don't all expire in the same second.
const MIN_TTL_FACTOR = 0.9;
const TTL_FACTOR_RANGE = 0.2;
const FIRST_GENERATION = 1;
const NONE = 0;
const STEP = 1;

export interface CacheOptions {
  max: number;
  ttlMs: number;
}

export interface CacheStats {
  hits: number;
  misses: number;
  loads: number;
  size: number;
  generation: number;
}

// Cache-aside with request coalescing: concurrent misses share one load.
export class Cache<V extends object> {
  private readonly lru: LRUCache<string, V>;
  private readonly inflight = new Map<string, Promise<V>>();
  private generation = FIRST_GENERATION;
  private readonly counts = { hits: NONE, misses: NONE, loads: NONE };

  constructor(private readonly options: CacheOptions) {
    this.lru = new LRUCache({ max: options.max, ttl: options.ttlMs });
  }

  async get(key: string, load: () => Promise<V>): Promise<V> {
    const fullKey = `g${this.generation}:${key}`;
    const hit = this.lru.get(fullKey);
    if (hit !== undefined) {
      this.counts.hits += STEP;
      return hit;
    }
    this.counts.misses += STEP;

    const running = this.inflight.get(fullKey);
    if (running !== undefined) return await running;

    this.counts.loads += STEP;
    const promise = (async () => {
      try {
        const value = await load();
        this.lru.set(fullKey, value, { ttl: this.jitteredTtl() });
        return value;
      } finally {
        this.inflight.delete(fullKey);
      }
    })();
    this.inflight.set(fullKey, promise);
    return await promise;
  }

  invalidate(): void {
    this.generation += STEP;
  }

  stats(): CacheStats {
    return {
      ...this.counts,
      size: this.lru.size,
      generation: this.generation,
    };
  }

  private jitteredTtl(): number {
    const factor = MIN_TTL_FACTOR + Math.random() * TTL_FACTOR_RANGE;
    return Math.round(this.options.ttlMs * factor);
  }
}
