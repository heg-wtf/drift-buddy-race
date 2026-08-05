// Car physics constants and frame-rate normalization helpers.
//
// The simulation is tuned against a 60fps baseline. Everything here converts a
// frame's `delta` into a scale factor relative to that baseline so the same
// inputs travel the same distance per second on a 30Hz, 60Hz or 144Hz display.
//
// Before this normalization, position was integrated per frame rather than per
// second (`position += velocity`), so distance covered per second scaled with
// refresh rate — a 120Hz display drove roughly 41% faster at cruise and 85%
// faster on boost, which made lap times a function of hardware.

export const FRAME_RATE_BASELINE = 60;

export const ACCELERATION = 1.0;
export const TURN_SPEED = 2.8;
export const STEERING_DAMPING = 0.6;
export const MAX_SPEED = 1.18;
export const MAX_SPEED_BOOST = 1.8;
export const BOOST_ACCELERATION_MULTIPLIER = 2.0;
export const REVERSE_MAX_SPEED_FACTOR = 0.5;

/** Per-frame multiplicative factors, expressed at the 60fps baseline. */
export const FRICTION_PER_FRAME = 0.99;
export const KNOCKBACK_DECAY_PER_FRAME = 0.85;

/** Multiplier that converts the display speed readout to km/h. */
export const SPEED_DISPLAY_MULTIPLIER = 85;

/**
 * How many baseline (60fps) frames this frame represents.
 * Exactly 1 at 60fps, 0.5 at 120fps, 2 at 30fps.
 */
export const frameScaleFromDelta = (delta: number): number =>
  delta * FRAME_RATE_BASELINE;

/**
 * Applies a per-frame multiplicative decay over an arbitrary frame length.
 *
 * Uses exponentiation rather than multiplication so the result is invariant to
 * how the elapsed time is split into frames: decaying once over two baseline
 * frames equals decaying twice over one.
 */
export const applyFrameDecay = (
  perFrameFactor: number,
  frameScale: number,
): number => perFrameFactor ** frameScale;

/** Top speed for the current input state. */
export const maxSpeedFor = (isBoosting: boolean): number =>
  isBoosting ? MAX_SPEED_BOOST : MAX_SPEED;

/** Forward acceleration multiplier for the current input state. */
export const accelerationMultiplierFor = (isBoosting: boolean): number =>
  isBoosting ? BOOST_ACCELERATION_MULTIPLIER : 1;
