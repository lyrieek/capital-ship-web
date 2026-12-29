// 海军造船局：纯 Babylon 3D 干船坞视口核心模块（零 React 依赖，未来可直接嵌入主游戏大厅或无缝切镜）。
// 功能：
// - 360° 阻尼环绕透视相机 + 四组快捷预设视角（斜角 / 侧视 / 俯视 / 舰首）；
// - 复用主游戏同一套 3D 舰体与炮塔构建管线（model-3d.ts + turret-3d.ts）实时重建战舰；
// - 3D 射界扇区 Gizmo（绿色有效射界 + 橙红遮挡裁剪区）与红色脉动穿模干涉警示环；
// - 支持点击 3D 炮塔直接选中槽位，以及全舰主炮射界扫掠演练。
import {
  Camera,
  Color3,
  FreeCamera,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexData,
  type Engine,
  type LinesMesh,
  type Scene,
} from "@babylonjs/core";
import { createBabylonScene } from "../babylon";
import { createOceanSurface, type OceanSurface } from "../expanse";
import { getTeamColors } from "../ship/create-ship";
import {
  analyzeShipTurretArcs,
  checkShipDeckInterference,
  resolveTurretElevation,
  type DeckInterferenceResult,
  type TurretArcAnalysis,
} from "../ship/deck-layout";
import { buildShipShadowMesh } from "../ship/hull-details";
import { DEFAULT_TURRET_BARREL, DEFAULT_TURRET_RADIUS, degToRad } from "../ship/hull-spec";
import { createLitShipMaterial, createShipHullMesh, getTurretPivotOffset } from "../ship/model-3d";
import { resolveMountVariant, turretRestAngle, type ShipClassSpec } from "../ship/ship-class";
import { createTurret3D, type Turret3DObject } from "../weapons/turret-3d";

export type ShipyardCameraPreset = "hero" | "side" | "top" | "bow";
export type ShipyardTeam = "red" | "blue";

export interface ShipyardSceneCallbacks {
  onTurretPick?: (index: number) => void;
}

export interface ShipyardSceneHandle {
  readonly scene: Scene;
  readonly engine: Engine;
  setSpec(spec: ShipClassSpec, selectedTurretIndex: number): void;
  setSelectedTurret(index: number): void;
  setCameraPreset(preset: ShipyardCameraPreset, fitDistance?: boolean): void;
  setTeam(team: ShipyardTeam): void;
  setOceanVisible(visible: boolean): void;
  setSweepDemo(enabled: boolean): void;
  setPointerHitTester(tester: (clientX: number, clientY: number, canvasRect: DOMRect) => boolean): void;
  dispose(): void;
}

const RG_OCEAN = 0;
const RG_SHIP = 1;
const RG_GIZMO = 2;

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

/** 创建半透明扇形填充网格（XY 平面，局部 +X 为基准角 0） */
function createSectorMesh(
  name: string,
  scene: Scene,
  innerRadius: number,
  outerRadius: number,
  startRad: number,
  endRad: number,
  colorHex: string,
  alpha: number,
): Mesh {
  const segments = Math.max(8, Math.ceil((Math.abs(endRad - startRad) * 18) / Math.PI));
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const a = startRad + ((endRad - startRad) * i) / segments;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    positions.push(ca * innerRadius, sa * innerRadius, 0, ca * outerRadius, sa * outerRadius, 0);
  }
  for (let i = 0; i < segments; i++) {
    const base = i * 2;
    indices.push(base, base + 1, base + 3, base, base + 3, base + 2);
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;

  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  const mat = new StandardMaterial(`${name}_mat`, scene);
  mat.diffuseColor = Color3.Black();
  mat.specularColor = Color3.Black();
  mat.emissiveColor = Color3.FromHexString(colorHex);
  mat.alpha = alpha;
  mat.backFaceCulling = false;
  mat.disableDepthWrite = true;
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.renderingGroupId = RG_GIZMO;
  return mesh;
}

/** 创建圆环线（XY 平面，用于炮塔选中框与干涉警示环） */
function createRingLine(name: string, scene: Scene, radius: number, colorHex: string, alpha: number, segments = 36): LinesMesh {
  const pts: Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(new Vector3(Math.cos(a) * radius, Math.sin(a) * radius, 0));
  }
  const line = MeshBuilder.CreateLines(name, { points: pts }, scene);
  line.color = Color3.FromHexString(colorHex);
  line.alpha = alpha;
  line.isPickable = false;
  line.renderingGroupId = RG_GIZMO;
  return line;
}

