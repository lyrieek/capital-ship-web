// 海图局：纯 Babylon 3D 海图视口核心模块（零 React 依赖）。
// 功能：
// - 俯视战术 + 3D 斜视无缝切换相机（拖拽平移、滚轮缩放、中键/Alt 拖拽倾斜旋转、双击复位）；
// - 复用主游戏同一套 OceanSurface + TerrainRender 实时渲染海面、岛屿、礁石与船厂；
// - 分级重建（none / gizmo / terrain / full），切换图层或选中地物零地形网格重建；
// - 点击海图直接拾取最近地物，与左侧面板双向联动。
import { Camera, FreeCamera, Vector3, type Engine, type Scene, type TransformNode } from "@babylonjs/core";
import { createBabylonScene, worldToScene } from "../babylon";
import { createOceanSurface, createSkyDome, type OceanSurface, type SkyDome } from "../expanse";
import { WORLD_H, WORLD_W } from "../game/world";
import { hydrateZonesWithTerrainShipyards } from "../map/GameMap";
import type { MapSpec, MapTeam } from "../map";
import { createTerrainItems } from "../terrain/layout";
import { resolveIslandLobes } from "../terrain/coastline";
import { TerrainRender } from "../terrain/render";
import { checkShipyardPlacement } from "../terrain/shipyard-check";
import { getTerrainSpec } from "../terrain/spec";
import { getTerrainStyle, type TerrainStyleId } from "../terrain/style-registry";
import type { TerrainItem } from "../terrain/types";
import {
  MAP_RG_OCEAN,
  MAP_RG_TERRAIN,
  buildDragPreviewGizmo,
  buildIslandLobesGizmo,
  buildSelectedTerrainGizmo,
  buildShipyardCheckGizmo,
  buildWorldGridGizmo,
  buildZonesGizmo,
  disposeMapGizmoNode,
  islandLobeToWorld,
  worldToIslandLobeLocal,
} from "./map-editor-gizmos";

export type MapEditorCameraPreset = "overview" | "tilt" | "red" | "blue";
export type MapEditorRebuildMode = "none" | "gizmo" | "terrain" | "full";

export interface MapEditorSceneCallbacks {
  onSelectTerrain?: (index: number) => void;
  onSelectLobe?: (lobeIndex: number) => void;
  onDragTerrainUV?: (index: number, u: number, v: number) => void;
  onDragIslandLobe?: (terrainIndex: number, lobeIndex: number, lx: number, ly: number) => void;
  onDragShipyardCoastAngle?: (index: number, coastAngleDeg: number) => void;
  onDragZoneSpawn?: (team: MapTeam, x: number, y: number) => void;
}

export interface MapEditorSceneHandle {
  readonly scene: Scene;
  readonly engine: Engine;
  setSpec(spec: MapSpec, selectedTerrainIndex: number, mode?: MapEditorRebuildMode, selectedLobeIndex?: number): void;
  setSelectedTerrain(index: number, selectedLobeIndex?: number): void;
  setSelectedLobe(lobeIndex: number): void;
  setCameraPreset(preset: MapEditorCameraPreset): void;
  focusTerrain(index: number): void;
  setOceanVisible(visible: boolean): void;
  setGridVisible(visible: boolean): void;
  setZonesVisible(visible: boolean): void;
  setShipyardCheckVisible(visible: boolean): void;
  setPointerHitTester(tester: (clientX: number, clientY: number, canvasRect: DOMRect) => boolean): void;
  dispose(): void;
}

const DEG_TO_RAD = Math.PI / 180;
const MIN_PITCH = 14 * DEG_TO_RAD;
const MAX_PITCH = 88.5 * DEG_TO_RAD;
const MIN_DISTANCE = 520;
const MAX_DISTANCE = 6800;
const CAMERA_DAMPING = 14;
const DRAG_DEADZONE_PX = 4;
const PANEL_WIDTH_PX = 350;

