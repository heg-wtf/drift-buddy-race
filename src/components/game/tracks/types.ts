export type TrackIdentifier = string;

export interface BarrierStyle {
  color: string;
  height: number;
}

/**
 * Drives the procedural palette and roof shapes of roadside buildings.
 * Defaults to "european" when omitted.
 */
export type ArchitecturalStyle = "european" | "japanese";

export interface TrackDefinition {
  /**
   * Stable data key. Persisted as `leaderboard.track_id` and inside the
   * `drift-buddy-ghost-<identifier>` localStorage key, so renaming one orphans
   * existing records. `displayName` is the label to change instead — that is why
   * the two intentionally differ on some tracks.
   */
  identifier: TrackIdentifier;
  displayName: string;
  description: string;
  previewColor: string;
  controlPoints: [number, number][];
  trackWidth: number;
  samplePointCount: number;
  barrierStyle?: BarrierStyle;
  architecturalStyle?: ArchitecturalStyle;
}

export interface MountainData {
  position: [number, number, number];
  height: number;
  radius: number;
  color: string;
  /**
   * Selects a bespoke silhouette instead of the generic peak. "fuji" renders a
   * symmetric volcano with a snow cap, crater and lava streams.
   */
  variant?: "generic" | "fuji";
}

export interface OceanLayerData {
  position: [number, number, number];
  dimensions: [number, number];
  color: string;
  opacity?: number;
  metalness?: number;
  roughness?: number;
}

export interface TrackEnvironment {
  grassIsland: {
    position: [number, number, number];
    dimensions: [number, number];
    color: string;
  };
  oceanLayers: OceanLayerData[];
  mountains: MountainData[];
  sky: {
    sunPosition: [number, number, number];
    inclination: number;
    azimuth: number;
    rayleigh: number;
    turbidity: number;
  };
  lighting: {
    ambientIntensity: number;
    ambientColor: string;
    directionalPosition: [number, number, number];
    directionalIntensity: number;
    directionalColor: string;
    hemisphereColors: [string, string, number];
  };
}

export interface LandmarkData {
  type:
    | "hotel"
    | "cathedral"
    | "castle"
    | "equestrian-statue"
    | "yacht-cluster"
    | "pagoda"
    | "tokyo-tower";
  position: [number, number, number];
  rotation?: number;
  scale?: number;
  properties?: Record<string, unknown>;
}

export interface GrandstandConfiguration {
  position: [number, number, number];
  rotationY: number;
  rows: number;
  seatsPerRow: number;
}

export interface StandingClusterSeed {
  trackIndex: number;
  side: 1 | -1;
  count: number;
}

export interface TrackObjectPositions {
  cameramenPositions: [number, number, number, number][];
  startGrandstand: {
    startX: number;
    startZ: number;
    rows: number;
    seatsPerRow: number;
    facingRotation: number;
    grandstandRotation?: number;
  };
  adBoardPosition: [number, number, number];
  grandstandConfigurations: GrandstandConfiguration[];
  standingClusterSeeds: StandingClusterSeed[];
  landmarks: LandmarkData[];
  billboardStep: number;
  awsBillboardTrackFractions: number[];
}

export interface TrackConfiguration {
  definition: TrackDefinition;
  environment: TrackEnvironment;
  objectPositions: TrackObjectPositions;
}
