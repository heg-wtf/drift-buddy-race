import { describe, it, expect } from "vitest";
import * as THREE from "three";
import {
  PLACEMENT_CLEARANCE,
  isPositionSafe,
  isSafeFromDistantTrack,
  seededRandom,
} from "@/components/game/placement";

/** A straight run of samples along +X at z=0, one unit apart. */
const straightTrack = (pointCount: number) =>
  Array.from(
    { length: pointCount },
    (_, index) => new THREE.Vector3(index, 0, 0),
  );

describe("seededRandom", () => {
  it("is deterministic for a given seed", () => {
    for (const seed of [0, 1, 42, 1000, -7, 3.5]) {
      expect(seededRandom(seed)).toBe(seededRandom(seed));
    }
  });

  it("stays within [0, 1)", () => {
    for (let seed = 0; seed < 500; seed++) {
      const value = seededRandom(seed);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it("decorrelates the offsets the callers actually use", () => {
    // Scenery draws several independent attributes per object by multiplying the
    // index by different primes. Those must not collapse onto the same value.
    const offsets = [31, 47, 61, 73, 89, 103, 137];
    for (let index = 1; index < 40; index++) {
      const values = offsets.map((offset) => seededRandom(index * offset));
      expect(new Set(values).size).toBe(offsets.length);
    }
  });
});

describe("isPositionSafe", () => {
  const trackPoints = straightTrack(60);
  const trackHalfWidth = 10;
  const radius = 2;
  const required = trackHalfWidth + radius + PLACEMENT_CLEARANCE; // 15

  it("rejects a position on the track", () => {
    expect(isPositionSafe(30, 0, radius, trackPoints, trackHalfWidth)).toBe(
      false,
    );
  });

  it("rejects a position inside the clearance margin", () => {
    expect(
      isPositionSafe(30, required - 1, radius, trackPoints, trackHalfWidth),
    ).toBe(false);
  });

  it("accepts a position just beyond the clearance margin", () => {
    expect(
      isPositionSafe(30, required + 0.1, radius, trackPoints, trackHalfWidth),
    ).toBe(true);
  });

  it("accepts a position far from the track", () => {
    expect(isPositionSafe(30, 400, radius, trackPoints, trackHalfWidth)).toBe(
      true,
    );
  });

  it("scales the required distance with the object radius", () => {
    const z = trackHalfWidth + PLACEMENT_CLEARANCE + 2.5;
    expect(isPositionSafe(30, z, 1, trackPoints, trackHalfWidth)).toBe(true);
    expect(isPositionSafe(30, z, 20, trackPoints, trackHalfWidth)).toBe(false);
  });

  it("treats an empty track as unobstructed", () => {
    expect(isPositionSafe(0, 0, radius, [], trackHalfWidth)).toBe(true);
  });
});

describe("isSafeFromDistantTrack", () => {
  const trackHalfWidth = 10;
  const radius = 2;
  const skipRange = 60;

  it("permits sitting beside the segment it was placed against", () => {
    // Right next to sample 30 — close, but that is the intended position.
    const trackPoints = straightTrack(300);
    expect(
      isSafeFromDistantTrack(
        30,
        12,
        radius,
        trackPoints,
        30,
        skipRange,
        trackHalfWidth,
      ),
    ).toBe(true);
  });

  it("rejects a position that a distant part of the track loops back into", () => {
    // Two parallel straights: the object hugs the first at z=12, but the second
    // straight runs along z=14, well inside the clearance margin.
    const trackPoints = [
      ...straightTrack(200),
      ...Array.from(
        { length: 200 },
        (_, index) => new THREE.Vector3(199 - index, 0, 14),
      ),
    ];

    expect(
      isSafeFromDistantTrack(
        30,
        12,
        radius,
        trackPoints,
        30,
        skipRange,
        trackHalfWidth,
      ),
    ).toBe(false);
  });

  it("measures index distance circularly around the closed loop", () => {
    // Sample 2 is only 4 indices from sample 398 going backwards through 0, so
    // with skipRange 60 the tail of the array must count as local, not distant.
    const trackPoints = Array.from({ length: 400 }, (_, index) => {
      const angle = (index / 400) * Math.PI * 2;
      return new THREE.Vector3(Math.cos(angle) * 200, 0, Math.sin(angle) * 200);
    });

    const nearSampleTwo = trackPoints[2].clone().multiplyScalar(1.02);

    expect(
      isSafeFromDistantTrack(
        nearSampleTwo.x,
        nearSampleTwo.z,
        radius,
        trackPoints,
        2,
        skipRange,
        trackHalfWidth,
      ),
    ).toBe(true);
  });

  it("agrees with isPositionSafe when nothing is skipped", () => {
    const trackPoints = straightTrack(60);
    const z = trackHalfWidth + radius + PLACEMENT_CLEARANCE - 1;

    expect(
      isSafeFromDistantTrack(30, z, radius, trackPoints, 0, 0, trackHalfWidth),
    ).toBe(isPositionSafe(30, z, radius, trackPoints, trackHalfWidth));
  });
});
