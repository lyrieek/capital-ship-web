// 海军造船局：纯 Babylon 3D 干船坞视口核心模块（零 React 依赖，未来可直接嵌入主游戏大厅或无缝切镜）。
// 功能：
// - 360° 阻尼环绕透视相机 + 四组快捷预设视角（斜角 / 侧视 / 俯视 / 舰首）；
// - 复用主游戏同一套 3D 舰体与炮塔构建管线（model-3d.ts + turret-3d.ts）实时重建战舰；
// - 3D 射界扇区 Gizmo（绿色有效射界 + 橙红遮挡裁剪区）与红色脉动穿模干涉警示环；
// - 支持点击 3D 炮塔直接选中槽位，以及全舰主炮射界扫掠演练。
import {
  Camera,
  FreeCamera,
  MeshBuilder,
  Vector3,
  type Engine,
  type LinesMesh,
  type Mesh,
  type Scene,
  type StandardMaterial,
  type TransformNode,
} from "@babylonjs/core";
import { createBabylonScene } from "../babylon";
import { createOceanSurface, type OceanSurface } from "../expanse";
import { getTeamColors } from "../ship/create-ship";
import { analyzeShipTurretArcs, checkShipDeckInterference, resolveTurretElevation, type TurretArcAnalysis } from "../ship/deck-layout";
import { buildShipShadowMesh } from "../ship/hull-details";
import { DEFAULT_TURRET_BARREL, DEFAULT_TURRET_RADIUS, degToRad } from "../ship/hull-spec";
import { createLitShipMaterial, createShipHullMesh, getTurretPivotOffset } from "../ship/model-3d";
import { resolveMountVariant, turretRestAngle, type ShipClassSpec } from "../ship/ship-class";
import { createTurret3D, type Turret3DObject } from "../weapons/turret-3d";
import {
  buildAllTurretsArcOverlay,
  buildInterferenceMarkers,
  buildSelectedTurretGizmo,
  createRulerGrid,
  disposeNodeWithMaterials,
} from "./shipyard-gizmos";

export type ShipyardCameraPreset = "hero" | "side" | "top" | "bow";
export type ShipyardTeam = "red" | "blue";
export type ShipyardRebuildMode = "none" | "gizmo" | "turrets" | "full";

export interface ShipyardSceneCallbacks {
  onTurretPick?: (index: number) => void;
  onTurretDragOffset?: (index: number, offsetRatio: number) => void;
}

export interface ShipyardSceneHandle {
  readonly scene: Scene;
  readonly engine: Engine;
  setSpec(spec: ShipClassSpec, selectedTurretIndex: number, mode?: ShipyardRebuildMode): void;
  setSelectedTurret(index: number): void;
  setCameraPreset(preset: ShipyardCameraPreset, fitDistance?: boolean): void;
  setTeam(team: ShipyardTeam): void;
  setOceanVisible(visible: boolean): void;
  setSweepDemo(enabled: boolean): void;
  setShowAllArcs(enabled: boolean): void;
  setPointerHitTester(tester: (clientX: number, clientY: number, canvasRect: DOMRect) => boolean): void;
  dispose(): void;
}

const RG_OCEAN = 0;
const RG_SHIP = 1;

const MIN_PITCH = degToRad(4);
const MAX_PITCH = degToRad(86);
const MIN_DISTANCE = 95;
const MAX_DISTANCE = 680;
const CAMERA_DAMPING = 14;
const DRAG_DEADZONE_PX = 4;

