/** Small insertion-ordered LRU with expiry; never retains every revision of a growing file. */
export class BoundedCache<K, V> {
  private entries = new Map<K, { value: V; at: number }>();
  constructor(private readonly capacity = 256, private readonly ttlMs = 60_000, private readonly now: () => number = Date.now) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new Error('Invalid cache capacity.');
  }
  get size(): number { return this.entries.size; }
  get(key: K): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    if (this.now() - entry.at >= this.ttlMs) return undefined;
    this.entries.set(key, entry);
    return entry.value;
  }
  set(key: K, value: V): void {
    this.entries.delete(key);
    this.entries.set(key, { value, at: this.now() });
    while (this.entries.size > this.capacity) this.entries.delete(this.entries.keys().next().value!);
  }
}