/** 创建尺寸参考网格（围绕舰体绘制长宽标尺线与中轴线） */
function createRulerGrid(scene: Scene, shipLen: number, shipWid: number): TransformNode {
  const root = new TransformNode("shipyardRulerRoot", scene);
  const halfX = Math.max(180, Math.ceil((shipLen * 0.65) / 50) * 50);
  const halfY = Math.max(90, Math.ceil((shipWid * 1.8) / 25) * 25);
  const z = -0.35;

  const gridLines: Vector3[][] = [];
  for (let x = -halfX; x <= halfX; x += 50) {
    gridLines.push([new Vector3(x, -halfY, z), new Vector3(x, halfY, z)]);
  }
  for (let y = -halfY; y <= halfY; y += 25) {
    gridLines.push([new Vector3(-halfX, y, z), new Vector3(halfX, y, z)]);
  }
  const grid = MeshBuilder.CreateLineSystem("shipyardGrid", { lines: gridLines }, scene);
  grid.color = Color3.FromHexString("#4a8ab0");
  grid.alpha = 0.24;
  grid.isPickable = false;
  grid.renderingGroupId = RG_SHIP;
  grid.parent = root;

  // 舰体实际包络框（青色高亮 len × wid 参考框）
  const lx = shipLen * 0.5;
  const ly = shipWid * 0.5;
  const hullBox = MeshBuilder.CreateLines(
    "shipyardHullFrame",
    {
      points: [
        new Vector3(-lx, -ly, z - 0.1),
        new Vector3(lx, -ly, z - 0.1),
        new Vector3(lx, ly, z - 0.1),
        new Vector3(-lx, ly, z - 0.1),
        new Vector3(-lx, -ly, z - 0.1),
      ],
    },
    scene,
  );
  hullBox.color = Color3.FromHexString("#7cc4ff");
  hullBox.alpha = 0.48;
  hullBox.isPickable = false;
  hullBox.renderingGroupId = RG_SHIP;
  hullBox.parent = root;

  return root;
}

/** 创建选中炮塔的 3D 射界扇区 Gizmo（绿色有效射界 + 橙红遮挡区 + 边缘射线） */
function buildSelectedTurretGizmo(scene: Scene, spec: ShipClassSpec, turretIndex: number, analysis: TurretArcAnalysis): TransformNode {
  const root = new TransformNode("shipyardTurretGizmo", scene);
  const mount = spec.turrets[turretIndex];
  if (!mount) return root;

  const elev = resolveTurretElevation(spec.hull, spec.len, spec.wid, mount);
  const tx = mount.offsetRatio * spec.len;
  const tz = -(elev.hPivot + 0.35);
  root.position.set(tx, 0, tz);
  // 舰体局部坐标系与世界角度方向相反（与 turret.setAimAngle 一致）
  const restRad = turretRestAngle(mount);
  root.rotation.z = -restRad;

  const turretRadius = (spec.hull.turretRadius ?? DEFAULT_TURRET_RADIUS) * mount.scale;
  const innerR = Math.max(6, turretRadius * 1.15);
  const outerR = Math.max(66, Math.min(145, spec.len * 0.42));
  const effRad = degToRad(analysis.effectiveHalfArcDeg);
  const cfgRad = degToRad(analysis.configuredHalfArcDeg);

  // 1. 绿色有效射界扇区
  const greenFill = createSectorMesh("gizmoArcGreen", scene, innerR, outerR, -effRad, effRad, "#34d399", 0.22);
  greenFill.parent = root;

  // 外圈弧线与左右边界射线
  const arcPts: Vector3[] = [];
  const segs = 40;
  arcPts.push(new Vector3(Math.cos(-effRad) * innerR, Math.sin(-effRad) * innerR, -0.1));
  for (let i = 0; i <= segs; i++) {
    const a = -effRad + (effRad * 2 * i) / segs;
    arcPts.push(new Vector3(Math.cos(a) * outerR, Math.sin(a) * outerR, -0.1));
  }
  arcPts.push(new Vector3(Math.cos(effRad) * innerR, Math.sin(effRad) * innerR, -0.1));
  const arcLine = MeshBuilder.CreateLines("gizmoArcGreenEdge", { points: arcPts }, scene);
  arcLine.color = Color3.FromHexString("#5eead4");
  arcLine.alpha = 0.85;
  arcLine.isPickable = false;
  arcLine.renderingGroupId = RG_GIZMO;
  arcLine.parent = root;

  // 2. 若后向射界被舰桥/烟囱裁剪，用琥珀红色标出被遮挡的扇区
  if (analysis.configuredHalfArcDeg - analysis.effectiveHalfArcDeg > 0.5) {
    const occLeft = createSectorMesh("gizmoArcOccL", scene, innerR, outerR, effRad, cfgRad, "#f97316", 0.28);
    const occRight = createSectorMesh("gizmoArcOccR", scene, innerR, outerR, -cfgRad, -effRad, "#f97316", 0.28);
    occLeft.parent = root;
    occRight.parent = root;
  }

  // 3. 若正前向存在狭窄烟囱/桅杆阴影，用半透明琥珀楔形标示
  if (analysis.forwardShadowHalfDeg > 1) {
    const shadowRad = degToRad(analysis.forwardShadowHalfDeg);
    const shadowFill = createSectorMesh("gizmoArcFwdShadow", scene, innerR, outerR * 0.72, -shadowRad, shadowRad, "#fbbf24", 0.25);
    shadowFill.parent = root;
  }

  // 4. 选中炮塔的高亮定位圈
  const selectRing = createRingLine("gizmoSelectRing", scene, innerR * 1.12, "#38bdf8", 0.95);
  selectRing.position.z = -0.15;
  selectRing.parent = root;

  return root;
}