function noopHitTester(): boolean {
  return false;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function preventMiddleMouseDefault(event: MouseEvent): void {
  if (event.button === 1) event.preventDefault();
}

/** 射线与海平面（z = 0）求交，返回世界坐标（原点左上、Y 向下） */
function screenPointToWorld(scene: Scene, px: number, py: number): { x: number; y: number } | null {
  const ray = scene.createPickingRay(px, py, null, scene.activeCamera);
  if (Math.abs(ray.direction.z) < 1e-6) return null;
  const t = -ray.origin.z / ray.direction.z;
  if (t <= 0) return null;
  const sx = ray.origin.x + ray.direction.x * t;
  const sy = ray.origin.y + ray.direction.y * t;
  return { x: sx + WORLD_W * 0.5, y: WORLD_H * 0.5 - sy };
}

/** 根据左侧 350px 面板计算水平偏心，使海图居中落在右侧可视区 */
function computePanelSceneOffsetX(engine: Engine, canvas: HTMLCanvasElement, camera: FreeCamera, distance: number): number {
  const viewW = Math.max(1, engine.getRenderWidth());
  const viewH = Math.max(1, engine.getRenderHeight());
  const dpr = Math.max(1, globalThis.devicePixelRatio || 1);
  const cssW = Math.max(1, canvas.clientWidth || viewW / dpr);
  const halfPanelFrac = Math.min(0.32, (PANEL_WIDTH_PX / cssW) * 0.5);
  return -halfPanelFrac * 2 * distance * Math.tan(camera.fov * 0.5) * (viewW / viewH);
}

/** 计算能让整张海图舒适展示在右侧可视区的默认距离 */
function computeOverviewDistance(engine: Engine, canvas: HTMLCanvasElement, camera: FreeCamera): number {
  const viewW = Math.max(1, engine.getRenderWidth());
  const viewH = Math.max(1, engine.getRenderHeight());
  const dpr = Math.max(1, globalThis.devicePixelRatio || 1);
  const cssW = Math.max(1, canvas.clientWidth || viewW / dpr);
  const aspect = viewW / viewH;
  const usableWidthFrac = Math.max(0.45, 1 - PANEL_WIDTH_PX / cssW);
  const halfFovTan = Math.tan(camera.fov * 0.5);
  const distByH = (WORLD_H * 0.58) / halfFovTan;
  const distByW = (WORLD_W * 0.56) / (halfFovTan * aspect * usableWidthFrac);
  return clamp(Math.max(distByH, distByW), MIN_DISTANCE, MAX_DISTANCE);
}

function findTerrainIndexAtWorld(items: readonly TerrainItem[], wx: number, wy: number): number {
  let bestIdx = -1;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const hitRadius = Math.max(46, getTerrainSpec(item.kind).radius * (item.scale ?? 1) * 1.08);
    const d = Math.hypot(wx - item.x, wy - item.y);
    if (d <= hitRadius && d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function findCustomSpawnTeamAtWorld(spec: MapSpec | null, wx: number, wy: number): MapTeam | null {
  if (!spec) return null;
  for (const z of spec.zones) {
    if (z.spawn.x === 0 && z.spawn.y === 0) continue;
    if (Math.hypot(wx - z.spawn.x, wy - z.spawn.y) <= 58) return z.team;
  }
  return null;
}

function findHostIslandItem(spec: MapSpec, items: readonly TerrainItem[], attachTo: string): TerrainItem | null {
  for (let i = 0; i < spec.terrain.length; i++) {
    const p = spec.terrain[i];
    if (p.kind !== "island") continue;
    const explicit = p.id && p.id.length > 0 ? p.id : `island_${i}`;
    if (explicit === attachTo || `island_${i}` === attachTo) {
      return items[i] ?? null;
    }
  }
  return null;
}

function findIslandLobeIndexAtWorld(item: TerrainItem | null, wx: number, wy: number): number {
  if (!item || item.kind !== "island") return -1;
  const lobes = resolveIslandLobes(item.seed ?? 0, item.lobes);
  let bestIdx = -1;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < lobes.length; i++) {
    const pt = islandLobeToWorld(item, lobes[i]);
    const d = Math.hypot(wx - pt.x, wy - pt.y);
    if (d <= 42 && d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function createMapEditorScene(canvas: HTMLCanvasElement, callbacks: MapEditorSceneCallbacks = {}): MapEditorSceneHandle {
  const {
    engine,
    scene,
    dispose: disposeBase,
  } = createBabylonScene({
    canvas,
    clearColor: [0.03, 0.12, 0.21, 1],
    width: WORLD_W,
    height: WORLD_H,
  });

  const prevCamera = scene.activeCamera;
  const camera = new FreeCamera("mapEditorCamera", new Vector3(0, 0, -3200), scene);
  camera.mode = Camera.PERSPECTIVE_CAMERA;
  camera.fov = 40 * DEG_TO_RAD;
  camera.minZ = 16;
  camera.maxZ = 22_000;
  camera.upVector = new Vector3(0, 1, 0);
  scene.activeCamera = camera;
  prevCamera?.dispose();

  const skyDome: SkyDome = createSkyDome({ scene, renderingGroupId: MAP_RG_OCEAN });
  skyDome.setEnabled(true);
  const ocean: OceanSurface = createOceanSurface({
    scene,
    worldWidth: WORLD_W,
    worldHeight: WORLD_H,
    segmentsX: 160,
    segmentsY: 96,
    outerMargin: 1200,
    renderingGroupId: MAP_RG_OCEAN,
  });

  let terrainRender: TerrainRender | null = null;
  let activeStyleId: TerrainStyleId | null = null;
  let currentSpec: MapSpec | null = null;
  let currentItems: TerrainItem[] = [];
  let selectedTerrainIndex = -1;
  let selectedLobeIndex = 0;

  let gridNode: TransformNode | null = buildWorldGridGizmo(scene);
  let zonesNode: TransformNode | null = null;
  let shipyardCheckNode: TransformNode | null = null;
  let selectionNode: TransformNode | null = null;
  let lobesNode: TransformNode | null = null;
  let dragPreviewNode: TransformNode | null = null;

  let oceanVisible = true;
  let gridVisible = true;
  let zonesVisible = true;
  let shipyardCheckVisible = true;

  let pointerHitTester: (clientX: number, clientY: number, canvasRect: DOMRect) => boolean = noopHitTester;

  // 相机状态（场景坐标，Z=0 平面上的焦点 + 极角 yaw/pitch/distance）
  let focusX = 0;
  let focusY = 0;
  let targetFocusX = 0;
  let targetFocusY = 0;
  let yaw = 0;
  let targetYaw = 0;
  let pitch = MAX_PITCH;
  let targetPitch = MAX_PITCH;
  let distance = computeOverviewDistance(engine, canvas, camera);
  let targetDistance = distance;

  const syncTerrainVisibility = () => {
    ocean.mesh.setEnabled(oceanVisible);
    gridNode?.setEnabled(gridVisible);
    zonesNode?.setEnabled(zonesVisible);
    shipyardCheckNode?.setEnabled(shipyardCheckVisible);
  };

  const rebuildGizmos = () => {
    disposeMapGizmoNode(zonesNode);
    disposeMapGizmoNode(shipyardCheckNode);
    disposeMapGizmoNode(selectionNode);
    disposeMapGizmoNode(lobesNode);
    zonesNode = null;
    shipyardCheckNode = null;
    selectionNode = null;
    lobesNode = null;

    if (!currentSpec) return;
    const hydratedZones = hydrateZonesWithTerrainShipyards(currentSpec.zones, currentSpec.terrain, currentSpec.defaultSeed, WORLD_W, WORLD_H);
    zonesNode = buildZonesGizmo(scene, hydratedZones);
    shipyardCheckNode = buildShipyardCheckGizmo(scene, currentItems);
    const selItem = selectedTerrainIndex >= 0 && selectedTerrainIndex < currentItems.length ? currentItems[selectedTerrainIndex] : null;
    selectionNode = buildSelectedTerrainGizmo(scene, selItem);
    lobesNode = buildIslandLobesGizmo(scene, selItem, selectedLobeIndex);
    syncTerrainVisibility();
  };

  const rebuildSelectionOnly = () => {
    disposeMapGizmoNode(selectionNode);
    disposeMapGizmoNode(lobesNode);
    const selItem = selectedTerrainIndex >= 0 && selectedTerrainIndex < currentItems.length ? currentItems[selectedTerrainIndex] : null;
    selectionNode = buildSelectedTerrainGizmo(scene, selItem);
    lobesNode = buildIslandLobesGizmo(scene, selItem, selectedLobeIndex);
  };

  const ensureTerrainRenderer = (styleId: TerrainStyleId, forceRebuild: boolean) => {
    if (!forceRebuild && terrainRender && activeStyleId === styleId) return;
    terrainRender?.dispose();
    activeStyleId = styleId;
    terrainRender = new TerrainRender({
      scene,
      style: getTerrainStyle(styleId),
      renderingGroupId: MAP_RG_TERRAIN,
    });
  };

  const applyCameraImmediate = () => {
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const panelOffX = computePanelSceneOffsetX(engine, canvas, camera, distance);
    const lookX = focusX + panelOffX * cosY;
    const lookY = focusY + panelOffX * sinY;

    camera.position.set(lookX - sinY * cosP * distance, lookY - cosY * cosP * distance, -sinP * distance);
    camera.upVector.set(sinY, cosY, 0);
    camera.setTarget(new Vector3(lookX, lookY, 0));
  };

  const applyPreset = (preset: MapEditorCameraPreset) => {
    const overviewDist = computeOverviewDistance(engine, canvas, camera);
    if (preset === "overview") {
      targetFocusX = 0;
      targetFocusY = 0;
      targetYaw = 0;
      targetPitch = MAX_PITCH;
      targetDistance = overviewDist;
      return;
    }
    if (preset === "tilt") {
      targetFocusX = 0;
      targetFocusY = 0;
      targetYaw = -18 * DEG_TO_RAD;
      targetPitch = 46 * DEG_TO_RAD;
      targetDistance = clamp(overviewDist * 0.88, MIN_DISTANCE, MAX_DISTANCE);
      return;
    }
    const targetTeam = preset === "red" ? "red" : "blue";
    const shipyard = currentItems.find((item) => item.kind === "shipyard" && (item.team ?? (item.x < WORLD_W * 0.5 ? "red" : "blue")) === targetTeam);
    if (shipyard) {
      const pt = worldToScene(shipyard.x, shipyard.y, 0);
      targetFocusX = pt.x;
      targetFocusY = pt.y;
    } else {
      targetFocusX = targetTeam === "red" ? -WORLD_W * 0.28 : WORLD_W * 0.28;
      targetFocusY = 0;
    }
    targetYaw = 0;
    targetPitch = 52 * DEG_TO_RAD;
    targetDistance = 1180;
  };

  // 指针交互：左键拖拽控制点手柄捏岛 / 拖已选地物 / 拖自定义出生点，左键/右键空处平移，中键或 Alt+左键倾斜旋转，滚轮缩放
  let dragMode: "none" | "pan" | "orbit" | "drag-uv" | "drag-coast" | "drag-spawn" | "drag-lobe" = "none";
  let dragTerrainIndex = -1;
  let dragLobeIndex = -1;
  let dragSpawnTeam: MapTeam | null = null;
  let pendingUV: { u: number; v: number } | null = null;
  let pendingCoastDeg: number | null = null;
  let pendingLobeLocal: { x: number; y: number } | null = null;
  let pointerId = -1;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let moved = false;

  const clearDragPreview = () => {
    disposeMapGizmoNode(dragPreviewNode);
    dragPreviewNode = null;
  };

  const onPointerDown = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (pointerHitTester(event.clientX, event.clientY, rect)) return;
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
    if (event.button === 1) event.preventDefault();

    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    lastX = event.clientX;
    lastY = event.clientY;
    moved = false;
    pendingUV = null;
    pendingCoastDeg = null;
    pendingLobeLocal = null;
    dragTerrainIndex = -1;
    dragLobeIndex = -1;
    dragSpawnTeam = null;

    if (event.button === 1 || (event.button === 0 && event.altKey)) {
      dragMode = "orbit";
    } else if (event.button === 0 && currentSpec) {
      const worldPt = screenPointToWorld(scene, event.clientX - rect.left, event.clientY - rect.top);
      const selectedItem = selectedTerrainIndex >= 0 && selectedTerrainIndex < currentItems.length ? currentItems[selectedTerrainIndex] : null;
      const hitLobeIdx = !event.shiftKey && worldPt ? findIslandLobeIndexAtWorld(selectedItem, worldPt.x, worldPt.y) : -1;
      const spawnTeam = zonesVisible && worldPt ? findCustomSpawnTeamAtWorld(currentSpec, worldPt.x, worldPt.y) : null;
      const hitIdx = worldPt ? findTerrainIndexAtWorld(currentItems, worldPt.x, worldPt.y) : -1;

      if (hitLobeIdx >= 0 && selectedItem) {
        dragMode = "drag-lobe";
        dragTerrainIndex = selectedTerrainIndex;
        dragLobeIndex = hitLobeIdx;
        if (selectedLobeIndex !== hitLobeIdx) {
          selectedLobeIndex = hitLobeIdx;
          rebuildSelectionOnly();
        }
        callbacks.onSelectLobe?.(hitLobeIdx);
      } else if (spawnTeam) {
        dragMode = "drag-spawn";
        dragSpawnTeam = spawnTeam;
      } else if (hitIdx >= 0 && (hitIdx === selectedTerrainIndex || event.shiftKey)) {
        dragTerrainIndex = hitIdx;
        const placement = currentSpec.terrain[hitIdx];
        dragMode = placement?.attachTo ? "drag-coast" : "drag-uv";
        if (hitIdx !== selectedTerrainIndex) {
          callbacks.onSelectTerrain?.(hitIdx);
        }
      } else {
        dragMode = "pan";
      }
    } else {
      dragMode = "pan";
    }

    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // 忽略虚拟指针环境不支持 capture
    }
  };

  const onPointerMove = (event: PointerEvent) => {
    if (dragMode === "none" || event.pointerId !== pointerId) return;
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    if (!moved && Math.hypot(event.clientX - startX, event.clientY - startY) >= DRAG_DEADZONE_PX) {
      moved = true;
    }
    lastX = event.clientX;
    lastY = event.clientY;
    if (!moved) return;

    if (dragMode === "orbit") {
      targetYaw -= dx * 0.0048;
      targetPitch = clamp(targetPitch + dy * 0.0045, MIN_PITCH, MAX_PITCH);
      return;
    }

    if (dragMode === "drag-lobe" && dragTerrainIndex >= 0 && dragLobeIndex >= 0) {
      const rect = canvas.getBoundingClientRect();
      const worldPt = screenPointToWorld(scene, event.clientX - rect.left, event.clientY - rect.top);
      const item = currentItems[dragTerrainIndex];
      if (!worldPt || !item || item.kind !== "island") return;
      const localPt = worldToIslandLobeLocal(item, worldPt.x, worldPt.y);
      pendingLobeLocal = localPt;
      const lobes = resolveIslandLobes(item.seed ?? 0, item.lobes);
      const curLobe = lobes[dragLobeIndex] ?? { x: 0, y: 0, r: 0.65, peakHeight: 0.9 };
      const snappedWorld = islandLobeToWorld(item, { ...curLobe, x: localPt.x, y: localPt.y });
      clearDragPreview();
      dragPreviewNode = buildDragPreviewGizmo(scene, snappedWorld.x, snappedWorld.y, snappedWorld.radius, "#5cf2ff", { x: item.x, y: item.y });
      return;
    }

    if (dragMode === "drag-spawn" && dragSpawnTeam) {
      const rect = canvas.getBoundingClientRect();
      const worldPt = screenPointToWorld(scene, event.clientX - rect.left, event.clientY - rect.top);
      if (!worldPt) return;
      const sx = clamp(Math.round(worldPt.x / 20) * 20, 20, WORLD_W - 20);
      const sy = clamp(Math.round(worldPt.y / 20) * 20, 20, WORLD_H - 20);
      callbacks.onDragZoneSpawn?.(dragSpawnTeam, sx, sy);
      return;
    }

    if (dragMode === "drag-uv" && currentSpec && dragTerrainIndex >= 0) {
      const rect = canvas.getBoundingClientRect();
      const worldPt = screenPointToWorld(scene, event.clientX - rect.left, event.clientY - rect.top);
      const item = currentItems[dragTerrainIndex];
      if (!worldPt || !item) return;
      const snap = event.shiftKey ? 0.02 : 0.01;
      const u = clamp(Math.round(worldPt.x / WORLD_W / snap) * snap, 0.05, 0.95);
      const v = clamp(Math.round(worldPt.y / WORLD_H / snap) * snap, 0.05, 0.95);
      pendingUV = { u: Math.round(u * 100) / 100, v: Math.round(v * 100) / 100 };
      clearDragPreview();
      const radius = getTerrainSpec(item.kind).radius * (item.scale ?? 1);
      dragPreviewNode = buildDragPreviewGizmo(scene, pendingUV.u * WORLD_W, pendingUV.v * WORLD_H, radius, "#66f2b3");
      return;
    }

    if (dragMode === "drag-coast" && currentSpec && dragTerrainIndex >= 0) {
      const rect = canvas.getBoundingClientRect();
      const worldPt = screenPointToWorld(scene, event.clientX - rect.left, event.clientY - rect.top);
      const placement = currentSpec.terrain[dragTerrainIndex];
      if (!worldPt || !placement?.attachTo) return;
      const host = findHostIslandItem(currentSpec, currentItems, placement.attachTo);
      if (!host) return;
      const deg = Math.round((Math.atan2(worldPt.y - host.y, worldPt.x - host.x) * 180) / Math.PI);
      pendingCoastDeg = deg;

      // 实时用解析几何评估该极角是否合规，预览环绿/红反馈
      let previewX = worldPt.x;
      let previewY = worldPt.y;
      let valid = false;
      try {
        const testTerrain = currentSpec.terrain.map((t, i) => (i === dragTerrainIndex ? { ...t, coastAngleDeg: deg } : t));
        const testItems = createTerrainItems(WORLD_W, WORLD_H, testTerrain, currentSpec.defaultSeed);
        const testSy = testItems[dragTerrainIndex];
        if (testSy) {
          previewX = testSy.x;
          previewY = testSy.y;
          valid = checkShipyardPlacement(testSy, testItems).ok;
        }
      } catch {
        valid = false;
      }
      clearDragPreview();
      dragPreviewNode = buildDragPreviewGizmo(scene, previewX, previewY, 54, valid ? "#66f2b3" : "#ff6b6b", { x: host.x, y: host.y });
      return;
    }

    // 按当前焦距将屏幕像素增量换算到海面世界位移
    const worldPerPx = (2 * distance * Math.tan(camera.fov * 0.5)) / Math.max(1, canvas.clientHeight || 600);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const rightX = cosY;
    const rightY = -sinY;
    const forwardX = sinY;
    const forwardY = cosY;
    const stepX = -dx * worldPerPx;
    const stepY = dy * worldPerPx;
    targetFocusX = clamp(targetFocusX + rightX * stepX + forwardX * stepY, -WORLD_W * 0.65, WORLD_W * 0.65);
    targetFocusY = clamp(targetFocusY + rightY * stepX + forwardY * stepY, -WORLD_H * 0.65, WORLD_H * 0.65);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (dragMode === "none" || event.pointerId !== pointerId) return;
    const finishedMode = dragMode;
    const finishedIdx = dragTerrainIndex;
    const finishedLobeIdx = dragLobeIndex;
    const wasLeftClick = event.button === 0 && !moved && finishedMode === "pan";
    dragMode = "none";
    dragTerrainIndex = -1;
    dragLobeIndex = -1;
    dragSpawnTeam = null;
    pointerId = -1;
    clearDragPreview();
    try {
      canvas.releasePointerCapture(event.pointerId);
    } catch {
      // 忽略
    }
    if (finishedMode === "drag-lobe" && pendingLobeLocal && finishedIdx >= 0 && finishedLobeIdx >= 0) {
      callbacks.onDragIslandLobe?.(finishedIdx, finishedLobeIdx, pendingLobeLocal.x, pendingLobeLocal.y);
      pendingLobeLocal = null;
      return;
    }
    if (finishedMode === "drag-uv" && pendingUV && finishedIdx >= 0) {
      callbacks.onDragTerrainUV?.(finishedIdx, pendingUV.u, pendingUV.v);
      pendingUV = null;
      return;
    }
    if (finishedMode === "drag-coast" && pendingCoastDeg !== null && finishedIdx >= 0) {
      callbacks.onDragShipyardCoastAngle?.(finishedIdx, pendingCoastDeg);
      pendingCoastDeg = null;
      return;
    }
    if (wasLeftClick) {
      const rect = canvas.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const worldPt = screenPointToWorld(scene, px, py);
      if (worldPt) {
        const hitIdx = findTerrainIndexAtWorld(currentItems, worldPt.x, worldPt.y);
        callbacks.onSelectTerrain?.(hitIdx);
      }
    }
  };

  const onWheel = (event: WheelEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (pointerHitTester(event.clientX, event.clientY, rect)) return;
    event.preventDefault();
    const factor = event.deltaY > 0 ? 1.12 : 1 / 1.12;
    targetDistance = clamp(targetDistance * factor, MIN_DISTANCE, MAX_DISTANCE);
  };

  const onDblClick = (event: MouseEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (pointerHitTester(event.clientX, event.clientY, rect)) return;
    applyPreset("overview");
  };

  canvas.addEventListener("mousedown", preventMiddleMouseDefault);
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("dblclick", onDblClick);

  let elapsedSec = 0;
  let lastFrameMs = performance.now();
  const renderLoop = () => {
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameMs) * 0.001));
    lastFrameMs = now;
    elapsedSec += dt;

    const blend = 1 - Math.exp(-CAMERA_DAMPING * dt);
    focusX += (targetFocusX - focusX) * blend;
    focusY += (targetFocusY - focusY) * blend;
    yaw += (targetYaw - yaw) * blend;
    pitch += (targetPitch - pitch) * blend;
    distance += (targetDistance - distance) * blend;

    applyCameraImmediate();
    ocean.refresh(elapsedSec, focusY, focusX, yaw);
    terrainRender?.syncOcean(elapsedSec, ocean.kind);
    skyDome.refresh(elapsedSec, camera.position);
    scene.render();
  };

  applyCameraImmediate();
  engine.runRenderLoop(renderLoop);

  return {
    scene,
    engine,
    setSpec(spec: MapSpec, selIdx: number, mode: MapEditorRebuildMode = "full", selLobeIdx = 0) {
      currentSpec = spec;
      selectedTerrainIndex = selIdx;
      selectedLobeIndex = selLobeIdx;
      if (mode === "none") return;

      if (mode === "full" || mode === "terrain") {
        ensureTerrainRenderer(spec.styleId, mode === "full");
        try {
          currentItems = createTerrainItems(WORLD_W, WORLD_H, spec.terrain, spec.defaultSeed);
        } catch {
          currentItems = [];
        }
        terrainRender?.sync(currentItems);
      }
      rebuildGizmos();
    },
    setSelectedTerrain(index: number, selLobeIdx = 0) {
      if (selectedTerrainIndex === index && selectedLobeIndex === selLobeIdx) return;
      selectedTerrainIndex = index;
      selectedLobeIndex = selLobeIdx;
      rebuildSelectionOnly();
    },
    setSelectedLobe(lobeIndex: number) {
      if (selectedLobeIndex === lobeIndex) return;
      selectedLobeIndex = lobeIndex;
      rebuildSelectionOnly();
    },
    setCameraPreset(preset: MapEditorCameraPreset) {
      applyPreset(preset);
    },
    focusTerrain(index: number) {
      const item = currentItems[index];
      if (!item) return;
      const pt = worldToScene(item.x, item.y, 0);
      targetFocusX = pt.x;
      targetFocusY = pt.y;
      targetDistance = clamp(Math.max(820, getTerrainSpec(item.kind).radius * (item.scale ?? 1) * 4.5), MIN_DISTANCE, 2200);
    },
    setOceanVisible(visible: boolean) {
      oceanVisible = visible;
      syncTerrainVisibility();
    },
    setGridVisible(visible: boolean) {
      gridVisible = visible;
      syncTerrainVisibility();
    },
    setZonesVisible(visible: boolean) {
      zonesVisible = visible;
      syncTerrainVisibility();
    },
    setShipyardCheckVisible(visible: boolean) {
      shipyardCheckVisible = visible;
      syncTerrainVisibility();
    },
    setPointerHitTester(tester) {
      pointerHitTester = tester;
    },
    dispose() {
      engine.stopRenderLoop(renderLoop);
      canvas.removeEventListener("mousedown", preventMiddleMouseDefault);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("dblclick", onDblClick);
      disposeMapGizmoNode(gridNode);
      disposeMapGizmoNode(zonesNode);
      disposeMapGizmoNode(shipyardCheckNode);
      disposeMapGizmoNode(selectionNode);
      disposeMapGizmoNode(lobesNode);
      disposeMapGizmoNode(dragPreviewNode);
      gridNode = null;
      zonesNode = null;
      shipyardCheckNode = null;
      selectionNode = null;
      lobesNode = null;
      dragPreviewNode = null;
      terrainRender?.dispose();
      terrainRender = null;
      ocean.dispose();
      skyDome.dispose();
      disposeBase();
    },
  };
}