const PRESET_ANGLES: Record<ShipyardCameraPreset, { yaw: number; pitch: number; distFactor: number }> = {
  hero: { yaw: degToRad(-56), pitch: degToRad(26), distFactor: 1.38 },
  side: { yaw: degToRad(-90), pitch: degToRad(8), distFactor: 1.28 },
  top: { yaw: degToRad(-90), pitch: degToRad(85), distFactor: 1.52 },
  bow: { yaw: degToRad(-24), pitch: degToRad(17), distFactor: 1.22 },
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function autoDistanceForShip(len: number, factor = 1.38): number {
  return clamp(Math.max(185, len * factor), MIN_DISTANCE, MAX_DISTANCE);
}

/** 按当前画布宽高比与左侧 350px 面板占比计算精确水平偏心，使舰体居中于右侧可视区 */
function computePanelOffset(engine: Engine, canvas: HTMLCanvasElement, camera: FreeCamera, distance: number): number {
  const viewW = Math.max(1, engine.getRenderWidth());
  const viewH = Math.max(1, engine.getRenderHeight());
  const dpr = Math.max(1, globalThis.devicePixelRatio || 1);
  const cssW = Math.max(1, canvas.clientWidth || viewW / dpr);
  const halfPanelFrac = Math.min(0.32, (350 / cssW) * 0.5);
  return -halfPanelFrac * 2 * distance * Math.tan(camera.fov * 0.5) * (viewW / viewH);
}

function preventMiddleMouseDefault(event: MouseEvent): void {
  if (event.button === 1) event.preventDefault();
}

interface OrbitController {
  targetYaw: number;
  targetPitch: number;
  targetDistance: number;
  isPointerBlocked(clientX: number, clientY: number, canvasRect: DOMRect): boolean;
  getCurrentLen(): number | null;
  getTurretPlaneZ(index: number): number;
  onDoubleClickReset(): void;
  onPickTurret(index: number): void;
  onClearTurretSelection(): void;
  onDragTurretOffset(index: number, offsetRatio: number): void;
}

function pickTurretIndexAt(scene: Scene, px: number, py: number): number | null {
  const hit = scene.pick(
    px,
    py,
    (m) => m.isPickable && typeof (m.metadata as { shipyardTurretIndex?: number } | null)?.shipyardTurretIndex === "number",
  );
  const idx = (hit?.pickedMesh?.metadata as { shipyardTurretIndex?: number } | null)?.shipyardTurretIndex;
  return typeof idx === "number" ? idx : null;
}

function projectScreenXToDeckX(scene: Scene, px: number, py: number, planeZ: number): number | null {
  const ray = scene.createPickingRay(px, py, null, scene.activeCamera);
  if (Math.abs(ray.direction.z) < 1e-5) return null;
  const t = (planeZ - ray.origin.z) / ray.direction.z;
  if (t <= 0) return null;
  return ray.origin.x + ray.direction.x * t;
}

function bindShipyardPointerInput(canvas: HTMLCanvasElement, scene: Scene, ctrl: OrbitController): () => void {
  let pointerDown = false;
  let dragging = false;
  let dragTurretIdx = -1;
  let downX = 0;
  let downY = 0;
  let lastX = 0;
  let lastY = 0;
  let lastClickAt = 0;

  const onPointerDown = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (ctrl.isPointerBlocked(event.clientX, event.clientY, rect) || (event.button !== 0 && event.button !== 1)) return;
    if (event.button === 1 && event.cancelable) event.preventDefault();
    pointerDown = true;
    dragging = false;
    dragTurretIdx = -1;
    downX = event.clientX;
    downY = event.clientY;
    lastX = event.clientX;
    lastY = event.clientY;

    // 按住 Shift 左键按在炮塔上时，进入沿甲板纵轴拖拽模式
    if (event.button === 0 && event.shiftKey) {
      const idx = pickTurretIndexAt(scene, event.clientX - rect.left, event.clientY - rect.top);
      if (idx !== null) {
        dragTurretIdx = idx;
        ctrl.onPickTurret(idx);
      }
    }
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!pointerDown) return;
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    if (!dragging && Math.hypot(event.clientX - downX, event.clientY - downY) >= DRAG_DEADZONE_PX) {
      dragging = true;
    }
    if (!dragging) return;

    if (dragTurretIdx >= 0) {
      const len = ctrl.getCurrentLen();
      if (!len) return;
      const rect = canvas.getBoundingClientRect();
      const worldX = projectScreenXToDeckX(scene, event.clientX - rect.left, event.clientY - rect.top, ctrl.getTurretPlaneZ(dragTurretIdx));
      if (worldX !== null) {
        const ratio = clamp(Math.round((worldX / len) * 200) / 200, -0.46, 0.44);
        ctrl.onDragTurretOffset(dragTurretIdx, ratio);
      }
      return;
    }

    ctrl.targetYaw -= dx * 0.0055;
    ctrl.targetPitch = clamp(ctrl.targetPitch + dy * 0.0045, MIN_PITCH, MAX_PITCH);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!pointerDown) return;
    const wasDragging = dragging;
    const wasTurretDrag = dragTurretIdx >= 0;
    pointerDown = false;
    dragging = false;
    dragTurretIdx = -1;
    const rect = canvas.getBoundingClientRect();
    if (wasDragging || wasTurretDrag || event.button !== 0 || ctrl.isPointerBlocked(event.clientX, event.clientY, rect)) return;

    const now = performance.now();
    if (now - lastClickAt <= 300) {
      lastClickAt = 0;
      ctrl.onDoubleClickReset();
      return;
    }
    lastClickAt = now;

    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const pickedIndex = pickTurretIndexAt(scene, px, py);
    if (pickedIndex !== null) {
      ctrl.onPickTurret(pickedIndex);
      return;
    }

    const hullPick = scene.pick(px, py, (m) => m.isPickable && Boolean((m.metadata as { shipyardHull?: boolean } | null)?.shipyardHull));
    if (!hullPick?.hit) {
      ctrl.onClearTurretSelection();
    }
  };

  const onWheel = (event: WheelEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (ctrl.isPointerBlocked(event.clientX, event.clientY, rect)) return;
    if (event.cancelable) event.preventDefault();
    ctrl.targetDistance = clamp(ctrl.targetDistance * Math.exp(event.deltaY * 0.0011), MIN_DISTANCE, MAX_DISTANCE);
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("mousedown", preventMiddleMouseDefault);
  globalThis.addEventListener("pointermove", onPointerMove);
  globalThis.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });

  return () => {
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("mousedown", preventMiddleMouseDefault);
    globalThis.removeEventListener("pointermove", onPointerMove);
    globalThis.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("wheel", onWheel);
  };
}