/** 创建甲板穿模干涉警示红环 */
function buildInterferenceMarkers(scene: Scene, spec: ShipClassSpec, interference: DeckInterferenceResult): LinesMesh[] {
  if (interference.ok) return [];
  const affectedIndices = new Set<number>();
  for (const conflict of interference.conflicts) {
    affectedIndices.add(conflict.turretIndex);
    if (conflict.otherIndex !== undefined) affectedIndices.add(conflict.otherIndex);
  }

  const turretRadius = spec.hull.turretRadius ?? DEFAULT_TURRET_RADIUS;
  const rings: LinesMesh[] = [];
  for (const idx of affectedIndices) {
    const mount = spec.turrets[idx];
    if (!mount) continue;
    const elev = resolveTurretElevation(spec.hull, spec.len, spec.wid, mount);
    const ring = createRingLine(`interferenceRing_${idx}`, scene, turretRadius * mount.scale * 1.48, "#ff5b5b", 0.95);
    ring.position.set(mount.offsetRatio * spec.len, 0, -(elev.hPivot + 0.8));
    rings.push(ring);
  }
  return rings;
}

function disposeNodeWithMaterials(node: TransformNode | null): void {
  if (!node) return;
  for (const child of node.getChildMeshes(false)) {
    const mat = child.material;
    child.material = null;
    if (mat) mat.dispose();
  }
  node.dispose();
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
  onDoubleClickReset(): void;
  onPickTurret(index: number): void;
}

