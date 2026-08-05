import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Sky, Stars } from "@react-three/drei";
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import * as THREE from "three";
import { Car } from "./Car";
import { Track, buildTrackPath, buildTrackBounds } from "./Track";
import { SkidMarks, SkidMarkHandle } from "./SkidMarks";
import { GameHUD } from "./GameHUD";
import { Minimap } from "./Minimap";
import { StartCountdown } from "./StartCountdown";
import { soundEngine } from "./SoundEngine";
import { Leaderboard, SubmitScore } from "./Leaderboard";
import { TrackSpectators } from "./Spectators";
import {
  GhostCar,
  GhostFrame,
  GhostLapData,
  saveGhostLap,
  loadGhostLap,
} from "./GhostCar";
import {
  TrackContext,
  getTrackConfiguration,
  listTrackConfigurations,
  DEFAULT_TRACK_IDENTIFIER,
} from "./tracks";
import {
  advanceLapTracker,
  createLapTrackerState,
  type LapTrackerState,
} from "./lapTracker";
import type { TrackIdentifier } from "./tracks";

const LAP_OPTIONS = [3, 5, 7, 10];

/**
 * How often the HUD and minimap are refreshed from the physics refs.
 *
 * The car's pose updates every frame, but pushing that into React state made
 * this component — and with it the whole Canvas subtree — re-render at 60fps.
 * A speed readout and a minimap dot do not need frame-accurate updates.
 */
const HUD_REFRESH_INTERVAL_MS = 50;
const CAR_COLORS = [
  { label: "Red", value: "#ff2d2d", preview: "#e63946" },
  { label: "Orange", value: "#ffa500", preview: "#ff8c00" },
  { label: "Blue", value: "#4d8fff", preview: "#2563eb" },
  { label: "Black", value: "#1a1a1a", preview: "#222222" },
];

const formatTime = (seconds: number) => {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 1000);
  return `${mins}:${secs.toString().padStart(2, "0")}.${ms.toString().padStart(3, "0")}`;
};

/** Per-frame car pose, shared by ref so publishing it costs no re-render. */
interface PlayerPose {
  hasPose: boolean;
  position: THREE.Vector3;
  rotation: number;
  speed: number;
  progress: number;
}

const FollowCamera = ({ pose }: { pose: React.RefObject<PlayerPose> }) => {
  const { camera } = useThree();
  const smoothPos = useRef(new THREE.Vector3(0, 15, -20));
  const smoothLook = useRef(new THREE.Vector3(0, 0, 0));
  const idealOffset = useRef(new THREE.Vector3());

  useFrame(() => {
    const current = pose.current;
    if (!current?.hasPose) return;

    idealOffset.current.set(
      -Math.sin(current.rotation) * 12,
      6,
      -Math.cos(current.rotation) * 12,
    );
    idealOffset.current.add(current.position);

    smoothPos.current.lerp(idealOffset.current, 0.06);
    smoothLook.current.lerp(current.position, 0.12);

    camera.position.copy(smoothPos.current);
    camera.lookAt(smoothLook.current);
  });

  return null;
};

/**
 * Lives inside the Canvas so it can sample the pose ref every frame.
 *
 * Engine pitch is driven per frame (it feeds a smoothed Web Audio ramp and costs
 * nothing), while the React overlays are refreshed only every
 * HUD_REFRESH_INTERVAL_MS.
 */
const PlayerPoseBridge = ({
  pose,
  onFrame,
  onThrottledRefresh,
}: {
  pose: React.RefObject<PlayerPose>;
  onFrame: (speed: number) => void;
  onThrottledRefresh: (speed: number, position: THREE.Vector3) => void;
}) => {
  const lastRefresh = useRef(0);

  useFrame(({ clock }) => {
    const current = pose.current;
    if (!current?.hasPose) return;

    onFrame(current.speed);

    const now = clock.elapsedTime * 1000;
    if (now - lastRefresh.current < HUD_REFRESH_INTERVAL_MS) return;
    lastRefresh.current = now;

    onThrottledRefresh(current.speed, current.position);
  });

  return null;
};

