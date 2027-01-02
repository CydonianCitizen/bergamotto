export type Spring = { value: number; velocity: number };

/**
 * Moves a spring forward in time and keeps its velocity, so it can change target halfway.
 *
 * `response` is the length of one swing in seconds. With `damping` 1 it never overshoots.
 * This is the exact solution, so a late frame cannot make it unstable.
 */
export function advance({ value, velocity }: Spring, target: number, seconds: number, response = 0.36, damping = 0.8): Spring {
  const speed = 2 * Math.PI / response;
  const pull = damping * speed;
  const frequency = speed * Math.sqrt(1 - damping * damping);
  const offset = value - target;
  const swing = (velocity + pull * offset) / frequency;
  const decay = Math.exp(-pull * seconds);
  const cos = Math.cos(frequency * seconds);
  const sin = Math.sin(frequency * seconds);
  return {
    value: target + decay * (offset * cos + swing * sin),
    velocity: decay * (velocity * cos - (pull * swing + frequency * offset) * sin),
  };
}

/** The angle equal to `target` that is closest to `from`, so a slice never takes the long way around. */
export function nearestAngle(from: number, target: number) {
  return from + ((target - from + 540) % 360 + 360) % 360 - 180;
}
