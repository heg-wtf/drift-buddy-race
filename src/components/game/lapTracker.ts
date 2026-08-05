// Lap detection from normalized track progress (0..1).
//
// Progress is sampled every frame and wraps from ~1 back to ~0 when the car
// crosses the start/finish line. The car is spawned at t=0.995 — just behind the
// line — so the very first wrap marks the *start* of lap 1, not the end of one.
// Getting that first crossing wrong either eats a lap or times the first lap from
// the countdown instead of the line.

/** Progress must exceed this before a wrap counts as a crossing. */
export const CROSSING_HIGH_THRESHOLD = 0.85;
/** ...and must fall below this after the wrap. */
export const CROSSING_LOW_THRESHOLD = 0.15;

export interface LapTrackerState {
  /** Whether the line has been crossed once since the race began. */
  hasStarted: boolean;
  /** Timestamp (ms) the current lap began. */
  lapStartTime: number;
  previousProgress: number;
  /** Fastest completed lap in seconds; Infinity until one is completed. */
  bestLapTime: number;
}

export type LapEvent =
  | { type: "none" }
  /** Crossed the line for the first time: lap 1 timing starts now. */
  | { type: "lap-started" }
  | { type: "lap-completed"; lapTime: number; isPersonalBest: boolean };

export const createLapTrackerState = (
  startTime: number,
): LapTrackerState => ({
  hasStarted: false,
  lapStartTime: startTime,
  previousProgress: 0,
  bestLapTime: Infinity,
});

/**
 * True when progress wrapped from near the end of the lap to near the start.
 *
 * The two thresholds leave a wide dead band so that ordinary frame-to-frame
 * jitter, and driving backwards over the line, cannot register a lap.
 */
export const hasCrossedStartLine = (
  previousProgress: number,
  currentProgress: number,
): boolean =>
  previousProgress > CROSSING_HIGH_THRESHOLD &&
  currentProgress < CROSSING_LOW_THRESHOLD;

/**
 * Folds one progress sample into the tracker.
 *
 * Pure: returns the next state plus the event the caller should act on, so the
 * component can keep its side effects (ghost recording, sound, React state) out
 * of the detection logic.
 */
export const advanceLapTracker = (
  state: LapTrackerState,
  currentProgress: number,
  now: number,
): { state: LapTrackerState; event: LapEvent } => {
  if (!hasCrossedStartLine(state.previousProgress, currentProgress)) {
    return {
      state: { ...state, previousProgress: currentProgress },
      event: { type: "none" },
    };
  }

  if (!state.hasStarted) {
    return {
      state: {
        ...state,
        hasStarted: true,
        lapStartTime: now,
        previousProgress: currentProgress,
      },
      event: { type: "lap-started" },
    };
  }

  const lapTime = (now - state.lapStartTime) / 1000;
  const isPersonalBest = lapTime < state.bestLapTime;

  return {
    state: {
      ...state,
      lapStartTime: now,
      previousProgress: currentProgress,
      bestLapTime: isPersonalBest ? lapTime : state.bestLapTime,
    },
    event: { type: "lap-completed", lapTime, isPersonalBest },
  };
};
