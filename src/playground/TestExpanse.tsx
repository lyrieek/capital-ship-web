import { useEffect, useRef, useState } from "react";
import { Camera, type FreeCamera, type Scene } from "@babylonjs/core";
import { useTranslation } from "react-i18next";
import {
  adjustCameraTilt,
  applyZoomToCamera,
  createBabylonScene,
  enterOverviewForOrbitDrag,
  getCameraHeading,
  getCameraViewMode,
  getViewHeight,
  resetCameraTilt,
  setCameraBaseSize,
  setCameraViewMode,
  setZoom,
  subscribeCameraViewMode,
  updateCameraViewMode,
  zoomBy,
  type CameraViewMode,
} from "../babylon";
import {
  createOceanSurface,
  createSkyDome,
  DEFAULT_LIGHT_AZIMUTH,
  DEFAULT_LIGHT_ELEVATION,
  OCEAN_PRESETS,
  type OceanKind,
  type OceanSurface,
  type SkyDome,
} from "../expanse";
import { WORLD_H, WORLD_W } from "../game/world";
import { createExpanseGui, type ExpanseGuiCallbacks, type ExpanseGuiHandle, type ExpanseGuiState } from "./expanse-gui";
import { usePlaygroundViewport } from "./viewport";
import "./playground.css";

const MIDDLE_ORBIT_YAW_SENSITIVITY = 0.0034;
const MIDDLE_ORBIT_PITCH_SENSITIVITY = 0.0028;
const MIDDLE_DRAG_DEADZONE_PX = 4;
const MIDDLE_DBLCLICK_MS = 320;
const WHEEL_ZOOM_SENSITIVITY = 0.0012;

// 海面外观参数：海域、波高、高光、光照
interface OceanLook {
  kind: OceanKind;
  amplitude: number;
  waveJitter: number;
  specStrength: number;
  specPower: number;
  azimuth: number;
  elevation: number;
}

// 由海域预设生成外观参数，保证调试页与主场景表现一致
function lookFromPreset(kind: OceanKind, azimuth: number, elevation: number): OceanLook {
  const preset = OCEAN_PRESETS[kind];
  return {
    kind,
    amplitude: preset.amplitude,
    waveJitter: preset.waveJitter,
    specStrength: preset.specStrength,
    specPower: preset.specPower,
    azimuth,
    elevation,
  };
}

// 支持用 ?kind=deep 直接打开某个海域
function initialKind(): OceanKind {
  return new URLSearchParams(globalThis.location.search).get("kind") === "deep" ? "deep" : "shallow";
}

const DEFAULT_LOOK = lookFromPreset(initialKind(), DEFAULT_LIGHT_AZIMUTH, DEFAULT_LIGHT_ELEVATION);

function mergeLook(current: OceanLook, patch: Partial<OceanLook>): OceanLook {
  return {
    kind: patch.kind ?? current.kind,
    amplitude: patch.amplitude ?? current.amplitude,
    waveJitter: patch.waveJitter ?? current.waveJitter,
    specStrength: patch.specStrength ?? current.specStrength,
    specPower: patch.specPower ?? current.specPower,
    azimuth: patch.azimuth ?? current.azimuth,
    elevation: patch.elevation ?? current.elevation,
  };
}

function applyLook(surface: OceanSurface | null, skyDome: SkyDome | null, look: OceanLook): void {
  if (surface) {
    surface.setKind(look.kind);
    surface.material.setFloat("uAmplitude", look.amplitude);
    surface.material.setFloat("uWaveJitter", look.waveJitter);
    surface.material.setFloat("uSpecStrength", look.specStrength);
    surface.material.setFloat("uSpecPower", look.specPower);
    surface.setLight(look.azimuth, look.elevation);
  }
  if (skyDome) {
    skyDome.setSeaKind(look.kind);
    skyDome.setSun(look.azimuth, look.elevation);
  }
}

function createSurfaceForSegments(scene: Scene, segments: number, look: OceanLook): OceanSurface {
  const surface = createOceanSurface({
    scene,
    kind: look.kind,
    worldWidth: WORLD_W,
    worldHeight: WORLD_H,
    viewHeight: getViewHeight(),
    segmentsX: segments,
    segmentsY: Math.max(24, Math.round((segments * WORLD_H) / WORLD_W)),
    outerMargin: 2400,
    renderingGroupId: 0,
  });
  applyLook(surface, null, look);
  return surface;
}