interface DrydockShipAssembly {
  hullMesh: Mesh;
  shadowMesh: Mesh;
  turrets: Turret3DObject[];
  turretPickNodes: Mesh[];
  turretArcAnalyses: TurretArcAnalysis[];
  rulerRoot: TransformNode;
  interferenceRings: LinesMesh[];
  rebuildTurrets(spec: ShipClassSpec, team: ShipyardTeam): void;
  dispose(): void;
}

function buildAssemblyTurrets(
  scene: Scene,
  hullMesh: Mesh,
  spec: ShipClassSpec,
  team: ShipyardTeam,
  turretMat: StandardMaterial,
): { turrets: Turret3DObject[]; turretPickNodes: Mesh[] } {
  const { light, dark } = getTeamColors(team);
  const shipDescriptor = { shipClass: spec.id, spec, len: spec.len, wid: spec.wid, light, dark };
  const turretRadius = spec.hull.turretRadius ?? DEFAULT_TURRET_RADIUS;
  const turretBarrelLen = spec.hull.turretBarrelLen ?? DEFAULT_TURRET_BARREL;
  const turretPickNodes: Mesh[] = [];

  const turrets = spec.turrets.map((mount, i) => {
    const variant = resolveMountVariant(mount);
    const turret = createTurret3D({
      name: `shipyardTurret_${i}`,
      scene,
      variant,
      radius: turretRadius,
      barrelLen: turretBarrelLen,
      lightHex: light,
      darkHex: dark,
      scale: mount.scale,
      material: turretMat,
      renderingGroupId: RG_SHIP,
    });
    turret.pivot.parent = hullMesh;
    turret.pivot.position.copyFrom(getTurretPivotOffset(shipDescriptor, mount, 1));
    turret.setAimAngle(turretRestAngle(mount));

    const pick = MeshBuilder.CreateCylinder(
      `shipyardTurretPick_${i}`,
      { diameter: turretRadius * mount.scale * 2.4, height: Math.max(8, turretRadius * 1.4), tessellation: 10 },
      scene,
    );
    pick.rotation.x = -Math.PI / 2;
    pick.position.copyFrom(turret.pivot.position);
    pick.position.z -= turretRadius * 0.45;
    pick.isVisible = false;
    pick.isPickable = true;
    pick.metadata = { shipyardTurretIndex: i };
    turretPickNodes.push(pick);

    return turret;
  });

  return { turrets, turretPickNodes };
}

