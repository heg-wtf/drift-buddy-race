import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { buildTrackPath, buildTrackBounds } from "@/components/game/Track";
import {
  getTrackConfiguration,
  listTrackConfigurations,
  DEFAULT_TRACK_IDENTIFIER,
} from "@/components/game/tracks";
import { findFrameIndex } from "@/components/game/GhostCar";

const TRACKS_DIRECTORY = join(process.cwd(), "src/components/game/tracks");
const NON_TRACK_FILES = new Set([
  "index.ts",
  "types.ts",
  "trackContext.ts",
  "trackRegistry.ts",
]);

const allTracks = listTrackConfigurations();

describe("track registry", () => {
  it("registers at least the three shipped circuits", () => {
    expect(allTracks.length).toBeGreaterThanOrEqual(3);
  });

  it("resolves every registered identifier", () => {
    for (const track of allTracks) {
      const identifier = track.definition.identifier;
      expect(getTrackConfiguration(identifier).definition.identifier).toBe(
        identifier,
      );
    }
  });

  it("throws on an unregistered identifier rather than returning undefined", () => {
    expect(() => getTrackConfiguration("does-not-exist")).toThrow(
      /not found in registry/,
    );
  });

  it("exposes a default that is actually registered", () => {
    expect(() => getTrackConfiguration(DEFAULT_TRACK_IDENTIFIER)).not.toThrow();
  });

  it("has no duplicate identifiers", () => {
    const identifiers = allTracks.map((track) => track.definition.identifier);
    expect(new Set(identifiers).size).toBe(identifiers.length);
  });

  it("names each track file after the identifier it defines", () => {
    // identifier is a data key (leaderboard.track_id, ghost localStorage key).
    // Keeping the filename aligned stops the two from drifting apart again — the
    // Tokyo config once lived in silverstone-countryside-circuit.ts.
    const trackFiles = readdirSync(TRACKS_DIRECTORY)
      .filter((name) => name.endsWith(".ts") && !NON_TRACK_FILES.has(name))
      .map((name) => name.replace(/\.ts$/, ""))
      .sort();

    const identifiers = allTracks
      .map((track) => track.definition.identifier)
      .sort();

    expect(trackFiles).toEqual(identifiers);
  });
});

describe("track definitions", () => {
  it.each(allTracks.map((track) => [track.definition.identifier, track]))(
    "%s has a usable definition",
    (_identifier, track) => {
      const { definition } = track;

      expect(definition.controlPoints.length).toBeGreaterThanOrEqual(3);
      expect(definition.trackWidth).toBeGreaterThan(0);
      expect(definition.samplePointCount).toBeGreaterThan(
        definition.controlPoints.length,
      );
      expect(definition.displayName.trim()).not.toBe("");
      expect(definition.previewColor).toMatch(/^#[0-9a-fA-F]{6}$/);
      // The DB constraint on leaderboard.track_id accepts only this shape.
      expect(definition.identifier).toMatch(/^[a-z0-9-]{3,40}$/);
    },
  );
});

describe("buildTrackPath", () => {
  it("preserves the control points and closes the loop", () => {
    const controlPoints: [number, number][] = [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ];
    const path = buildTrackPath(controlPoints);

    expect(path.points).toHaveLength(controlPoints.length);
    expect(path.closed).toBe(true);
  });

  it("maps control points onto the xz plane at y=0", () => {
    const path = buildTrackPath([
      [10, 20],
      [30, 40],
      [50, 60],
    ]);

    expect(path.points[0].x).toBe(10);
    expect(path.points[0].y).toBe(0);
    expect(path.points[0].z).toBe(20);
  });

  it("returns to the start after a full traversal", () => {
    const path = buildTrackPath([
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ]);

    expect(path.getPointAt(0).distanceTo(path.getPointAt(0.9999))).toBeLessThan(
      1,
    );
  });
});

describe("buildTrackBounds", () => {
  const path = buildTrackPath([
    [0, 0],
    [200, 0],
    [200, 200],
    [0, 200],
  ]);
  const trackWidth = 20;
  const sampleCount = 200;
  const bounds = buildTrackBounds(path, trackWidth, sampleCount);

  it("returns matching-length inner, outer and centre arrays", () => {
    expect(bounds.centerPoints.length).toBe(bounds.innerPoints.length);
    expect(bounds.centerPoints.length).toBe(bounds.outerPoints.length);
    expect(bounds.centerPoints.length).toBeGreaterThan(0);
  });

  it("separates the edges by the track width at every sample", () => {
    // Every sample, not a stride: a closed curve repeats its first point at the
    // end, and that final sample's forward difference is degenerate. It used to
    // collapse inner and outer onto the centre line.
    for (let i = 0; i < bounds.centerPoints.length; i++) {
      const separation = bounds.innerPoints[i].distanceTo(
        bounds.outerPoints[i],
      );
      expect(
        separation,
        `sample ${i} of ${bounds.centerPoints.length}`,
      ).toBeCloseTo(trackWidth, 5);
    }
  });

  it("closes the loop with a duplicated final sample", () => {
    const first = bounds.centerPoints[0];
    const last = bounds.centerPoints[bounds.centerPoints.length - 1];
    expect(first.distanceTo(last)).toBeCloseTo(0, 5);
  });

  it("keeps the centre line midway between the edges", () => {
    for (let i = 0; i < bounds.centerPoints.length; i++) {
      const toInner = bounds.centerPoints[i].distanceTo(bounds.innerPoints[i]);
      const toOuter = bounds.centerPoints[i].distanceTo(bounds.outerPoints[i]);
      expect(toInner).toBeCloseTo(trackWidth / 2, 5);
      expect(toOuter).toBeCloseTo(trackWidth / 2, 5);
    }
  });

  it("scales the edge offset with the requested width", () => {
    const wider = buildTrackBounds(path, 40, sampleCount);
    expect(wider.innerPoints[0].distanceTo(wider.outerPoints[0])).toBeCloseTo(
      40,
      5,
    );
  });
});

describe("findFrameIndex", () => {
  const frames = [0, 1, 2, 3, 4].map((time) => ({
    time,
    x: 0,
    y: 0,
    z: 0,
    rotation: 0,
  }));

  it("finds the frame at an exact timestamp", () => {
    expect(findFrameIndex(frames, 2)).toBe(2);
  });

  it("finds the frame just before a timestamp between samples", () => {
    expect(findFrameIndex(frames, 2.7)).toBe(2);
  });

  it("clamps to the first frame before playback starts", () => {
    expect(findFrameIndex(frames, -5)).toBe(0);
  });

  it("clamps to the last frame past the end", () => {
    expect(findFrameIndex(frames, 99)).toBe(frames.length - 1);
  });

  it("handles a two-frame recording", () => {
    const pair = frames.slice(0, 2);
    expect(findFrameIndex(pair, 0)).toBe(0);
    expect(findFrameIndex(pair, 0.5)).toBe(0);
    expect(findFrameIndex(pair, 1)).toBe(1);
  });

  it("agrees with a linear scan across the whole range", () => {
    for (let time = -1; time <= 5; time += 0.25) {
      const expected = frames.reduce(
        (best, frame, index) => (frame.time <= time ? index : best),
        0,
      );
      expect(findFrameIndex(frames, time)).toBe(expected);
    }
  });
});