export const RacingGame = () => {
  const [controls, setControls] = useState({
    forward: false,
    backward: false,
    left: false,
    right: false,
    boost: false,
  });
  // Throttled mirrors of the pose ref, for the HTML overlays only.
  const [displaySpeed, setDisplaySpeed] = useState(0);
  const [displayPosition, setDisplayPosition] =
    useState<THREE.Vector3 | null>(null);
  const [raceStarted, setRaceStarted] = useState(false);
  const [soundInitialized, setSoundInitialized] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [lap, setLap] = useState(1);
  const [raceFinished, setRaceFinished] = useState(false);
  const [totalLaps, setTotalLaps] = useState<number | null>(null);
  const [selectedLaps, setSelectedLaps] = useState<number>(3);
  const [showStartScreen, setShowStartScreen] = useState(true);
  const [countdownReady, setCountdownReady] = useState(false);
  const [playerColor, setPlayerColor] = useState(CAR_COLORS[0].value);
  const [lapTimes, setLapTimes] = useState<number[]>([]);
  const [lastLapTime, setLastLapTime] = useState<number | null>(null);
  const [showLastLap, setShowLastLap] = useState(false);
  const [boostUsedThisLap, setBoostUsedThisLap] = useState(false);
  const [boostActive, setBoostActive] = useState(false);
  const [selectedTrack, setSelectedTrack] = useState<TrackIdentifier>(
    DEFAULT_TRACK_IDENTIFIER,
  );
  const raceStartTimeRef = useRef(0);
  const skidMarksRef = useRef<SkidMarkHandle>(null);
  const lapTrackerRef = useRef<LapTrackerState>(createLapTrackerState(0));

  // The car's live pose. Written every frame, read by the camera and by the
  // throttled HUD bridge, so it must not be React state.
  const playerPose = useRef<PlayerPose>({
    hasPose: false,
    position: new THREE.Vector3(),
    rotation: 0,
    speed: 0,
    progress: 0,
  });

  // Read by the per-frame lap detector. A ref rather than state so
  // handlePlayerUpdate stays referentially stable and never re-renders the scene.
  const totalLapsRef = useRef<number | null>(null);

  // Track context value — computed from selected track
  const trackContextValue = useMemo(() => {
    const configuration = getTrackConfiguration(selectedTrack);
    const trackPath = buildTrackPath(configuration.definition.controlPoints);
    const trackBounds = buildTrackBounds(
      trackPath,
      configuration.definition.trackWidth,
      configuration.definition.samplePointCount,
    );
    return { configuration, trackPath, trackBounds };
  }, [selectedTrack]);

  // Ghost system
  const [ghostData, setGhostData] = useState<GhostLapData | null>(null);
  const [ghostLapStartTime, setGhostLapStartTime] = useState(0);
  const currentLapRecording = useRef<GhostFrame[]>([]);
  const lastGhostRecordTime = useRef(0);
  const GHOST_RECORD_INTERVAL = 100; // ms

  // Initialize sound on first user interaction
  useEffect(() => {
    const initSound = async () => {
      soundEngine.resume();
      await soundEngine.loadEngineSound("/sounds/engine-loop.mp3");
      setSoundInitialized(true);
      window.removeEventListener("click", initSound);
      window.removeEventListener("keydown", initSound);
    };
    window.addEventListener("click", initSound);
    window.addEventListener("keydown", initSound);
    return () => {
      window.removeEventListener("click", initSound);
      window.removeEventListener("keydown", initSound);
      soundEngine.dispose();
    };
  }, []);

  // Mute/unmute based on soundEnabled
  useEffect(() => {
    if (soundInitialized) {
      soundEngine.setMasterVolume(soundEnabled ? 1 : 0);
    }
  }, [soundEnabled, soundInitialized]);

  // Start the engine loop once; pitch is then driven per frame by
  // PlayerPoseBridge rather than by a state-dependent effect.
  useEffect(() => {
    if (raceStarted && soundInitialized) {
      soundEngine.startEngine();
    }
  }, [raceStarted, soundInitialized]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!raceStarted) return;
      switch (e.key.toLowerCase()) {
        case "w":
        case "arrowup":
          setControls((c) => ({ ...c, forward: true }));
          break;
        case "s":
        case "arrowdown":
          setControls((c) => ({ ...c, backward: true }));
          break;
        case "a":
        case "arrowleft":
          setControls((c) => ({ ...c, left: true }));
          break;
        case "d":
        case "arrowright":
          setControls((c) => ({ ...c, right: true }));
          break;
        case " ":
          e.preventDefault();
          if (!boostUsedThisLap && !boostActive) {
            setBoostUsedThisLap(true);
            setBoostActive(true);
            setControls((c) => ({ ...c, boost: true }));
            setTimeout(() => {
              setBoostActive(false);
              setControls((c) => ({ ...c, boost: false }));
            }, 2000);
          }
          break;
        case "r":
          window.location.reload();
          break;
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      switch (e.key.toLowerCase()) {
        case "w":
        case "arrowup":
          setControls((c) => ({ ...c, forward: false }));
          break;
        case "s":
        case "arrowdown":
          setControls((c) => ({ ...c, backward: false }));
          break;
        case "a":
        case "arrowleft":
          setControls((c) => ({ ...c, left: false }));
          break;
        case "d":
        case "arrowright":
          setControls((c) => ({ ...c, right: false }));
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, [raceStarted, boostUsedThisLap, boostActive]);

  // Load saved ghost for current track
  useEffect(() => {
    const saved = loadGhostLap(selectedTrack);
    if (saved && saved.length > 2) {
      setGhostData(saved);
    }
  }, [selectedTrack]);

  const handlePlayerUpdate = useCallback(
    (
      position: THREE.Vector3,
      rotation: number,
      currentSpeed: number,
      trackProgress: number,
    ) => {
      // Publish by ref: no setState on the hot path.
      const pose = playerPose.current;
      pose.position.copy(position);
      pose.rotation = rotation;
      pose.speed = currentSpeed;
      pose.progress = trackProgress;
      pose.hasPose = true;

      // Ghost recording — sample every GHOST_RECORD_INTERVAL ms
      const now = performance.now();
      if (now - lastGhostRecordTime.current >= GHOST_RECORD_INTERVAL) {
        lastGhostRecordTime.current = now;
        const elapsed = (now - lapTrackerRef.current.lapStartTime) / 1000;
        currentLapRecording.current.push({
          time: elapsed,
          x: position.x,
          y: position.y,
          z: position.z,
          rotation,
        });
      }

      const { state: nextLapState, event } = advanceLapTracker(
        lapTrackerRef.current,
        trackProgress,
        now,
      );
      lapTrackerRef.current = nextLapState;

      if (event.type === "none") return;

      // Both a first crossing and a completed lap restart the recording. Hand
      // off the old array rather than copying it, since it is replaced here.
      const completedRecording = currentLapRecording.current;
      currentLapRecording.current = [];
      lastGhostRecordTime.current = now;
      setGhostLapStartTime(now);

      if (event.type === "lap-started") return;

      // Persist the ghost only for a new best lap with enough sampled frames.
      if (event.isPersonalBest && completedRecording.length > 2) {
        setGhostData(completedRecording);
        saveGhostLap(selectedTrack, completedRecording);
      }

      setLapTimes((prev) => [...prev, event.lapTime]);
      setLastLapTime(event.lapTime);
      setShowLastLap(true);
      setTimeout(() => setShowLastLap(false), 3000);

      setBoostUsedThisLap(false);
      setLap((prev) => {
        const newLap = prev + 1;
        if (newLap > (totalLapsRef.current || 10)) {
          setRaceFinished(true);
          soundEngine.stopEngine();
          soundEngine.setMasterVolume(0);
        }
        return newLap;
      });
    },
    // Stable for the lifetime of a track: every value read on the hot path is a
    // ref, so the memoized scene below is never invalidated mid-race.
    [selectedTrack],
  );

  const handlePoseFrame = useCallback((currentSpeed: number) => {
    soundEngine.updateEngine(currentSpeed);
  }, []);

  const handleHudRefresh = useCallback(
    (currentSpeed: number, position: THREE.Vector3) => {
      setDisplaySpeed(currentSpeed);
      // A fresh Vector3 each refresh so React sees a changed value; at 20Hz
      // this is 20 allocations/second rather than 60.
      setDisplayPosition(position.clone());
    },
    [],
  );

  const handleRaceStart = useCallback(() => {
    const now = performance.now();
    setRaceStarted(true);
    lapTrackerRef.current = createLapTrackerState(now);
    raceStartTimeRef.current = now;
  }, []);

  const handleSkidmarkUpdate = useCallback(
    (
      wheelPositions: THREE.Vector3[],
      forwardDirection: THREE.Vector3,
      skidIntensity: number,
    ) => {
      if (!skidMarksRef.current) return;
      wheelPositions.forEach((wheelPosition, wheelIndex) => {
        skidMarksRef.current!.addSegment(
          wheelPosition,
          forwardDirection,
          skidIntensity,
          "player",
          wheelIndex,
        );
      });
    },
    [],
  );

  const handleRestart = useCallback(() => {
    window.location.reload();
  }, []);

  const handleCountdownBeep = useCallback(
    (final: boolean) => {
      if (soundInitialized) {
        soundEngine.playCountdownBeep(final);
      }
    },
    [soundInitialized],
  );

  const currentLap = Math.min(lap, totalLaps || 10);

  const { environment: trackEnvironment, definition: trackDefinition } =
    trackContextValue.configuration;
  const isNightTrack = trackEnvironment.sky.inclination < 0.1;

  // The scenery is by far the heaviest part of the tree — Track, the spectator
  // instancing and every landmark in TrackObjects. Memoizing it on the track
  // means a HUD refresh re-renders only the overlays, not hundreds of meshes.
  const sceneryElement = useMemo(
    () => (
      <>
        <Sky
          distance={450000}
          sunPosition={trackEnvironment.sky.sunPosition}
          inclination={trackEnvironment.sky.inclination}
          azimuth={trackEnvironment.sky.azimuth}
          rayleigh={trackEnvironment.sky.rayleigh}
          turbidity={trackEnvironment.sky.turbidity}
          mieCoefficient={0.005}
          mieDirectionalG={0.8}
        />

        {isNightTrack && (
          <>
            <Stars
              radius={300}
              depth={60}
              count={3000}
              factor={4}
              saturation={0}
              fade
              speed={1.5}
            />
            {/* Moon */}
            <mesh position={[-150, 180, -250]}>
              <sphereGeometry args={[30, 32, 32]} />
              <meshBasicMaterial color="#ffffee" />
            </mesh>
            <pointLight
              position={[-150, 180, -250]}
              color="#ccddff"
              intensity={8}
              distance={800}
              decay={1}
            />
          </>
        )}

        <ambientLight
          intensity={trackEnvironment.lighting.ambientIntensity}
          color={trackEnvironment.lighting.ambientColor}
        />
        <directionalLight
          position={trackEnvironment.lighting.directionalPosition}
          intensity={trackEnvironment.lighting.directionalIntensity}
          color={trackEnvironment.lighting.directionalColor}
          castShadow
          shadow-mapSize={[1024, 1024]}
          shadow-camera-far={500}
          shadow-camera-left={-250}
          shadow-camera-right={250}
          shadow-camera-top={250}
          shadow-camera-bottom={-250}
          shadow-bias={-0.003}
        />
        <hemisphereLight args={trackEnvironment.lighting.hemisphereColors} />

        <Track width={trackDefinition.trackWidth} />
        <TrackSpectators />
        <SkidMarks ref={skidMarksRef} />
      </>
    ),
    [trackEnvironment, trackDefinition, isNightTrack],
  );

  const activeControls = useMemo(
    () =>
      raceStarted && !raceFinished
        ? controls
        : { forward: false, backward: false, left: false, right: false, boost: false },
    [raceStarted, raceFinished, controls],
  );

  return (
    <TrackContext.Provider value={trackContextValue}>
      <div className="w-full h-screen bg-background relative">
        <Canvas shadows dpr={[1, 1.5]} performance={{ min: 0.5 }}>
          <FollowCamera pose={playerPose} />
          <PlayerPoseBridge
            pose={playerPose}
            onFrame={handlePoseFrame}
            onThrottledRefresh={handleHudRefresh}
          />

          {sceneryElement}

          <Car
            id="player"
            color={playerColor}
            controls={activeControls}
            onUpdate={handlePlayerUpdate}
            onSkidmarkUpdate={handleSkidmarkUpdate}
            trackWidth={trackDefinition.trackWidth}
            raceStarted={raceStarted && !raceFinished}
          />

          {/* Ghost car — best lap replay */}
          {ghostData && ghostData.length > 2 && ghostLapStartTime > 0 && (
            <GhostCar
              ghostData={ghostData}
              lapStartTime={ghostLapStartTime}
              color="#88ccff"
            />
          )}
        </Canvas>

        {/* Lap selection screen */}
        {showStartScreen && (
          <div className="absolute inset-0 bg-background/90 backdrop-blur-md flex items-center justify-center z-50">
            <div className="flex flex-col items-center gap-8 w-full max-w-lg px-6">
              <h1 className="text-5xl font-bold text-primary">
                🏎️ Racing Game
              </h1>

              {/* Car color selection */}
              <div className="flex flex-col items-center gap-3 w-full">
                <p className="text-base text-muted-foreground tracking-wide">
                  Car Color
                </p>
                <div className="flex gap-5 justify-center">
                  {CAR_COLORS.map((c) => (
                    <button
                      key={c.value}
                      onClick={() => setPlayerColor(c.value)}
                      className={`w-14 h-14 rounded-xl border-2 transition-all pointer-events-auto flex items-center justify-center ${
                        playerColor === c.value
                          ? "border-primary scale-110 shadow-lg"
                          : "border-border hover:border-primary/50"
                      }`}
                      style={{ backgroundColor: c.preview }}
                    >
                      {playerColor === c.value && (
                        <span className="text-lg drop-shadow-md">✓</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>

              {/* Lap selection */}
              <div className="flex flex-col items-center gap-3 w-full">
                <p className="text-base text-muted-foreground tracking-wide">
                  Laps
                </p>
                <div className="flex gap-4 justify-center">
                  {LAP_OPTIONS.map((laps) => (
                    <button
                      key={laps}
                      onClick={() => setSelectedLaps(laps)}
                      className={`w-16 h-16 rounded-xl bg-card border-2 text-xl font-bold text-foreground transition-all pointer-events-auto ${
                        selectedLaps === laps
                          ? "border-primary bg-primary/10"
                          : "border-border hover:border-primary/50 hover:bg-primary/5"
                      }`}
                    >
                      {laps}
                    </button>
                  ))}
                </div>
              </div>

              {/* Track selection */}
              <div className="flex flex-col items-center gap-3 w-full">
                <p className="text-base text-muted-foreground tracking-wide">
                  Track
                </p>
                <div className="flex gap-4 justify-center flex-wrap">
                  {listTrackConfigurations().map((track) => {
                    const definition = track.definition;
                    const isSelected = selectedTrack === definition.identifier;
                    const points = definition.controlPoints;
                    const minX = Math.min(...points.map((p) => p[0]));
                    const maxX = Math.max(...points.map((p) => p[0]));
                    const minZ = Math.min(...points.map((p) => p[1]));
                    const maxZ = Math.max(...points.map((p) => p[1]));
                    const svgSize = 80;
                    const padding = 8;
                    const scale =
                      (svgSize - padding * 2) /
                      Math.max(maxX - minX || 1, maxZ - minZ || 1);
                    const svgPoints = points
                      .map(
                        (p) =>
                          `${padding + (p[0] - minX) * scale},${padding + (p[1] - minZ) * scale}`,
                      )
                      .join(" ");

                    return (
                      <button
                        key={definition.identifier}
                        onClick={() => setSelectedTrack(definition.identifier)}
                        className={`flex flex-col items-center gap-2 p-3 rounded-xl border-2 transition-all pointer-events-auto w-36 ${
                          isSelected
                            ? "border-primary scale-105 shadow-lg"
                            : "border-border hover:border-primary/50"
                        }`}
                        style={{
                          backgroundColor: isSelected
                            ? `${definition.previewColor}15`
                            : undefined,
                        }}
                      >
                        <svg
                          width={svgSize}
                          height={svgSize}
                          viewBox={`0 0 ${svgSize} ${svgSize}`}
                        >
                          <polyline
                            points={svgPoints}
                            fill="none"
                            stroke={
                              isSelected ? definition.previewColor : "#888888"
                            }
                            strokeWidth={2.5}
                            strokeLinejoin="round"
                            strokeLinecap="round"
                          />
                          <line
                            x1={
                              padding +
                              (points[points.length - 1][0] - minX) * scale
                            }
                            y1={
                              padding +
                              (points[points.length - 1][1] - minZ) * scale
                            }
                            x2={padding + (points[0][0] - minX) * scale}
                            y2={padding + (points[0][1] - minZ) * scale}
                            stroke={
                              isSelected ? definition.previewColor : "#888888"
                            }
                            strokeWidth={2.5}
                            strokeLinecap="round"
                          />
                        </svg>
                        <span className="text-sm font-bold text-foreground leading-tight text-center">
                          {definition.displayName}
                        </span>
                        <span className="text-xs text-muted-foreground leading-tight text-center line-clamp-2">
                          {definition.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Sound toggle */}
              <button
                onClick={() => setSoundEnabled(!soundEnabled)}
                className="px-5 py-2.5 rounded-xl bg-card border-2 border-border text-foreground hover:border-primary hover:bg-primary/10 transition-all pointer-events-auto flex items-center gap-2"
              >
                {soundEnabled ? "🔊" : "🔇"}
                <span className="text-sm font-medium">
                  Sound {soundEnabled ? "ON" : "OFF"}
                </span>
              </button>

              {/* Race Start button */}
              <button
                onClick={() => {
                  setTotalLaps(selectedLaps);
                  setShowStartScreen(false);
                  setCountdownReady(true);
                }}
                className="w-64 py-4 rounded-xl bg-primary text-primary-foreground text-2xl font-bold hover:opacity-90 transition-all pointer-events-auto"
              >
                🏁 Race Start
              </button>

              <Leaderboard trackId={selectedTrack} />
            </div>
          </div>
        )}

        {countdownReady && (
          <StartCountdown
            onStart={handleRaceStart}
            onBeep={handleCountdownBeep}
          />
        )}

        <GameHUD
          speed={displaySpeed}
          lap={currentLap}
          totalLaps={totalLaps || 10}
          boostAvailable={!boostUsedThisLap}
          boostActive={boostActive}
        />

        <Minimap playerPosition={displayPosition} playerColor={playerColor} />

        {/* Boost screen effect */}
        {boostActive && (
          <div className="absolute inset-0 pointer-events-none z-30">
            {/* Speed lines on sides */}
            <div className="absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-orange-500/20 to-transparent animate-pulse" />
            <div className="absolute inset-y-0 right-0 w-24 bg-gradient-to-l from-orange-500/20 to-transparent animate-pulse" />
            {/* Top/bottom vignette */}
            <div className="absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-orange-500/15 to-transparent" />
            <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-orange-500/15 to-transparent" />
            {/* Center text */}
            <div className="absolute top-12 left-1/2 -translate-x-1/2">
              <span className="text-2xl font-bold text-orange-400 animate-pulse drop-shadow-lg">
                🔥 BOOST! 🔥
              </span>
            </div>
          </div>
        )}

        {/* Lap time flash */}
        {showLastLap && lastLapTime !== null && !raceFinished && (
          <div className="absolute top-1/4 left-1/2 -translate-x-1/2 z-40 animate-pulse">
            <div className="bg-card/90 backdrop-blur-sm rounded-xl px-6 py-3 border border-border">
              <p className="text-sm text-muted-foreground">
                Lap {lap - 1} Complete
              </p>
              <p className="text-3xl font-bold text-primary font-mono">
                {formatTime(lastLapTime)}
              </p>
            </div>
          </div>
        )}

        {/* Race Finished overlay */}
        {raceFinished && (
          <div className="absolute inset-0 bg-background/90 backdrop-blur-md flex items-center justify-center z-50">
            <div className="text-center max-w-md w-full">
              <h2 className="text-5xl font-bold text-primary mb-2">
                🏁 Race Complete!
              </h2>
              <p className="text-lg text-muted-foreground mb-6">
                {totalLaps} Laps Finished
              </p>

              {/* Lap times table */}
              <div className="bg-card/80 rounded-xl border border-border p-4 mb-6 text-left">
                <div className="flex flex-col gap-1 mb-3">
                  {lapTimes.map((time, i) => (
                    <div
                      key={i}
                      className="flex justify-between px-3 py-1.5 rounded-md odd:bg-muted/30"
                    >
                      <span className="text-sm text-muted-foreground">
                        Lap {i + 1}
                      </span>
                      <span
                        className={`text-sm font-mono font-bold ${time === Math.min(...lapTimes) ? "text-primary" : "text-foreground"}`}
                      >
                        {formatTime(time)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="border-t border-border pt-3 flex justify-between px-3">
                  <span className="text-sm font-bold text-muted-foreground">
                    Total Time
                  </span>
                  <span className="text-sm font-mono font-bold text-primary">
                    {formatTime(lapTimes.reduce((a, b) => a + b, 0))}
                  </span>
                </div>
                <div className="flex justify-between px-3 mt-1">
                  <span className="text-sm font-bold text-muted-foreground">
                    Best Lap
                  </span>
                  <span className="text-sm font-mono font-bold text-primary">
                    {formatTime(Math.min(...lapTimes))}
                  </span>
                </div>
              </div>

              <div className="mb-4">
                <SubmitScore
                  bestLapTime={Math.min(...lapTimes)}
                  totalLaps={totalLaps || 3}
                  trackId={selectedTrack}
                  onSubmitted={() => {}}
                />
              </div>

              <button
                onClick={handleRestart}
                className="px-8 py-4 bg-primary text-primary-foreground rounded-lg text-xl font-bold hover:opacity-90 transition-opacity pointer-events-auto"
              >
                Restart
              </button>
            </div>
          </div>
        )}
      </div>
    </TrackContext.Provider>
  );
};
