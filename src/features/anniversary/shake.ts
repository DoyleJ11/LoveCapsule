type Vector = { x: number; y: number; z: number };
type Axis = keyof Vector;
type Peak = { time: number; axis: Axis; direction: number };

export type ShakeFilter = {
  gravity: Vector;
  start: number;
  last: number;
  peak?: Peak;
  quiet: boolean;
  opened: boolean;
};

// Only transient filter state lives on the UI thread. Reanimated's iOS raw
// accelerometer includes gravity and reports metres per second squared.
export function sampleShake(previous: ShakeFilter | null, a: Vector, now: number): ShakeFilter {
  'worklet';
  if (!previous || now - previous.last > 180) {
    return {
      gravity: { x: a.x, y: a.y, z: a.z },
      start: now,
      last: now,
      quiet: true,
      opened: false,
    };
  }
  const { gravity, start, last } = previous;
  const x = a.x - gravity.x,
    y = a.y - gravity.y,
    z = a.z - gravity.z;
  const dt = Math.max(0, now - last);
  const alpha = 1 - Math.exp(-dt / 160);
  const next: ShakeFilter = {
    gravity: { x: gravity.x + x * alpha, y: gravity.y + y * alpha, z: gravity.z + z * alpha },
    last: now,
    start,
    opened: previous.opened,
    quiet: previous.quiet,
    peak: previous.peak,
  };
  if (now - start < 550 || previous.opened) return next;
  const axis: Axis =
    Math.abs(x) > Math.abs(y)
      ? Math.abs(x) > Math.abs(z)
        ? 'x'
        : 'z'
      : Math.abs(y) > Math.abs(z)
        ? 'y'
        : 'z';
  const value = a[axis] - gravity[axis];
  if (Math.abs(value) < 3) next.quiet = true;
  // A changing orientation can produce a high-pass residual but its raw
  // magnitude stays close to 1g. Require a distinct impulse and a lull.
  const strength = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
  if (!next.quiet || Math.abs(value) < 6.3 || Math.abs(strength - 9.81) < 1.15) return next;
  next.quiet = false;
  const direction = Math.sign(value);
  const peak = previous.peak;
  if (peak && now - peak.time < 250) return next;
  if (peak && now - peak.time <= 700 && axis === peak.axis && direction === -peak.direction) {
    next.opened = true;
  } else {
    next.peak = { time: now, axis, direction };
  }
  return next;
}
