import type { LiveSnapshot } from './match.js';

/** Bounded delayed history. The public API never bypasses delay for host/captain browsers. */
export class PublicMatchView {
  private samples: { at: number; snapshot: LiveSnapshot }[] = [];
  constructor(private readonly now: () => number = Date.now) {}

  capture(snapshot: LiveSnapshot): void {
    const at = this.now();
    const last = this.samples.at(-1);
    const sample = { at, snapshot: structuredClone(snapshot) };
    if (last && at - last.at < 250) this.samples[this.samples.length - 1] = sample;
    else this.samples.push(sample);
    this.samples = this.samples.filter((s) => s.at >= at - 305_000).slice(-1250);
  }

  read(current: LiveSnapshot, delaySeconds = 0): LiveSnapshot {
    if (!delaySeconds) return current;
    const cutoff = this.now() - delaySeconds * 1000;
    const snapshot = this.samples.findLast((s) => s.at <= cutoff)?.snapshot;
    if (snapshot) return structuredClone(snapshot);
    return { ...current, version: 0, updatedAt: 0, mapLoads: 0, maxRounds: current.maxRounds, otMaxRounds: current.otMaxRounds, map: null, phase: 'idle', startedAt: null, round: 0, score: { ct: 0, t: 0 }, players: [], rounds: [], killFeed: [], bomb: { planted: false, site: null }, topFragger: null };
  }
}
