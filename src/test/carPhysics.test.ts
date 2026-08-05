import { describe, it, expect } from "vitest";
import {
  ACCELERATION,
  FRAME_RATE_BASELINE,
  FRICTION_PER_FRAME,
  KNOCKBACK_DECAY_PER_FRAME,
  MAX_SPEED,
  MAX_SPEED_BOOST,
  accelerationMultiplierFor,
  applyFrameDecay,
  frameScaleFromDelta,
  maxSpeedFor,
} from "@/components/game/carPhysics";

/**
 * Mirrors the player integration order in Car.tsx exactly:
 * accelerate -> apply friction -> integrate position.
 * Returns steady-state units travelled per second.
 */
const simulateCruiseSpeed = (
  framesPerSecond: number,
  isBoosting: boolean,
  seconds = 10,
): number => {
  const delta = 1 / framesPerSecond;
  const frameScale = frameScaleFromDelta(delta);
  const maxSpeed = maxSpeedFor(isBoosting);
  const accelerationMultiplier = accelerationMultiplierFor(isBoosting);

  let velocity = 0;
  let distance = 0;
  const frameCount = Math.round(seconds * framesPerSecond);

  for (let frame = 0; frame < frameCount; frame++) {
    velocity = Math.min(
      velocity + ACCELERATION * accelerationMultiplier * delta,
      maxSpeed,
    );
    velocity *= applyFrameDecay(FRICTION_PER_FRAME, frameScale);
    distance += velocity * frameScale;
  }

  return distance / seconds;
};

/** The pre-fix integration: position advanced per frame, friction per frame. */
const simulateCruiseSpeedBeforeFix = (
  framesPerSecond: number,
  isBoosting: boolean,
  seconds = 10,
): number => {
  const delta = 1 / framesPerSecond;
  const maxSpeed = maxSpeedFor(isBoosting);
  const accelerationMultiplier = accelerationMultiplierFor(isBoosting);

  let velocity = 0;
  let distance = 0;
  const frameCount = Math.round(seconds * framesPerSecond);

  for (let frame = 0; frame < frameCount; frame++) {
    velocity = Math.min(
      velocity + ACCELERATION * accelerationMultiplier * delta,
      maxSpeed,
    );
    velocity *= FRICTION_PER_FRAME;
    distance += velocity;
  }

  return distance / seconds;
};

const REFRESH_RATES = [30, 60, 75, 100, 120, 144];

describe("frameScaleFromDelta", () => {
  it("is exactly 1 at the 60fps baseline", () => {
    expect(frameScaleFromDelta(1 / FRAME_RATE_BASELINE)).toBe(1);
  });

  it("halves at double the baseline refresh rate", () => {
    expect(frameScaleFromDelta(1 / 120)).toBeCloseTo(0.5, 10);
  });

  it("doubles at half the baseline refresh rate", () => {
    expect(frameScaleFromDelta(1 / 30)).toBeCloseTo(2, 10);
  });
});

describe("applyFrameDecay", () => {
  it("returns the raw per-frame factor at the baseline", () => {
    expect(applyFrameDecay(FRICTION_PER_FRAME, 1)).toBeCloseTo(
      FRICTION_PER_FRAME,
      12,
    );
    expect(applyFrameDecay(KNOCKBACK_DECAY_PER_FRAME, 1)).toBeCloseTo(
      KNOCKBACK_DECAY_PER_FRAME,
      12,
    );
  });

  it("is invariant to how elapsed time is split into frames", () => {
    for (const factor of [FRICTION_PER_FRAME, KNOCKBACK_DECAY_PER_FRAME]) {
      const oneStep = applyFrameDecay(factor, 1);
      const twoHalfSteps =
        applyFrameDecay(factor, 0.5) * applyFrameDecay(factor, 0.5);
      const fourQuarterSteps = applyFrameDecay(factor, 0.25) ** 4;

      expect(twoHalfSteps).toBeCloseTo(oneStep, 12);
      expect(fourQuarterSteps).toBeCloseTo(oneStep, 12);
    }
  });

  it("leaves a value untouched over a zero-length frame", () => {
    expect(applyFrameDecay(FRICTION_PER_FRAME, 0)).toBe(1);
  });
});

describe("speed lookups", () => {
  it("selects the boost ceiling only while boosting", () => {
    expect(maxSpeedFor(false)).toBe(MAX_SPEED);
    expect(maxSpeedFor(true)).toBe(MAX_SPEED_BOOST);
    expect(MAX_SPEED_BOOST).toBeGreaterThan(MAX_SPEED);
  });

  it("does not multiply acceleration unless boosting", () => {
    expect(accelerationMultiplierFor(false)).toBe(1);
    expect(accelerationMultiplierFor(true)).toBeGreaterThan(1);
  });
});

describe("frame-rate independence of cruise speed", () => {
  it("preserves the 60fps baseline exactly", () => {
    // The whole point of scaling by delta*60: at 60fps nothing changes.
    for (const isBoosting of [false, true]) {
      expect(simulateCruiseSpeed(60, isBoosting)).toBeCloseTo(
        simulateCruiseSpeedBeforeFix(60, isBoosting),
        9,
      );
    }
  });

  it("holds cruise speed within 3% across 30-144fps", () => {
    const baseline = simulateCruiseSpeed(60, false);
    for (const framesPerSecond of REFRESH_RATES) {
      const speed = simulateCruiseSpeed(framesPerSecond, false);
      const drift = Math.abs(speed - baseline) / baseline;
      expect(
        drift,
        `${framesPerSecond}fps drifted ${(drift * 100).toFixed(1)}% (${speed.toFixed(1)} vs ${baseline.toFixed(1)} u/s)`,
      ).toBeLessThan(0.03);
    }
  });

  it("holds boost speed within 3% across 30-144fps", () => {
    const baseline = simulateCruiseSpeed(60, true);
    for (const framesPerSecond of REFRESH_RATES) {
      const speed = simulateCruiseSpeed(framesPerSecond, true);
      const drift = Math.abs(speed - baseline) / baseline;
      expect(
        drift,
        `${framesPerSecond}fps drifted ${(drift * 100).toFixed(1)}%`,
      ).toBeLessThan(0.03);
    }
  });

  it("documents the regression it replaces", () => {
    // Guards against silently reverting to per-frame integration: before the
    // fix a 120Hz display cruised far faster than a 60Hz one.
    const before60 = simulateCruiseSpeedBeforeFix(60, false);
    const before120 = simulateCruiseSpeedBeforeFix(120, false);
    expect(before120 / before60).toBeGreaterThan(1.3);

    const after60 = simulateCruiseSpeed(60, false);
    const after120 = simulateCruiseSpeed(120, false);
    expect(after120 / after60).toBeLessThan(1.03);
  });
});
