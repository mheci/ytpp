import { describe, it, expect } from 'vitest';
import {
  computeLoopMarkerGeometry,
  createABLoopState,
  nudgeLoopPointA,
  nudgeLoopPointB,
  setLoopPointA,
  setLoopPointB,
  shouldLoopJump,
  toggleLoopActive,
} from '../../src/features/enhancer/ab-loop';

describe('A-B Loop state machine', () => {
  it('sets point A then point B and activates the loop', () => {
    let state = createABLoopState();
    state = setLoopPointA(state, 15.2, 120);
    expect(state).toEqual({ pointA: 15.2, pointB: null, active: false });

    state = setLoopPointB(state, 42.8, 120);
    expect(state).toEqual({ pointA: 15.2, pointB: 42.8, active: true });
  });

  it('auto-swaps points when B is set earlier than A', () => {
    let state = setLoopPointA(createABLoopState(), 50, 120);
    state = setLoopPointB(state, 20, 120);
    expect(state).toEqual({ pointA: 20, pointB: 50, active: true });
  });

  it('defaults A to 0 when B is set first', () => {
    const state = setLoopPointB(createABLoopState(), 30, 120);
    expect(state).toEqual({ pointA: 0, pointB: 30, active: true });
  });

  it('rejects point B if too close to point A', () => {
    const withA = setLoopPointA(createABLoopState(), 10, 120);
    const next = setLoopPointB(withA, 10.1, 120);
    expect(next).toBe(withA);
  });

  it('nudges A and B by +/-0.5s while respecting bounds and min gap', () => {
    let state = setLoopPointB(setLoopPointA(createABLoopState(), 10, 60), 11, 60);

    state = nudgeLoopPointA(state, -0.5, 60);
    expect(state.pointA).toBe(9.5);

    // Nudging A past B - 0.25 clamps at 10.75
    state = nudgeLoopPointA(state, 5, 60);
    expect(state.pointA).toBe(10.75);

    // Nudging B past duration clamps to duration
    state = nudgeLoopPointB(state, 100, 60);
    expect(state.pointB).toBe(60);

    // Nudging A below 0 clamps at 0
    state = nudgeLoopPointA(state, -50, 60);
    expect(state.pointA).toBe(0);
  });

  it('detects loop jump threshold and respects pause toggle', () => {
    const active = setLoopPointB(setLoopPointA(createABLoopState(), 10, 100), 20, 100);
    expect(shouldLoopJump(active, 19.5)).toBe(false);
    expect(shouldLoopJump(active, 19.96)).toBe(true);
    expect(shouldLoopJump(active, 20.4)).toBe(true);

    const paused = toggleLoopActive(active);
    expect(paused.active).toBe(false);
    expect(shouldLoopJump(paused, 20.5)).toBe(false);
  });

  it('computes accurate percentage marker geometry for progress bar', () => {
    const state = setLoopPointB(setLoopPointA(createABLoopState(), 30, 120), 90, 120);
    expect(computeLoopMarkerGeometry(state, 120)).toEqual({
      startPct: 25,
      endPct: 75,
      widthPct: 50,
    });

    expect(computeLoopMarkerGeometry(createABLoopState(), 120)).toBeNull();
    expect(computeLoopMarkerGeometry(state, 0)).toBeNull();
  });
});
