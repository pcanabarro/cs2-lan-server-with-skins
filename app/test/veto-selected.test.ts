import { describe, expect, it } from 'vitest';
import { applyVetoAction, createVeto, currentStep, parseSetup, recordMapResult, seriesProgress, setMapResult, type VetoSetup, type VetoState } from '../src/core/veto.js';
import { validSavedVeto } from '../src/server/vetoStorage.js';

const pool = ['de_nuke', 'de_mirage', 'de_inferno', 'de_dust2'];
const setup = (mode: VetoSetup['mode']): VetoSetup => {
  const parsed = parseSetup({ format: 'selected', mode, teams: ['Alpha', 'Bravo'], pool });
  if (typeof parsed === 'string') throw new Error(parsed);
  return parsed;
};
const win = (state: VetoState, index: number, winner: 0 | 1) => expect(setMapResult(state, index, winner, 1)).toBeNull();

describe('Selected: every selected map is played', () => {
  it('In order keeps the selection order, with a knife round on every map', () => {
    const state = createVeto(setup('ordered'));
    expect(state.status).toBe('done');
    expect(state.series.map((s) => s.map)).toEqual(pool);
    expect(state.series.every((s) => s.knife && s.startsCt === null && s.pickedBy === null)).toBe(true);
  });

  it('keeps going after a team already won most of the maps', () => {
    const state = createVeto(setup('ordered'));
    win(state, 0, 0);
    win(state, 1, 0);
    win(state, 2, 0);
    // A BO would be over at 3-0; Selected still plays map 4.
    expect(seriesProgress(state)).toMatchObject({ wins: [3, 0], winner: null, next: 3, complete: false });
    win(state, 3, 1);
    expect(seriesProgress(state)).toMatchObject({ wins: [3, 1], winner: 0, next: null, complete: true });
  });

  it('ends in a tie when both teams won as many maps', () => {
    const state = createVeto(setup('ordered'));
    [0, 1, 0, 1].forEach((w, i) => win(state, i, w as 0 | 1));
    expect(seriesProgress(state)).toMatchObject({ wins: [2, 2], winner: null, next: null, complete: true });
  });

  it('records game-over results after the knife round set the sides', () => {
    const state = createVeto(setup('ordered'));
    state.series[0].startsCt = 1;
    expect(recordMapResult(state, 'de_nuke', { ct: 13, t: 5 }, 1)).toBe(true);
    expect(state.series[0].result?.winner).not.toBeUndefined();
    expect(seriesProgress(state).next).toBe(1);
  });

  it('Ban & pick has no bans: the picks set the order of every map', () => {
    const state = createVeto(setup('veto'));
    expect(state.steps.some((s) => s.action === 'ban')).toBe(false);
    while (state.status !== 'done') {
      const step = currentStep(state)!;
      const error = step.action === 'side'
        ? applyVetoAction(state, step.team, { action: 'side', side: 'CT' })
        : applyVetoAction(state, step.team, { action: 'pick', map: pool.find((m) => !state.series.some((s) => s.map === m))! });
      expect(error).toBeNull();
    }
    expect(state.series).toHaveLength(pool.length);
  });

  it('Random draw plays every map', () => {
    const state = createVeto(setup('random'));
    expect([...state.series.map((s) => s.map)].sort()).toEqual([...pool].sort());
  });

  it('In order only works with Selected', () => {
    expect(parseSetup({ format: 'bo3', mode: 'ordered', pool })).toBe('In order works with Selected only.');
    expect(parseSetup({ format: 'selected', mode: 'ordered', pool: [] })).toBe('Choose the maps to play.');
  });

  it('a saved Selected series loads back', () => {
    const state = createVeto(setup('ordered'));
    expect(validSavedVeto({ state } as Parameters<typeof validSavedVeto>[0])).toBe(true);
  });

  it('a BO3 still stops once it is decided', () => {
    const parsed = parseSetup({ format: 'bo3', mode: 'random', pool });
    if (typeof parsed === 'string') throw new Error(parsed);
    const state = createVeto(parsed);
    win(state, 0, 0);
    win(state, 1, 0);
    expect(seriesProgress(state)).toMatchObject({ winner: 0, next: null, complete: true });
  });
});