function preventMiddleDown(event: MouseEvent): void {
  if (event.button === 1) event.preventDefault();
}

// 绑定游戏同款中键拖拽倾斜旋转、双击中键复位与滚轮缩放
function attachCameraControls(canvas: HTMLCanvasElement, scene: Scene, gui: ExpanseGuiHandle, getSurface: () => OceanSurface | null): () => void {
  let pointerDown = false;
  let dragActive = false;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let lastMiddleClickAt = 0;

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 1 || gui.isPointerOver()) return;
    if (event.cancelable) event.preventDefault();
    pointerDown = true;
    dragActive = false;
    startX = event.clientX;
    startY = event.clientY;
    lastX = event.clientX;
    lastY = event.clientY;
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!pointerDown) return;
    if (!dragActive) {
      if (Math.hypot(event.clientX - startX, event.clientY - startY) < MIDDLE_DRAG_DEADZONE_PX) return;
      dragActive = true;
      enterOverviewForOrbitDrag();
      lastX = event.clientX;
      lastY = event.clientY;
      return;
    }
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    adjustCameraTilt(dx * MIDDLE_ORBIT_YAW_SENSITIVITY, -dy * MIDDLE_ORBIT_PITCH_SENSITIVITY);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!pointerDown || event.button !== 1) return;
    if (!dragActive) {
      const now = performance.now();
      if (now - lastMiddleClickAt <= MIDDLE_DBLCLICK_MS) {
        resetCameraTilt();
        lastMiddleClickAt = 0;
      } else {
        lastMiddleClickAt = now;
      }
    }
    pointerDown = false;
    dragActive = false;
  };

  const onWheel = (event: WheelEvent) => {
    if (gui.isPointerOver()) return;
    if (event.cancelable) event.preventDefault();
    zoomBy(Math.exp(-event.deltaY * WHEEL_ZOOM_SENSITIVITY));
    const camera = scene.activeCamera as FreeCamera | null;
    if (camera) applyZoomToCamera(camera);
    getSurface()?.setViewHeight(getViewHeight());
  };

  const onCancel = () => {
    pointerDown = false;
    dragActive = false;
  };

  canvas.addEventListener("mousedown", preventMiddleDown);
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  globalThis.addEventListener("pointermove", onPointerMove);
  globalThis.addEventListener("pointerup", onPointerUp);
  globalThis.addEventListener("pointercancel", onCancel);
  globalThis.addEventListener("blur", onCancel);

  return () => {
    canvas.removeEventListener("mousedown", preventMiddleDown);
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("wheel", onWheel);
    globalThis.removeEventListener("pointermove", onPointerMove);
    globalThis.removeEventListener("pointerup", onPointerUp);
    globalThis.removeEventListener("pointercancel", onCancel);
    globalThis.removeEventListener("blur", onCancel);
  };
}

