type Vector = { x: number; y: number; z: number };
type Peak = { time: number; unit: Vector };

export type ShakeFilter = {
  gravity: Vector;
  start: number;
  last: number;
  peak?: Peak;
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
    peak: previous.peak,
  };
  if (now - start < 550 || previous.opened) return next;
  // A hand can reverse between two samples, without ever sampling a lull.
  // Compare the full impulse so a diagonal shake can change dominant axes.
  const impulse = Math.sqrt(x * x + y * y + z * z);
  const strength = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
  if (impulse < 5 || Math.abs(strength - 9.81) < 0.85) return next;
  const unit = { x: x / impulse, y: y / impulse, z: z / impulse };
  const peak = previous.peak;
  // Reject the immediate rebound of a single knock. A normal back-and-forth
  // can reverse well before the old 250 ms cutoff.
  if (peak && now - peak.time < 90) return next;
  if (
    peak &&
    now - peak.time <= 700 &&
    unit.x * peak.unit.x + unit.y * peak.unit.y + unit.z * peak.unit.z < -0.65
  ) {
    next.opened = true;
  } else {
    next.peak = { time: now, unit };
  }
  return next;
}