function buildDrydockShipAssembly(
  scene: Scene,
  spec: ShipClassSpec,
  team: ShipyardTeam,
  hullMat: StandardMaterial,
  turretMat: StandardMaterial,
): DrydockShipAssembly {
  const { light, dark } = getTeamColors(team);
  const shipDescriptor = { shipClass: spec.id, spec, len: spec.len, wid: spec.wid, light, dark };

  const hullMesh = createShipHullMesh("shipyardHull", shipDescriptor, scene, 1);
  hullMesh.material = hullMat;
  hullMesh.renderingGroupId = RG_SHIP;
  hullMesh.alphaIndex = 1;
  hullMesh.isPickable = true;
  hullMesh.metadata = { shipyardHull: true };

  const shadowMesh = buildShipShadowMesh("shipyardShadow", spec.len, spec.wid, scene, 1, RG_SHIP);
  shadowMesh.parent = hullMesh;

  const builtTurrets = buildAssemblyTurrets(scene, hullMesh, spec, team, turretMat);
  const rulerRoot = createRulerGrid(scene, spec.len, spec.wid);

  const assembly: DrydockShipAssembly = {
    hullMesh,
    shadowMesh,
    turrets: builtTurrets.turrets,
    turretPickNodes: builtTurrets.turretPickNodes,
    turretArcAnalyses: analyzeShipTurretArcs(spec),
    rulerRoot,
    interferenceRings: buildInterferenceMarkers(scene, spec, checkShipDeckInterference(spec)),
    rebuildTurrets(nextSpec: ShipClassSpec, nextTeam: ShipyardTeam) {
      for (const ring of assembly.interferenceRings) ring.dispose();
      for (const pick of assembly.turretPickNodes) pick.dispose();
      for (const t of assembly.turrets) t.dispose();
      const nextBuilt = buildAssemblyTurrets(scene, hullMesh, nextSpec, nextTeam, turretMat);
      assembly.turrets = nextBuilt.turrets;
      assembly.turretPickNodes = nextBuilt.turretPickNodes;
      assembly.turretArcAnalyses = analyzeShipTurretArcs(nextSpec);
      assembly.interferenceRings = buildInterferenceMarkers(scene, nextSpec, checkShipDeckInterference(nextSpec));
    },
    dispose() {
      for (const ring of assembly.interferenceRings) ring.dispose();
      for (const pick of assembly.turretPickNodes) pick.dispose();
      for (const t of assembly.turrets) t.dispose();
      const shadowMat = shadowMesh.material;
      shadowMesh.material = null;
      shadowMat?.dispose();
      shadowMesh.dispose();
      hullMesh.dispose();
      rulerRoot.dispose();
    },
  };
  return assembly;
}

function createDrydockCamera(scene: Scene): FreeCamera {
  scene.activeCamera?.dispose();
  const camera = new FreeCamera("shipyardCamera", new Vector3(0, -240, -140), scene);
  camera.mode = Camera.PERSPECTIVE_CAMERA;
  camera.fov = 0.68;
  camera.minZ = 2;
  camera.maxZ = 4500;
  camera.upVector = new Vector3(0, 0, -1);
  scene.activeCamera = camera;
  return camera;
}

function animateDrydockAssembly(
  assembly: DrydockShipAssembly,
  spec: ShipClassSpec | null,
  pulseClock: number,
  sweepDemo: boolean,
  sweepClock: number,
): void {
  if (assembly.interferenceRings.length > 0) {
    const pulseAlpha = 0.5 + 0.48 * Math.sin(pulseClock * 6.5);
    for (const ring of assembly.interferenceRings) ring.alpha = pulseAlpha;
  }
  if (!spec || assembly.turrets.length === 0) return;
  for (let i = 0; i < assembly.turrets.length; i++) {
    const mount = spec.turrets[i];
    const analysis = assembly.turretArcAnalyses[i];
    if (!mount || !analysis) continue;
    const rest = turretRestAngle(mount);
    if (sweepDemo) {
      const halfRad = degToRad(analysis.effectiveHalfArcDeg);
      assembly.turrets[i].setAimAngle(rest + Math.sin(sweepClock * 0.95 + i * 0.55) * halfRad * 0.92);
      assembly.turrets[i].setElevation(degToRad(6 + 16 * (0.5 + 0.5 * Math.cos(sweepClock * 1.2 + i))));
    } else {
      assembly.turrets[i].setAimAngle(rest);
      assembly.turrets[i].setElevation(degToRad(5));
    }
  }
}

function clampTurretIndex(spec: ShipClassSpec, idx: number): number {
  return idx >= 0 && spec.turrets.length > 0 ? clamp(idx, 0, spec.turrets.length - 1) : -1;
}

