import type { Team } from './parser.js';

export type PlayingSide = 'CT' | 'T';
type Participant = {
  key: string;
  team: Team;
  connected: boolean;
  alive: boolean;
};
type Pair = { ct: number; t: number };
type Gear = { weapon: number; armor: number };
type Hit = { amount: number; weighted: number };
type Kill = {
  attacker: string;
  victim: string;
  side: PlayingSide;
  at: number;
  weight: number;
  swing: number;
  traded?: string;
};

export type RatingTotals = {
  rounds: number;
  kills: number;
  damage: number;
  survival: number;
  kast: number;
  multis: number;
  swing: number;
};

export const emptyRating = (): RatingTotals => ({ rounds: 0, kills: 0, damage: 0, survival: 0, kast: 0, multis: 0, swing: 0 });
export const playingSide = (side: Team): side is PlayingSide => side === 'CT' || side === 'T';
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

// LAN calibration, kept separate from the historical HLTV 1.0 calculation. Each term has a
// reference value near 1.00; swing is centered at zero and capped before blending.
export function lanRating(total: RatingTotals, pending = emptyRating()): number | null {
  const rounds = total.rounds + pending.rounds;
  if (rounds === 0) return null;
  const rate = (key: keyof RatingTotals) => (total[key] + pending[key]) / rounds;
  const score = 0.28 * rate('kills') / 0.679 + 0.18 * rate('damage') / 75
    + 0.12 * rate('survival') / 0.27 + 0.16 * rate('kast') / 0.70
    + 0.10 * rate('multis') / 1.277 + 0.16 * clamp(1 + rate('swing') / 0.12, 0, 2.5);
  return Math.round(Math.max(0, score) * 100) / 100;
}

export function addRating(target: RatingTotals, round: RatingTotals): void {
  for (const key of Object.keys(target) as (keyof RatingTotals)[]) target[key] += round[key];
}

const pistols = /^(?:glock|hkp2000|usp_silencer(?:_off)?)$/;
const upgradedPistols = /^(?:p250|elite|fiveseven|tec9|cz75a|deagle|revolver)$/;
const lighterGuns = /^(?:mac10|mp9|mp5sd|mp7|ump45|p90|bizon|nova|mag7|sawedoff|xm1014|negev|m249|ssg08)$/;
const economyRifles = /^(?:famas|galilar)$/;
const rifles = /^(?:ak47|m4a1(?:_silencer(?:_off)?)?|sg556|aug)$/;
const snipers = /^(?:awp|scar20|g3sg1)$/;

// Approximate strength classes, not prices or proof that a previously seen gun is still held.
function weaponTier(weapon: string): number {
  if (pistols.test(weapon)) return 1;
  if (upgradedPistols.test(weapon)) return 2;
  if (lighterGuns.test(weapon)) return 3;
  if (economyRifles.test(weapon)) return 4;
  if (rifles.test(weapon)) return 5;
  return snipers.test(weapon) ? 6 : 0;
}

export class RatingRound {
  private participants = new Map<string, PlayingSide>();
  private loadouts = new Map<string, Gear>();
  private damage = new Map<string, Map<string, Hit>>();
  private flashes = new Map<string, Set<string>>();
  private kills = new Map<string, Kill>();
  private deaths = new Set<string>();

  constructor(private readonly minimumRoster: number) {}

  join(player: Participant): void {
    if (player.connected && playingSide(player.team)) this.participants.set(player.key, player.team);
  }

  observeGear(key: string, item: string): void {
    const weapon = item.toLowerCase().replace(/^weapon_/, '').replace(/^item_/, '');
    const tier = weaponTier(weapon);
    if (!tier && weapon !== 'vest' && weapon !== 'vesthelm' && weapon !== 'assaultsuit' && weapon !== 'kevlar') return;
    const gear = this.loadouts.get(key) ?? { weapon: 0, armor: 0 };
    gear.weapon = Math.max(tier, gear.weapon);
    if (!tier) gear.armor = Math.max(gear.armor, weapon === 'vesthelm' || weapon === 'assaultsuit' ? 0.8 : 0.5);
    this.loadouts.set(key, gear);
  }

  private strength(key: string): number | null {
    const gear = this.loadouts.get(key);
    return gear?.weapon ? gear.weapon + gear.armor : null;
  }

  private duelWeight(attacker: string, victim: string): number {
    const a = this.strength(attacker);
    const v = this.strength(victim);
    return a === null || v === null ? 1 : clamp(1 + (v - a) * 0.10, 0.50, 1.50);
  }

  hit(attacker: string, victim: string, amount: number): void {
    if (amount <= 0 || this.deaths.has(victim)) return;
    const hits = this.damage.get(victim) ?? new Map<string, Hit>();
    const hit = hits.get(attacker) ?? { amount: 0, weighted: 0 };
    hits.set(attacker, { amount: hit.amount + amount, weighted: hit.weighted + amount * this.duelWeight(attacker, victim) });
    this.damage.set(victim, hits);
  }

  flash(attacker: string, victim: string): void {
    const flashes = this.flashes.get(victim) ?? new Set<string>();
    flashes.add(attacker);
    this.flashes.set(victim, flashes);
  }

  died(victim: string): void {
    this.deaths.add(victim);
  }

