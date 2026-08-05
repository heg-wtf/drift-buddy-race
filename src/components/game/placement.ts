// Shared helpers for procedurally placing scenery beside the track.
//
// These were duplicated verbatim in TrackObjects.tsx and Spectators.tsx.

import * as THREE from "three";

/**
 * Extra clearance, in world units, on top of the road half-width and the
 * object's own radius. Keeps scenery from grazing the track edge.
 */
export const PLACEMENT_CLEARANCE = 3;

/**
 * Stride used when scanning track samples. Checking every third point trades a
 * little precision for a 3x cheaper scan; placement runs once at mount but is
 * O(candidates x samples).
 */
export const TRACK_SCAN_STRIDE = 3;

/**
 * Deterministic pseudo-random in [0, 1) from a numeric seed.
 *
 * The classic sin-hash: cheap, and stable across reloads so procedural scenery
 * looks the same every time. Callers decorrelate independent draws by offsetting
 * the seed (`index * 31`, `index * 47`, ...).
 */
export const seededRandom = (seed: number): number => {
  const x = Math.sin(seed * 127.1 + seed * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const isClearOfPoint = (
  x: number,
  z: number,
  point: THREE.Vector3,
  minimumDistanceSquared: number,
): boolean => {
  const dx = x - point.x;
  const dz = z - point.z;
  return dx * dx + dz * dz >= minimumDistanceSquared;
};

/** True when the position clears every part of the track. */
export const isPositionSafe = (
  x: number,
  z: number,
  radius: number,
  trackPoints: THREE.Vector3[],
  trackHalfWidth: number,
): boolean => {
  const minimumDistanceSquared =
    (trackHalfWidth + radius + PLACEMENT_CLEARANCE) ** 2;

  for (let i = 0; i < trackPoints.length; i += TRACK_SCAN_STRIDE) {
    if (!isClearOfPoint(x, z, trackPoints[i], minimumDistanceSquared)) {
      return false;
    }
  }
  return true;
};

/**
 * True when the position clears every *distant* part of the track.
 *
 * For an object placed deliberately beside track sample `sourceIndex`, the local
 * segment is expected to be close, so samples within `skipRange` indices are
 * ignored. What this guards against is a winding circuit looping back near the
 * object somewhere else. Index distance is measured circularly, since the track
 * is a closed loop.
 */
export const isSafeFromDistantTrack = (
  x: number,
  z: number,
  radius: number,
  trackPoints: THREE.Vector3[],
  sourceIndex: number,
  skipRange: number,
  trackHalfWidth: number,
): boolean => {
  const minimumDistanceSquared =
    (trackHalfWidth + radius + PLACEMENT_CLEARANCE) ** 2;

  for (let i = 0; i < trackPoints.length; i += TRACK_SCAN_STRIDE) {
    const rawDistance = Math.abs(i - sourceIndex);
    const indexDistance = Math.min(
      rawDistance,
      trackPoints.length - rawDistance,
    );
    if (indexDistance < skipRange) continue;

    if (!isClearOfPoint(x, z, trackPoints[i], minimumDistanceSquared)) {
      return false;
    }
  }
  return true;
};
