import { describe, expect, it } from 'vitest';
import { applyVetoAction, createVeto, currentStep, MAPS_IN_SERIES, remainingMaps, type VetoFormat, type VetoState } from '../src/core/veto.js';
import { validSavedVeto } from '../src/server/vetoStorage.js';

const pool = ['de_mirage', 'de_inferno', 'de_dust2', 'de_nuke', 'de_ancient', 'de_anubis', 'de_train'];

function finished(format: VetoFormat): VetoState {
  const state = createVeto({ format, mode: 'veto', teams: ['Team A', 'Team B'], pool });
  for (let step = currentStep(state); step && state.status !== 'done'; step = currentStep(state)) {
    const error = applyVetoAction(state, step.team, step.action === 'side' ? { action: 'side', side: 'CT' } : { action: step.action, map: remainingMaps(state)[0] });
    if (error) throw new Error(error);
  }
  return state;
}

describe('saved veto', () => {
  // A BO7 used to be refused (limit of 5 maps), so it was lost when the app restarted.
  it.each(Object.keys(MAPS_IN_SERIES) as VetoFormat[])('restores a finished %s after a restart', (format) => {
    const state = JSON.parse(JSON.stringify(finished(format))) as VetoState;
    expect(state.series).toHaveLength(MAPS_IN_SERIES[format]);
    expect(validSavedVeto({ state })).toBe(true);
  });

  it('refuses more maps than the series has', () => {
    const state = finished('bo3');
    state.series.push({ map: 'de_train', pickedBy: null, startsCt: null, knife: false });
    expect(validSavedVeto({ state })).toBe(false);
  });
});