function bindShipyardPointerInput(canvas: HTMLCanvasElement, scene: Scene, ctrl: OrbitController): () => void {
  let pointerDown = false;
  let dragging = false;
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
    downX = event.clientX;
    downY = event.clientY;
    lastX = event.clientX;
    lastY = event.clientY;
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
    ctrl.targetYaw -= dx * 0.0055;
    ctrl.targetPitch = clamp(ctrl.targetPitch + dy * 0.0045, MIN_PITCH, MAX_PITCH);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!pointerDown) return;
    const wasDragging = dragging;
    pointerDown = false;
    dragging = false;
    const rect = canvas.getBoundingClientRect();
    if (wasDragging || event.button !== 0 || ctrl.isPointerBlocked(event.clientX, event.clientY, rect)) return;

    const now = performance.now();
    if (now - lastClickAt <= 300) {
      lastClickAt = 0;
      ctrl.onDoubleClickReset();
      return;
    }
    lastClickAt = now;

    const pick = scene.pick(event.clientX - rect.left, event.clientY - rect.top, (m) => m.isPickable && m.metadata !== null);
    const pickedIndex = (pick?.pickedMesh?.metadata as { shipyardTurretIndex?: number } | null)?.shipyardTurretIndex;
    if (typeof pickedIndex === "number") {
      ctrl.onPickTurret(pickedIndex);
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
  dispose(): void;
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
  hullMesh.isPickable = false;

  const shadowMesh = buildShipShadowMesh("shipyardShadow", spec.len, spec.wid, scene, 1, RG_SHIP);
  shadowMesh.parent = hullMesh;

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

  const rulerRoot = createRulerGrid(scene, spec.len, spec.wid);
  const turretArcAnalyses = analyzeShipTurretArcs(spec);
  const interferenceRings = buildInterferenceMarkers(scene, spec, checkShipDeckInterference(spec));

  return {
    hullMesh,
    shadowMesh,
    turrets,
    turretPickNodes,
    turretArcAnalyses,
    rulerRoot,
    interferenceRings,
    dispose() {
      for (const ring of interferenceRings) ring.dispose();
      for (const pick of turretPickNodes) pick.dispose();
      for (const t of turrets) t.dispose();
      const shadowMat = shadowMesh.material;
      shadowMesh.material = null;
      shadowMat?.dispose();
      shadowMesh.dispose();
      hullMesh.dispose();
      rulerRoot.dispose();
    },
  };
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

  const ocean: OceanSurface = createOceanSurface({
    scene,
    worldWidth: 2400,
    worldHeight: 2400,
    viewHeight: 900,
    segmentsX: 72,
    segmentsY: 72,
    kind: "shallow",
    renderingGroupId: RG_OCEAN,
  });

  let currentSpec: ShipClassSpec | null = null;
  let currentTeam: ShipyardTeam = "blue";
  let selectedTurretIndex = 0;
  let sweepDemo = false;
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

  const clearGizmo = () => {
    disposeNodeWithMaterials(selectedGizmoRoot);
    selectedGizmoRoot = null;
  };

  const rebuildSelectedGizmo = () => {
    clearGizmo();
    if (!currentSpec || !assembly || currentSpec.turrets.length === 0) return;
    const clampedIdx = clamp(selectedTurretIndex, 0, currentSpec.turrets.length - 1);
    const analysis = assembly.turretArcAnalyses[clampedIdx];
    if (analysis) {
      selectedGizmoRoot = buildSelectedTurretGizmo(scene, currentSpec, clampedIdx, analysis);
    }
  };

  const rebuildShip = (spec: ShipClassSpec, nextSelectedIndex: number) => {
    clearGizmo();
    assembly?.dispose();
    currentSpec = spec;
    selectedTurretIndex = spec.turrets.length > 0 ? clamp(nextSelectedIndex, 0, spec.turrets.length - 1) : -1;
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
  };
  const unbindInput = bindShipyardPointerInput(canvas, scene, orbit);

  let pulseClock = 0;
  engine.runRenderLoop(() => {
    const dt = Math.min(0.05, engine.getDeltaTime() / 1000);
    pulseClock += dt;

    const k = 1 - Math.exp(-CAMERA_DAMPING * dt);
    yaw += (orbit.targetYaw - yaw) * k;
    pitch += (orbit.targetPitch - pitch) * k;
    distance += (orbit.targetDistance - distance) * k;

    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const panelOffset = computePanelOffset(engine, canvas, camera, distance);
    const focusX = -sinY * panelOffset;
    const focusY = cosY * panelOffset;

    camera.position.set(focusX + distance * cosP * cosY, focusY + distance * cosP * sinY, shipTargetZ - distance * sinP);
    camera.setTarget(new Vector3(focusX, focusY, shipTargetZ));
    ocean.refresh(pulseClock, focusY, focusX, yaw + Math.PI / 2);

    if (assembly) {
      if (assembly.interferenceRings.length > 0) {
        const pulseAlpha = 0.5 + 0.48 * Math.sin(pulseClock * 6.5);
        for (const ring of assembly.interferenceRings) ring.alpha = pulseAlpha;
      }
      if (currentSpec && assembly.turrets.length > 0) {
        if (sweepDemo) sweepClock += dt;
        for (let i = 0; i < assembly.turrets.length; i++) {
          const mount = currentSpec.turrets[i];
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
    }

    scene.render();
  });

  return {
    scene,
    engine,
    setSpec(spec: ShipClassSpec, nextSelectedIndex: number) {
      const lenChanged = currentSpec === null || Math.abs(currentSpec.len - spec.len) > 35;
      rebuildShip(spec, nextSelectedIndex);
      if (lenChanged) orbit.targetDistance = autoDistanceForShip(spec.len, PRESET_ANGLES.hero.distFactor);
    },
    setSelectedTurret(index: number) {
      if (!currentSpec || currentSpec.turrets.length === 0) return;
      selectedTurretIndex = clamp(index, 0, currentSpec.turrets.length - 1);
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