function mountExpanseScene(options: {
  canvas: HTMLCanvasElement;
  viewport: { width: number; height: number };
  initialGuiState: Omit<ExpanseGuiState, "cameraMode">;
  t: (key: string) => string;
  callbacks: Omit<ExpanseGuiCallbacks, "t">;
  pausedRef: { current: boolean };
  scaleRef: { current: number };
  timeRef: { current: number };
  onCameraModeChange: (mode: CameraViewMode) => void;
}): {
  scene: Scene;
  skyDome: SkyDome;
  gui: ExpanseGuiHandle;
  getSurface: () => OceanSurface | null;
  setSurface: (surface: OceanSurface | null) => void;
  dispose: () => void;
} {
  const { canvas, viewport, initialGuiState, t, callbacks, pausedRef, scaleRef, timeRef, onCameraModeChange } = options;

  // 初始化相机为正交俯视，清除对局残留状态
  setCameraViewMode("ortho");
  resetCameraTilt();
  setZoom(1);
  setCameraBaseSize(viewport.width, viewport.height);
  onCameraModeChange(getCameraViewMode());

  const babylon = createBabylonScene({
    canvas,
    clearColor: [0.02, 0.06, 0.1, 1],
    width: viewport.width,
    height: viewport.height,
  });
  const scene = babylon.scene;

  const skyDome = createSkyDome({
    scene,
    kind: initialGuiState.kind,
    azimuthDeg: initialGuiState.azimuth,
    elevationDeg: initialGuiState.elevation,
    renderingGroupId: 0,
  });

  let currentSurface: OceanSurface | null = createSurfaceForSegments(scene, initialGuiState.segments, {
    kind: initialGuiState.kind,
    amplitude: initialGuiState.amplitude,
    waveJitter: initialGuiState.waveJitter,
    specStrength: initialGuiState.specStrength,
    specPower: initialGuiState.specPower,
    azimuth: initialGuiState.azimuth,
    elevation: initialGuiState.elevation,
  });

  const gui = createExpanseGui(scene, { ...initialGuiState, cameraMode: getCameraViewMode() }, { t, ...callbacks });

  const unsubCameraMode = subscribeCameraViewMode(onCameraModeChange);
  const unbindControls = attachCameraControls(canvas, scene, gui, () => currentSurface);

  let last = performance.now();
  babylon.engine.runRenderLoop(() => {
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    if (!pausedRef.current) timeRef.current += dt * scaleRef.current;

    const activeCamera = scene.activeCamera as FreeCamera | null;
    updateCameraViewMode(activeCamera, WORLD_W / 2, WORLD_H / 2, dt);

    if (currentSurface) {
      currentSurface.setViewHeight(getViewHeight());
      currentSurface.refresh(timeRef.current, 0, 0, getCameraHeading());
    }

    const showSky = activeCamera?.mode === Camera.PERSPECTIVE_CAMERA;
    skyDome.setEnabled(showSky);
    if (showSky && activeCamera) {
      skyDome.refresh(timeRef.current, activeCamera.position);
    }

    scene.render();
  });

  return {
    scene,
    skyDome,
    gui,
    getSurface: () => currentSurface,
    setSurface: (next) => {
      currentSurface = next;
    },
    dispose() {
      unbindControls();
      unsubCameraMode();
      gui.dispose();
      currentSurface?.dispose();
      currentSurface = null;
      skyDome.dispose();
      babylon.dispose();
    },
  };
}

