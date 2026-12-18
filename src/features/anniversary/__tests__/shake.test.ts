import { sampleShake, type ShakeFilter } from '../shake';

function gesture(impulses: Record<number, number[]>, turn = false) {
  let state: ShakeFilter | null = null;
  for (let i = 0; i < 70; i++) {
    const theta = turn ? (Math.max(0, Math.min(1, (i - 20) / 8)) * Math.PI) / 2 : 0;
    const [x, y, z] = impulses[i] ?? [0, 0, 0];
    state = sampleShake(
      state,
      { x, y: y - 9.81 * Math.sin(theta), z: z - 9.81 * Math.cos(theta) },
      i * 32
    );
  }
  return state?.opened;
}

it('rejects settling, walking, rotation, bumps and non-alternating impulses', () => {
  expect(gesture({ 1: [8, 0, 0], 12: [-8, 0, 0] })).toBe(false);
  expect(
    gesture(
      Object.fromEntries(Array.from({ length: 70 }, (_, i) => [i, [0.4, 1, 3 * Math.sin(i / 3)]]))
    )
  ).toBe(false);
  expect(gesture({}, true)).toBe(false);
  expect(gesture({ 24: [11, 0, 0] }, true)).toBe(false);
  expect(gesture({ 24: [11, 0, 0], 26: [-10, 0, 0] })).toBe(false);
  expect(gesture({ 24: [8, 0, 0], 34: [8, 0, 0] })).toBe(false);
  expect(gesture({ 24: [8, 0, 0], 34: [0, -8, 0] })).toBe(false);
  expect(gesture({ 24: [8, 0, 0], 49: [-8, 0, 0] })).toBe(false);
});
it('recognizes opposing impulses on one axis with a quiet gap, and resets after suspension', () => {
  expect(gesture({ 24: [8, 0, 0], 34: [-8, 0, 0] })).toBe(true);
  expect(gesture({ 24: [0, -8, 0], 44: [0, 8, 0] })).toBe(true);
  const first = sampleShake(null, { x: 0, y: 0, z: -9.81 }, 0);
  const reset = sampleShake(
    { ...first, peak: { time: 1200, unit: { x: 1, y: 0, z: 0 } } },
    { x: -9, y: 0, z: -9.81 },
    1600
  );
  expect(reset.peak).toBeUndefined();
  expect(reset.opened).toBe(false);
});

it('accepts a quick diagonal reversal and continuous 4 Hz shakes between sensor samples', () => {
  expect(gesture({ 24: [4.4, 3.6, 0], 28: [-3.8, -4.2, 0] })).toBe(true);
  expect(
    gesture(
      Object.fromEntries(
        Array.from({ length: 32 }, (_, i) => [
          20 + i,
          [8 * Math.sin((2 * Math.PI * (i + 0.5)) / 8), 0, 0],
        ])
      )
    )
  ).toBe(true);
});