function updateDrydockCameraFrame(
  engine: Engine,
  canvas: HTMLCanvasElement,
  camera: FreeCamera,
  ocean: OceanSurface,
  pose: { yaw: number; pitch: number; distance: number; shipTargetZ: number; pulseClock: number },
): void {
  const cosP = Math.cos(pose.pitch);
  const sinP = Math.sin(pose.pitch);
  const cosY = Math.cos(pose.yaw);
  const sinY = Math.sin(pose.yaw);
  const panelOffset = computePanelOffset(engine, canvas, camera, pose.distance);
  const focusX = -sinY * panelOffset;
  const focusY = cosY * panelOffset;
  camera.position.set(focusX + pose.distance * cosP * cosY, focusY + pose.distance * cosP * sinY, pose.shipTargetZ - pose.distance * sinP);
  camera.setTarget(new Vector3(focusX, focusY, pose.shipTargetZ));
  ocean.refresh(pose.pulseClock, focusY, focusX, pose.yaw + Math.PI / 2);
}

function createDrydockOcean(scene: Scene): OceanSurface {
  return createOceanSurface({
    scene,
    worldWidth: 2400,
    worldHeight: 2400,
    viewHeight: 900,
    segmentsX: 72,
    segmentsY: 72,
    kind: "shallow",
    renderingGroupId: RG_OCEAN,
  });
}

/**
 * 创建纯 Babylon 3D 海军造船局干船坞场景。
 */