// 海洋调试页：使用 Babylon GUI 控制面板，支持与主游戏一致的中键拖拽手动倾斜/环绕视角
export default function TestExpanse() {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewRef = useRef<HTMLElement>(null);
  const viewport = usePlaygroundViewport(previewRef);

  const mountedRef = useRef<ReturnType<typeof mountExpanseScene> | null>(null);
  const lookRef = useRef<OceanLook>(mergeLook(DEFAULT_LOOK, {}));
  const pausedRef = useRef(false);
  const scaleRef = useRef(1);
  const timeRef = useRef(0);
  const tRef = useRef(t);
  tRef.current = t;

  const [look, setLook] = useState<OceanLook>(mergeLook(DEFAULT_LOOK, {}));
  const [paused, setPaused] = useState(false);
  const [timeScale, setTimeScale] = useState(1);
  const [segments, setSegments] = useState(200);
  const [showStats, setShowStats] = useState(true);
  const [cameraMode, setCameraMode] = useState<CameraViewMode>("ortho");

  const segmentsRef = useRef(segments);
  segmentsRef.current = segments;
  const showStatsRef = useRef(showStats);
  showStatsRef.current = showStats;

  const replaceLook = (next: OceanLook) => {
    lookRef.current = next;
    setLook(next);
    applyLook(mountedRef.current?.getSurface() ?? null, mountedRef.current?.skyDome ?? null, next);
  };

  const changeLook = (patch: Partial<OceanLook>) => {
    replaceLook(mergeLook(lookRef.current, patch));
  };

  const callbacks: Omit<ExpanseGuiCallbacks, "t"> = {
    onKindChange: (kind) => replaceLook(lookFromPreset(kind, lookRef.current.azimuth, lookRef.current.elevation)),
    onAmplitudeChange: (amplitude) => changeLook({ amplitude }),
    onWaveJitterChange: (waveJitter) => changeLook({ waveJitter }),
    onSpecStrengthChange: (specStrength) => changeLook({ specStrength }),
    onSpecPowerChange: (specPower) => changeLook({ specPower }),
    onAzimuthChange: (azimuth) => changeLook({ azimuth }),
    onElevationChange: (elevation) => changeLook({ elevation }),
    onTogglePaused: () => {
      pausedRef.current = !pausedRef.current;
      setPaused(pausedRef.current);
    },
    onTimeScaleChange: (value) => {
      scaleRef.current = value;
      setTimeScale(value);
    },
    onSegmentsChange: (nextSegments) => setSegments(nextSegments),
    onCameraModeChange: (mode) => setCameraViewMode(mode),
    onResetTilt: () => resetCameraTilt(),
    onToggleStats: () => setShowStats((prev) => !prev),
    onReset: () => {
      replaceLook(lookFromPreset("shallow", DEFAULT_LIGHT_AZIMUTH, DEFAULT_LIGHT_ELEVATION));
      pausedRef.current = false;
      setPaused(false);
      scaleRef.current = 1;
      setTimeScale(1);
      setSegments(200);
      setCameraViewMode("ortho");
      resetCameraTilt();
      setZoom(1);
    },
  };
  const callbacksRef = useRef<Omit<ExpanseGuiCallbacks, "t">>(callbacks);
  callbacksRef.current = callbacks;

  useEffect(() => {
    if (!viewport) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const mounted = mountExpanseScene({
      canvas,
      viewport,
      initialGuiState: {
        ...lookRef.current,
        paused: pausedRef.current,
        timeScale: scaleRef.current,
        segments: segmentsRef.current,
        showStats: showStatsRef.current,
      },
      t: (key) => tRef.current(key),
      callbacks: {
        onKindChange: (k) => callbacksRef.current.onKindChange(k),
        onAmplitudeChange: (v) => callbacksRef.current.onAmplitudeChange(v),
        onWaveJitterChange: (v) => callbacksRef.current.onWaveJitterChange(v),
        onSpecStrengthChange: (v) => callbacksRef.current.onSpecStrengthChange(v),
        onSpecPowerChange: (v) => callbacksRef.current.onSpecPowerChange(v),
        onAzimuthChange: (v) => callbacksRef.current.onAzimuthChange(v),
        onElevationChange: (v) => callbacksRef.current.onElevationChange(v),
        onTogglePaused: () => callbacksRef.current.onTogglePaused(),
        onTimeScaleChange: (v) => callbacksRef.current.onTimeScaleChange(v),
        onSegmentsChange: (s) => callbacksRef.current.onSegmentsChange(s),
        onCameraModeChange: (m) => callbacksRef.current.onCameraModeChange(m),
        onResetTilt: () => callbacksRef.current.onResetTilt(),
        onToggleStats: () => callbacksRef.current.onToggleStats(),
        onReset: () => callbacksRef.current.onReset(),
      },
      pausedRef,
      scaleRef,
      timeRef,
      onCameraModeChange: setCameraMode,
    });
    mountedRef.current = mounted;

    return () => {
      mounted.dispose();
      mountedRef.current = null;
    };
  }, [viewport]);

  // 细分数变化时仅重建海面网格，不销毁整个场景与 GUI
  useEffect(() => {
    const mounted = mountedRef.current;
    if (!mounted) return;
    if (mounted.getSurface()?.segmentsX === segments) return;
    mounted.getSurface()?.dispose();
    mounted.setSurface(createSurfaceForSegments(mounted.scene, segments, lookRef.current));
  }, [segments]);

  useEffect(() => {
    mountedRef.current?.gui.sync({
      ...look,
      paused,
      timeScale,
      segments,
      showStats,
      cameraMode,
    });
  }, [look, paused, timeScale, segments, showStats, cameraMode]);

  return (
    <div className="playground">
      <div className="playground-body">
        <section className="playground-preview" ref={previewRef}>
          <canvas ref={canvasRef} className="playground-canvas" />
        </section>
      </div>
    </div>
  );
}
