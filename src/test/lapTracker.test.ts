import { describe, it, expect } from "vitest";
import {
  CROSSING_HIGH_THRESHOLD,
  CROSSING_LOW_THRESHOLD,
  advanceLapTracker,
  createLapTrackerState,
  hasCrossedStartLine,
  type LapEvent,
  type LapTrackerState,
} from "@/components/game/lapTracker";

/** Feeds a progress series through the tracker, collecting non-empty events. */
const runProgressSeries = (
  samples: { progress: number; now: number }[],
  startTime = 0,
): { state: LapTrackerState; events: LapEvent[] } => {
  let state = createLapTrackerState(startTime);
  const events: LapEvent[] = [];

  for (const sample of samples) {
    const result = advanceLapTracker(state, sample.progress, sample.now);
    state = result.state;
    if (result.event.type !== "none") events.push(result.event);
  }

  return { state, events };
};

/**
 * Samples for one complete lap: away from the line, round the track, then the
 * wrap back past it. The wrap lands exactly on `startAt + lapDurationMs`, so a
 * lap fed through this helper measures exactly `lapDurationMs`.
 */
const lapSamples = (startAt: number, lapDurationMs: number) => {
  const midLapPoints = [0.1, 0.3, 0.5, 0.7, 0.9, 0.99];
  const samples = midLapPoints.map((progress, index) => ({
    progress,
    now: startAt + (lapDurationMs * (index + 1)) / (midLapPoints.length + 1),
  }));
  // The crossing that completes the lap.
  samples.push({ progress: 0.02, now: startAt + lapDurationMs });
  return samples;
};

describe("hasCrossedStartLine", () => {
  it("detects a wrap past the line", () => {
    expect(hasCrossedStartLine(0.99, 0.01)).toBe(true);
  });

  it("ignores ordinary forward progress", () => {
    expect(hasCrossedStartLine(0.4, 0.45)).toBe(false);
    expect(hasCrossedStartLine(0.86, 0.9)).toBe(false);
  });

  it("ignores a drop that does not reach the low threshold", () => {
    expect(hasCrossedStartLine(0.99, CROSSING_LOW_THRESHOLD)).toBe(false);
  });

  it("ignores a wrap that did not start high enough", () => {
    expect(hasCrossedStartLine(CROSSING_HIGH_THRESHOLD, 0.01)).toBe(false);
  });

  it("ignores driving backwards over the line", () => {
    // Reversing across the line reads as low -> high, never high -> low.
    expect(hasCrossedStartLine(0.02, 0.98)).toBe(false);
  });

  it("leaves a dead band wide enough to swallow frame jitter", () => {
    expect(CROSSING_HIGH_THRESHOLD).toBeGreaterThan(CROSSING_LOW_THRESHOLD);
    expect(CROSSING_HIGH_THRESHOLD - CROSSING_LOW_THRESHOLD).toBeGreaterThan(
      0.5,
    );
  });
});

describe("advanceLapTracker", () => {
  it("treats the first crossing as the start of lap 1, not a completed lap", () => {
    // The car spawns at t=0.995, so its first wrap must not score a lap.
    const { events } = runProgressSeries([
      { progress: 0.995, now: 0 },
      { progress: 0.01, now: 100 },
    ]);

    expect(events).toEqual([{ type: "lap-started" }]);
  });

  it("times lap 1 from the line crossing, not from the countdown", () => {
    // Race starts at t=0, but the car only reaches the line at t=5000ms.
    // A 20s lap must measure 20s, not the 25s elapsed since the countdown.
    const { state, events } = runProgressSeries(
      [
        { progress: 0.995, now: 4900 },
        { progress: 0.01, now: 5000 },
        ...lapSamples(5000, 20000),
      ],
      0,
    );

    expect(events[0]).toEqual({ type: "lap-started" });
    expect(events[1]).toMatchObject({ type: "lap-completed", lapTime: 20 });
    expect(state.lapStartTime).toBe(25000);
  });

  it("counts one event per lap across a 3-lap race", () => {
    const samples = [
      { progress: 0.995, now: 0 },
      { progress: 0.01, now: 100 },
      ...lapSamples(100, 20000),
      ...lapSamples(20100, 19000),
      ...lapSamples(39100, 21000),
    ];

    const { events } = runProgressSeries(samples);
    const completed = events.filter((e) => e.type === "lap-completed");

    expect(events[0]).toEqual({ type: "lap-started" });
    expect(completed).toHaveLength(3);
  });

  it("tracks the personal best and only flags genuine improvements", () => {
    const { state, events } = runProgressSeries([
      { progress: 0.995, now: 0 },
      { progress: 0.01, now: 0 },
      ...lapSamples(0, 20000),
      ...lapSamples(20000, 19000),
      ...lapSamples(39000, 21000),
    ]);

    const bestFlags = events
      .filter((event) => event.type === "lap-completed")
      .map((event) => event.isPersonalBest);

    // 20s sets the first best, 19s improves it, 21s does not.
    expect(bestFlags).toEqual([true, true, false]);
    expect(state.bestLapTime).toBe(19);
  });

  it("emits nothing while simply driving along the track", () => {
    const { events } = runProgressSeries([
      { progress: 0.1, now: 0 },
      { progress: 0.4, now: 1000 },
      { progress: 0.8, now: 2000 },
    ]);

    expect(events).toEqual([]);
  });

  it("does not mutate the state passed in", () => {
    const state = createLapTrackerState(0);
    const frozen = Object.freeze({ ...state });

    advanceLapTracker(frozen, 0.5, 1000);
    advanceLapTracker(frozen, 0.01, 1000);

    expect(frozen.previousProgress).toBe(state.previousProgress);
    expect(frozen.hasStarted).toBe(false);
  });

  it("starts with no best lap recorded", () => {
    expect(createLapTrackerState(0).bestLapTime).toBe(Infinity);
  });
});