export function createShipyardScene(canvas: HTMLCanvasElement, callbacks: ShipyardSceneCallbacks = {}): ShipyardSceneHandle {
  const {
    engine,
    scene,
    dispose: disposeBabylon,
  } = createBabylonScene({
    canvas,
    clearColor: [0.03, 0.11, 0.19, 1],
    autoResize: true,
  });
  const camera = createDrydockCamera(scene);
  const ocean = createDrydockOcean(scene);

  let currentSpec: ShipClassSpec | null = null;
  let currentTeam: ShipyardTeam = "blue";
  let selectedTurretIndex = 0;
  let sweepDemo = false;
  let showAllArcs = false;
  let sweepClock = 0;
  let pointerHitTester: ((clientX: number, clientY: number, canvasRect: DOMRect) => boolean) | null = null;

  let yaw = PRESET_ANGLES.hero.yaw;
  let pitch = PRESET_ANGLES.hero.pitch;
  let distance = 290;
  let shipTargetZ = -8;
  const hullMat = createLitShipMaterial("shipyardHullMat", scene);
  const turretMat = createLitShipMaterial("shipyardTurretMat", scene);
  let assembly: DrydockShipAssembly | null = null;
  let selectedGizmoRoot: TransformNode | null = null;
  let allArcsOverlayRoot: TransformNode | null = null;

  const clearGizmo = () => {
    disposeNodeWithMaterials(selectedGizmoRoot);
    selectedGizmoRoot = null;
    disposeNodeWithMaterials(allArcsOverlayRoot);
    allArcsOverlayRoot = null;
  };

  const rebuildSelectedGizmo = () => {
    clearGizmo();
    if (!currentSpec || !assembly) return;
    if (showAllArcs && currentSpec.turrets.length > 0) {
      allArcsOverlayRoot = buildAllTurretsArcOverlay(scene, currentSpec, assembly.turretArcAnalyses, selectedTurretIndex);
    }
    if (selectedTurretIndex < 0 || selectedTurretIndex >= currentSpec.turrets.length) return;
    const analysis = assembly.turretArcAnalyses[selectedTurretIndex];
    if (analysis) {
      selectedGizmoRoot = buildSelectedTurretGizmo(scene, currentSpec, selectedTurretIndex, analysis);
    }
  };

  const rebuildShip = (spec: ShipClassSpec, nextSelectedIndex: number) => {
    clearGizmo();
    assembly?.dispose();
    currentSpec = spec;
    selectedTurretIndex = clampTurretIndex(spec, nextSelectedIndex);
    shipTargetZ = -(spec.hull.freeboard * 0.65 + 4);
    assembly = buildDrydockShipAssembly(scene, spec, currentTeam, hullMat, turretMat);
    rebuildSelectedGizmo();
  };

  const orbit: OrbitController = {
    targetYaw: yaw,
    targetPitch: pitch,
    targetDistance: distance,
    isPointerBlocked: (clientX, clientY, rect) => (pointerHitTester ? pointerHitTester(clientX, clientY, rect) : false),
    getCurrentLen: () => currentSpec?.len ?? null,
    getTurretPlaneZ(index: number) {
      const mount = currentSpec?.turrets[index];
      if (!currentSpec || !mount) return shipTargetZ;
      return -resolveTurretElevation(currentSpec.hull, currentSpec.len, currentSpec.wid, mount).hPivot;
    },
    onDoubleClickReset() {
      const p = PRESET_ANGLES.hero;
      orbit.targetYaw = p.yaw;
      orbit.targetPitch = p.pitch;
      if (currentSpec) orbit.targetDistance = autoDistanceForShip(currentSpec.len, p.distFactor);
    },
    onPickTurret(index: number) {
      selectedTurretIndex = index;
      rebuildSelectedGizmo();
      callbacks.onTurretPick?.(index);
    },
    onClearTurretSelection() {
      if (selectedTurretIndex < 0) return;
      selectedTurretIndex = -1;
      rebuildSelectedGizmo();
      callbacks.onTurretPick?.(-1);
    },
    onDragTurretOffset: (index, offsetRatio) => callbacks.onTurretDragOffset?.(index, offsetRatio),
  };
  const unbindInput = bindShipyardPointerInput(canvas, scene, orbit);

  const applySpecMode = (spec: ShipClassSpec, nextSelectedIndex: number, mode: ShipyardRebuildMode) => {
    if (mode === "none" && assembly) {
      currentSpec = spec;
      return;
    }
    if ((mode === "gizmo" || mode === "turrets") && assembly) {
      currentSpec = spec;
      selectedTurretIndex = clampTurretIndex(spec, nextSelectedIndex);
      if (mode === "turrets") assembly.rebuildTurrets(spec, currentTeam);
      else assembly.turretArcAnalyses = analyzeShipTurretArcs(spec);
      rebuildSelectedGizmo();
      return;
    }
    const lenChanged = currentSpec === null || Math.abs(currentSpec.len - spec.len) > 35;
    rebuildShip(spec, nextSelectedIndex);
    if (lenChanged) orbit.targetDistance = autoDistanceForShip(spec.len, PRESET_ANGLES.hero.distFactor);
  };

  let pulseClock = 0;
  engine.runRenderLoop(() => {
    const dt = Math.min(0.05, engine.getDeltaTime() / 1000);
    pulseClock += dt;

    const k = 1 - Math.exp(-CAMERA_DAMPING * dt);
    yaw += (orbit.targetYaw - yaw) * k;
    pitch += (orbit.targetPitch - pitch) * k;
    distance += (orbit.targetDistance - distance) * k;
    updateDrydockCameraFrame(engine, canvas, camera, ocean, { yaw, pitch, distance, shipTargetZ, pulseClock });

    if (assembly) {
      if (sweepDemo && currentSpec && assembly.turrets.length > 0) sweepClock += dt;
      animateDrydockAssembly(assembly, currentSpec, pulseClock, sweepDemo, sweepClock);
    }

    scene.render();
  });

  return {
    scene,
    engine,
    setSpec: (spec, nextSelectedIndex, mode = "full") => applySpecMode(spec, nextSelectedIndex, mode),
    setSelectedTurret(index: number) {
      selectedTurretIndex = currentSpec ? clampTurretIndex(currentSpec, index) : -1;
      rebuildSelectedGizmo();
    },
    setCameraPreset(preset: ShipyardCameraPreset, fitDistance = true) {
      const cfg = PRESET_ANGLES[preset];
      orbit.targetYaw = cfg.yaw;
      orbit.targetPitch = cfg.pitch;
      if (fitDistance && currentSpec) orbit.targetDistance = autoDistanceForShip(currentSpec.len, cfg.distFactor);
    },
    setTeam(team: ShipyardTeam) {
      if (currentTeam === team) return;
      currentTeam = team;
      if (currentSpec) rebuildShip(currentSpec, selectedTurretIndex);
    },
    setOceanVisible(visible: boolean) {
      ocean.mesh.isVisible = visible;
    },
    setSweepDemo(enabled: boolean) {
      sweepDemo = enabled;
      if (!enabled) sweepClock = 0;
    },
    setShowAllArcs(enabled: boolean) {
      showAllArcs = enabled;
      rebuildSelectedGizmo();
    },
    setPointerHitTester(tester) {
      pointerHitTester = tester;
    },
    dispose() {
      unbindInput();
      clearGizmo();
      assembly?.dispose();
      hullMat.dispose();
      turretMat.dispose();
      ocean.dispose();
      disposeBabylon();
    },
  };
}