  kill(attacker: string, victim: string, side: PlayingSide, at: number, before: Pair, planted: boolean, roster: Iterable<Participant>): void {
    if (this.deaths.has(victim)) return;
    const after = { ct: before.ct - Number(side === 'T'), t: before.t - Number(side === 'CT') };
    const economy = this.teamEconomy(roster);
    const sides = [...this.participants.values()];
    const ct = sides.filter((team) => team === 'CT').length;
    const enoughContext = ct >= this.minimumRoster && sides.length - ct >= this.minimumRoster;
    const delta = enoughContext ? this.ctChance(after, planted, economy) - this.ctChance(before, planted, economy) : 0;
    const previous = [...this.kills.values()].reverse().find((k) => k.attacker === victim && k.side !== side && !k.traded && at >= k.at && at - k.at <= 5000);
    if (previous) previous.traded = attacker;
    this.kills.set(victim, { attacker, victim, side, at, weight: this.duelWeight(attacker, victim), swing: Math.max(0, side === 'CT' ? delta : -delta) });
    this.died(victim);
  }

  private teamEconomy(roster: Iterable<Participant>): number {
    const ct: number[] = [];
    const t: number[] = [];
    const alive = { CT: 0, T: 0 };
    for (const p of roster) {
      if (!p.connected || !p.alive || !playingSide(p.team)) continue;
      alive[p.team]++;
      const strength = this.strength(p.key);
      if (strength !== null) (p.team === 'CT' ? ct : t).push(strength);
    }
    // A single observed gun should not stand in for a whole team.
    if (!ct.length || !t.length || ct.length * 2 < alive.CT || t.length * 2 < alive.T) return 0;
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    return (avg(ct) - avg(t)) * 0.25;
  }

  private ctChance(alive: Pair, planted: boolean, economy: number): number {
    if (alive.ct <= 0) return 0;
    if (alive.t <= 0 && !planted) return 1;
    const odds = 2.35 * Math.log((alive.ct + 0.35) / (alive.t + 0.35)) + economy - Number(planted) * 0.90;
    return 1 / (1 + Math.exp(-odds));
  }

  totals(winner?: Team): Map<string, RatingTotals> {
    const score = new Map<string, RatingTotals>();
    const killWeights = new Map<string, number[]>();
    for (const [key, side] of this.participants) {
      const alive = !this.deaths.has(key);
      const saved = playingSide(winner ?? 'NONE') && winner !== side;
      score.set(key, { ...emptyRating(), rounds: 1, survival: alive ? (saved ? 0.25 : 1) : 0, kast: Number(alive) });
    }
    for (const hits of this.damage.values()) {
      for (const [key, hit] of hits) {
        const row = score.get(key);
        if (row) row.damage += hit.weighted;
      }
    }
    for (const kill of this.kills.values()) {
      const actor = score.get(kill.attacker);
      const victim = score.get(kill.victim);
      if (!actor || !victim) continue;
      actor.kills += kill.weight;
      actor.kast = 1;
      const weights = killWeights.get(kill.attacker) ?? [];
      weights.push(kill.weight);
      killWeights.set(kill.attacker, weights);
      victim.swing -= kill.swing;
      if (kill.traded) victim.kast = 1;

      const hits = this.damage.get(kill.victim);
      const flashers = this.flashes.get(kill.victim) ?? new Set<string>();
      const helpers = [...(hits?.entries() ?? [])].filter(([key]) => key !== kill.attacker && score.has(key));
      const flashes = [...flashers].filter((key) => key !== kill.attacker && score.has(key));
      const damageShare = helpers.length ? 0.30 : 0;
      const flashShare = flashes.length ? 0.15 : 0;
      const totalHelp = helpers.reduce((sum, [, hit]) => sum + hit.amount, 0);
      actor.swing += kill.swing * (1 - damageShare - flashShare);
      for (const [key, hit] of helpers) {
        const helper = score.get(key)!;
        helper.swing += kill.swing * damageShare * hit.amount / totalHelp;
        if (hit.amount >= 40) helper.kast = 1;
      }
      for (const key of flashes) {
        const helper = score.get(key)!;
        helper.swing += kill.swing * flashShare / flashes.length;
        helper.kast = 1;
      }
      // A successful trade also salvages some of the original victim's swing loss.
      if (kill.traded) {
        const trader = score.get(kill.traded);
        if (trader) {
          const tradeCredit = 0.15 * (this.kills.get(kill.attacker)?.swing ?? 0);
          trader.swing -= tradeCredit;
          victim.swing += tradeCredit;
        }
      }
    }
    for (const [key, weights] of killWeights) {
      const n = Math.min(weights.length, 5);
      score.get(key)!.multis = n * n * weights.reduce((a, b) => a + b, 0) / weights.length;
    }
    this.adjustParticipation(score);
    return score;
  }

  private adjustParticipation(score: Map<string, RatingTotals>): void {
    const known = { CT: [] as number[], T: [] as number[] };
    const count = { CT: 0, T: 0 };
    for (const [key, team] of this.participants) {
      count[team]++;
      const strength = this.strength(key);
      if (strength !== null) known[team].push(strength);
    }
    for (const [key, team] of this.participants) {
      const strength = this.strength(key);
      const enemy = team === 'CT' ? 'T' : 'CT';
      const opposition = known[enemy];
      if (strength === null || !opposition.length || opposition.length * 2 < count[enemy]) continue;
      const gap = opposition.reduce((a, b) => a + b, 0) / opposition.length - strength;
      const row = score.get(key)!;
      row.survival *= clamp(1 + gap * 0.06, 0.75, 1.25);
      row.kast *= clamp(1 + gap * 0.04, 0.85, 1.15);
    }
  }
}
