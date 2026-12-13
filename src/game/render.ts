// Babylon.js 渲染层：把 2D 海战状态同步到「正交俯视」场景
// 相机固定在 -Z 方向俯视 XY 平面，世界单位与游戏像素坐标一一对应。
// 舰船仍是独立 Mesh；炮弹已用 thin instance 合批，粒子用 SolidParticleSystem。
import { Camera, Color3, MeshBuilder, StandardMaterial, type Engine, type FreeCamera, type Mesh, type Scene } from "@babylonjs/core";
import {
  createOceanSurface,
  createSkyDome,
  DEFAULT_SUN_AZIMUTH,
  DEFAULT_SUN_ELEVATION,
  getOceanKind,
  type OceanSurface,
  type SkyDome,
} from "../expanse";
import { createWeaponRender, getWeaponSpec, type WeaponRender } from "../weapons";
import { createTerrainRender, getTerrainField, type TerrainRender } from "../terrain";
import { getGameInstance } from "./Game";
import { attachPerfScene, detachPerfScene, recordRenderBreakdown, recordSceneStats } from "./perf";
import type { GameState } from "./types";
import type { Ship } from "../ship/ship";
import { H, W } from "./utils";
import type { ViewportSize } from "./viewport";
import { getCameraFocus, resetCameraFocus, setCameraFocus, updateCameraFocus } from "./camera-focus";
import { bindPointerInput, ShipSelection } from "./selection";
import { issueSelectionSail } from "./movement";
import { resetManualAim, updateManualAim } from "./manual-aim";
import { cancelTorpedoAim, getTorpedoAimPoint, getTorpedoAimShips, isTorpedoAiming, syncTorpedoAim } from "./torpedo-aim";
import type { RestrictAreaImpl } from "./RestrictAreaImpl";
import {
  applyZoomToCamera,
  createBabylonScene,
  elevateOverviewCamera,
  getCameraHeading,
  getShipCameraTarget,
  getViewHeight,
  INTRO_ZOOM_DURATION_SEC,
  isShipFreeLook,
  resetCameraViewState,
  setCameraBaseSize,
  setShipCameraTarget,
  updateCameraEffect,
  updateCameraViewMode,
} from "../babylon";
import { emitWake } from "./fx";
import { createParticleFx, type ParticleFx } from "./particle-fx";
import { createShipHudLayer, type ShipHudLayer } from "../ship/hud";
import { createShipVisual, disposeShipVisual, type ShipVisual, RG_SHIP, syncShipVisual } from "../ship/render-visual";
import { createPortHudLayer, type PortHudLayer, type PortVisual } from "./port-hud";
import { createPortBuildVisual, type PortBuildVisual } from "./port-build-visual";
import type { Port } from "./port";

// 渲染分组（Babylon 最多 4 组 0..3），组间自动清深度，按组顺序层叠：
// 0 = 海面；1 = 地物 + 舰船/选中圈/炮塔/弹药/水面特效/导航线/限制区；2 = 空中粒子（爆炸/烟雾/炮口焰）。
// 世界 Z 只表示真实 3D 高度（地形）和必要的共面深度偏移，不再当图层序号。
const RG_WATER = 0;
const RG_FX = 2;
// 尾流发射速度门槛（px/s）：低于此速度不发尾流，避免原地转圈刷粒子
const WAKE_MIN_SPEED = 6;
// 尾流从船尾外侧的偏移距离，避免与船体贴图重叠
const WAKE_TAIL_OFFSET = 14;
// 尾流按航迹距离发射（世界单位）：船每走这么远才发一次，而不是每帧都发。
// 帧率无关，高刷屏不会成倍增加粒子；密度仍足够让泡沫带连续。
const WAKE_EMIT_SPACING = 5;
// 每艘船上一次发射尾迹时的位置，用于按距离节流
const wakeTrailPoints = new WeakMap<Ship, { x: number; y: number }>();

// 场景资源
let engine: Engine | null = null;
let scene: Scene | null = null;

// 粒子表现（SolidParticleSystem：所有粒子共用一个 Mesh + 一份材质）
let particleFx: ParticleFx | null = null;
// 海面（海浪贴图 + 材质 + 平面），具体绘制在 src/expanse/ocean.ts
let oceanSurface: OceanSurface | null = null;
// 天空穹顶（透视 / 舰船视角下显示天蓝、太阳与云层，正交俯视下自动关闭）
let skyDome: SkyDome | null = null;
// 地物（岛屿 / 礁石 / 建筑），具体实现见 src/terrain
let terrainRender: TerrainRender | null = null;
// 舰船头顶 HUD：单个全屏 Babylon GUI 层，所有舰船共用
let shipHudLayer: ShipHudLayer | null = null;
// 港口悬停 HUD（血条 + 造船进度条，默认隐藏）
let portHudLayer: PortHudLayer | null = null;
// 弹药渲染（贴图 / Mesh 池 / 弹道），具体实现在 src/weapons/render.ts
let weaponRender: WeaponRender | null = null;

// 当前对局的选择状态（主游戏 / playground 共用同一套选择逻辑）
let shipSelection: ShipSelection | null = null;
// 场景级指针输入的解绑函数
let unbindPointer: (() => void) | null = null;
const torpedoAimBands: { band: Mesh; mat: StandardMaterial }[] = [];
let lastCrosshairCursorActive = false;

const TORP_GUIDE_WIDTH = 18;
const TORP_GUIDE_HEIGHT = 4.5;
const TORP_GUIDE_Z = -TORP_GUIDE_HEIGHT * 0.5 - 0.02;
const TORP_GUIDE_STEP = 8;
const TORP_READY_EPSILON = 0.05;

function computeTorpedoGuideLength(startX: number, startY: number, angle: number, maxRange: number, radius: number): number {
  const field = getTerrainField();
  if (!field) return maxRange;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  for (let d = TORP_GUIDE_STEP; d <= maxRange; d += TORP_GUIDE_STEP) {
    const px = startX + cos * d;
    const py = startY + sin * d;
    if (field.isBlockedCircle(px, py, radius)) {
      let lo = Math.max(0, d - TORP_GUIDE_STEP);
      let hi = d;
      for (let k = 0; k < 4; k++) {
        const mid = (lo + hi) * 0.5;
        if (field.isBlockedCircle(startX + cos * mid, startY + sin * mid, radius)) {
          hi = mid;
        } else {
          lo = mid;
        }
      }
      return lo;
    }
  }
  return maxRange;
}

function getOrCreateTorpedoGuideBand(targetScene: Scene, index: number): { band: Mesh; mat: StandardMaterial } {
  if (index < torpedoAimBands.length) return torpedoAimBands[index];

  const mat = new StandardMaterial(`torpedoAimGuideMat_${index}`, targetScene);
  mat.disableLighting = false;
  mat.backFaceCulling = false;
  mat.specularColor = Color3.Black();

  const band = MeshBuilder.CreateBox(`torpedoAimGuideBox_${index}`, { width: 1, height: 1, depth: 1 }, targetScene);
  band.material = mat;
  band.renderingGroupId = RG_SHIP;
  band.alphaIndex = -10;
  band.isPickable = false;
  band.alwaysSelectAsActiveMesh = true;

  const entry = { band, mat };
  torpedoAimBands.push(entry);
  return entry;
}

function updateTorpedoAimGuides(targetScene: Scene): void {
  const aim = isTorpedoAiming() ? getTorpedoAimPoint() : null;
  const ships = aim ? getTorpedoAimShips() : [];
  const torpSpec = getWeaponSpec("torp");

  let activeCount = 0;
  if (aim) {
    for (const ship of ships) {
      if (!ship.alive) continue;
      const dx = aim.x - ship.x;
      const dy = aim.y - ship.y;
      const dist = Math.hypot(dx, dy);
      const angle = dist > 1 ? Math.atan2(dy, dx) : ship.angle;
      const length = computeTorpedoGuideLength(ship.x, ship.y, angle, torpSpec.range, torpSpec.radius);
      if (length <= 1) continue;

      const { band, mat } = getOrCreateTorpedoGuideBand(targetScene, activeCount);
      activeCount += 1;

      const cd = Math.max(0, ship.torpCD);
      let r = 0.22;
      let g = 0.88;
      let b = 0.48;
      if (cd <= TORP_READY_EPSILON) {
        mat.alpha = 0.34;
      } else {
        const progress = Math.max(0, Math.min(1, 1 - cd / torpSpec.cooldownMax));
        // 冷却中：从灰白 (0.76, 0.79, 0.82) 随 CD 进度渐变为很浅的绿 (0.62, 0.90, 0.72)
        r = 0.76 + (0.62 - 0.76) * progress;
        g = 0.79 + (0.9 - 0.79) * progress;
        b = 0.82 + (0.72 - 0.82) * progress;
        mat.alpha = 0.24;
      }
      mat.emissiveColor.set(r * 0.55, g * 0.55, b * 0.55);
      mat.diffuseColor.set(r * 0.65, g * 0.65, b * 0.65);

      const midDist = length * 0.5;
      const centerX = ship.x + Math.cos(angle) * midDist - W / 2;
      const centerY = H / 2 - (ship.y + Math.sin(angle) * midDist);
      band.position.set(centerX, centerY, TORP_GUIDE_Z);
      band.rotation.z = -angle;
      band.scaling.set(length, TORP_GUIDE_WIDTH, TORP_GUIDE_HEIGHT);
      band.setEnabled(true);
    }
  }

  for (let i = activeCount; i < torpedoAimBands.length; i++) {
    torpedoAimBands[i].band.setEnabled(false);
  }
}

export function getShipSelection(): ShipSelection | null {
  return shipSelection;
}

/** 重开一局时清空仍在飞的粒子与残留鱼雷尾迹 */
export function clearParticles(): void {
  particleFx?.clear();
  weaponRender?.clear();
}

// 右键：让当前选中的舰船驶向落点
function moveSelection(x: number, y: number): void {
  if (shipSelection) issueSelectionSail(shipSelection.list, x, y);
}

// 每艘舰船对应的可视对象（reset 会重建舰船，故按对象身份做增删）
const shipVisuals = new Map<Ship, ShipVisual>();
// 每个港口对应的悬停拾取盒与 HUD
const portVisuals = new Map<Port, PortVisual>();
// 每个港口船坞内的阶段性造船预览船体
const portBuildVisuals = new Map<Port, PortBuildVisual>();
// 行动限制区域：按阵营分别定义，在画船前验证位置并画虚线框
let restrictAreas: RestrictAreaImpl[] | null = null;
// 限制区验证错误信息（由 BattleCanvas 读取并弹 modal）
let restrictError: string | null = null;

export function getRestrictError(): string | null {
  return restrictError;
}

function createWater() {
  const kind = getOceanKind();
  skyDome = createSkyDome({
    scene: scene!,
    kind,
    azimuthDeg: DEFAULT_SUN_AZIMUTH,
    elevationDeg: DEFAULT_SUN_ELEVATION,
    renderingGroupId: RG_WATER,
  });
  oceanSurface = createOceanSurface({
    scene: scene!,
    kind,
    worldWidth: W,
    worldHeight: H,
    viewHeight: getViewHeight(),
    // 海面法线与高光均由片元着色器解析计算，顶点仅负责缓和涌浪起伏；
    // 按 16:9 地图比例使用 64x36 细分即可平滑表现起伏，大幅降低顶点与光栅化开销
    segmentsX: 64,
    segmentsY: 36,
    renderingGroupId: RG_WATER,
  });
  oceanSurface.setLight(DEFAULT_SUN_AZIMUTH, DEFAULT_SUN_ELEVATION);
}

function createTerrain() {
  // 地物数据由 Game.ts 在 initializeGame() 时建好（摆船要用它避开岛礁），
  // 这里只把同一份数据画出来，避免两处各建一份、对不上。
  const field = getTerrainField();
  if (!field) return;
  terrainRender = createTerrainRender({ scene: scene!, style: field.style, renderingGroupId: RG_SHIP });
  terrainRender.sync(field.items);
}

function syncShips(game: GameState) {
  const hudLayer = shipHudLayer;
  if (!hudLayer) return;

  // 死亡或重开后被替换的舰船不再保留在选择列表里
  shipSelection?.retain(game.ships);
  const followedShip = getShipCameraTarget();

  const seen = new Set<Ship>();
  for (const ship of game.ships) {
    seen.add(ship);
    let visual = shipVisuals.get(ship);
    if (!visual) {
      // 先验证船位置是否在限制区内、是否落在地物上（在画船之前），不在则拒绝画并记录错误供 modal 显示；
      // 然后把限制区绑定到船上（ship.bounds，供移动 / 碰撞实时读取 X/Y 边界）
      const area = restrictAreas?.find((a) => a.team === ship.team);
      const err = area?.validate(ship);
      if (err) {
        restrictError = err;
        continue;
      }
      area?.attach(ship);

      visual = createShipVisual(ship, scene!, hudLayer, 1);
      shipVisuals.set(ship, visual);
    }

    // 单船视觉同步（位置/朝向/选中圈/导航线/闪白/炮塔/HUD）统一由 render-visual 提供
    const selected = shipSelection?.has(ship) ?? false;
    const pinStateBubble = (selected && shipSelection?.count === 1) || (shipSelection?.isHovered(ship) ?? false);
    syncShipVisual(ship, visual, selected, scene!, pinStateBubble);
    // 舰船视角下隐藏当前跟随舰船自身的头顶 HUD，避免贴近镜头遮挡视野
    if (ship === followedShip) visual.hud.setVisible(false);
  }

  for (const [ship, visual] of shipVisuals) {
    if (seen.has(ship)) continue;
    disposeShipVisual(visual);
    shipVisuals.delete(ship);
  }
}

function syncPorts(game: GameState) {
  terrainRender?.syncPorts(game.ports);
  const hudLayer = portHudLayer;
  if (!hudLayer) return;

  const seen = new Set<Port>();
  for (const port of game.ports) {
    seen.add(port);
    let visual = portVisuals.get(port);
    if (!visual) {
      visual = hudLayer.create(port);
      portVisuals.set(port, visual);
    }
    const hovered = shipSelection?.isPortHovered(port) ?? false;
    visual.sync(port, hovered);

    let buildVisual = portBuildVisuals.get(port);
    if (!buildVisual && scene) {
      buildVisual = createPortBuildVisual(port, scene);
      portBuildVisuals.set(port, buildVisual);
    }
    buildVisual?.sync(port);
  }

  for (const [port, visual] of portVisuals) {
    if (seen.has(port)) continue;
    visual.dispose();
    portVisuals.delete(port);
  }
  for (const [port, buildVisual] of portBuildVisuals) {
    if (seen.has(port)) continue;
    buildVisual.dispose();
    portBuildVisuals.delete(port);
  }
}

export function disposeRender() {
  resetManualAim();
  restrictError = null;
  lastCrosshairCursorActive = false;
  for (const { band, mat } of torpedoAimBands) {
    band.dispose();
    mat.dispose();
  }
  torpedoAimBands.length = 0;
  shipVisuals.clear();
  portVisuals.clear();
  portBuildVisuals.clear();
  detachPerfScene();
  unbindPointer?.();
  unbindPointer = null;
  shipSelection = null;
  particleFx?.dispose();
  particleFx = null;
  shipHudLayer?.dispose();
  shipHudLayer = null;
  portHudLayer?.dispose();
  portHudLayer = null;
  oceanSurface?.dispose();
  oceanSurface = null;
  skyDome?.dispose();
  skyDome = null;
  terrainRender?.dispose();
  terrainRender = null;
  weaponRender?.dispose();
  weaponRender = null;
  // 限制区由 Game 持有并在下一局初始化时销毁；这里只清掉虚线框引用，
  // 避免场景销毁后仍留下已释放的 LinesMesh。
  if (restrictAreas) {
    for (const area of restrictAreas) area.cancel();
    restrictAreas = null;
  }
  if (engine) {
    engine.dispose();
    engine = null;
  }
  scene = null;
}

function getRedIntroFocusTarget(): { x: number; y: number } | undefined {
  const game = getGameInstance();
  if (!game) return undefined;
  const redPort = game.ports.find((port) => port.team === "red");
  if (redPort) return { x: redPort.x, y: redPort.y };

  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (const ship of game.ships) {
    if (!ship.alive || ship.team !== "red") continue;
    sumX += ship.x;
    sumY += ship.y;
    count += 1;
  }
  return count > 0 ? { x: sumX / count, y: sumY / count } : undefined;
}

export interface InitRenderOptions {
  /** 是否开启 WebGL MSAA */
  antialias?: boolean;
  /** 重建渲染器（如切换 MSAA）时保留当前相机焦点、缩放与视角模式 */
  preserveCamera?: boolean;
}

export function initRender(
  canvas: HTMLCanvasElement,
  areas: readonly RestrictAreaImpl[],
  viewport: ViewportSize,
  options?: InitRenderOptions,
): Engine {
  disposeRender();
  const babylon = createBabylonScene({
    canvas,
    clearColor: [0.04, 0.17, 0.27, 1],
    width: viewport.width,
    height: viewport.height,
    antialias: options?.antialias,
    autoResize: false,
  });
  engine = babylon.engine;
  scene = babylon.scene;

  const selection = new ShipSelection();
  shipSelection = selection;

  // 新开对局重置相机到地图中心；仅切换 MSAA 重建上下文时保留当前视角
  if (options?.preserveCamera) {
    const activeCamera = scene.activeCamera as FreeCamera | null;
    if (activeCamera) {
      applyZoomToCamera(activeCamera);
      const focus = getCameraFocus();
      updateCameraViewMode(activeCamera, focus.x, focus.y);
    }
  } else {
    cancelTorpedoAim();
    resetCameraViewState();
    resetCameraFocus(getRedIntroFocusTarget(), INTRO_ZOOM_DURATION_SEC);
    const activeCamera = scene.activeCamera as FreeCamera | null;
    if (activeCamera) applyZoomToCamera(activeCamera);
  }

  // 场景级指针状态机：选择 / 右键移动 / hover；只绑定一次，不随舰船数量增长
  unbindPointer = bindPointerInput(scene, selection, { onMove: moveSelection });

  shipHudLayer = createShipHudLayer(scene, viewport.width);
  portHudLayer = createPortHudLayer(scene, viewport.width);
  createWater();
  createTerrain();

  // 限制区由 Game 按当前地图创建；渲染层只负责画框。
  // 先在画船前准备好，开局的越界检查才能读到同一批边界。
  restrictAreas = [...areas];
  for (const area of restrictAreas) area.draw(scene);

  weaponRender = createWeaponRender({
    scene,
    worldWidth: W,
    worldHeight: H,
    renderingGroupId: RG_SHIP,
  });
  particleFx = createParticleFx(scene, RG_FX);
  attachPerfScene(scene);
  return engine;
}

/** 可用空间变化后同步相机、HUD、海面与 backbuffer；未初始化时只更新基准尺寸。 */
export function resizeRender(width: number, height: number): void {
  setCameraBaseSize(width, height);

  // 视口变化后把焦点重新夹回地图范围（地图视角边缘不会露出海面外）
  const focus = getCameraFocus();
  setCameraFocus(focus.x, focus.y);

  const camera = scene?.activeCamera as FreeCamera | null;
  if (camera) applyZoomToCamera(camera);

  shipHudLayer?.setViewportWidth(width);
  portHudLayer?.setViewportWidth(width);
  oceanSurface?.setViewHeight(getViewHeight());
  engine?.resize();
}

export function renderGame(game: GameState, dt = 1 / 60) {
  if (!scene) return;
  const syncStart = performance.now();
  // 限制区虚线缓慢流动：只改顶点缓冲，不重建网格
  for (const area of restrictAreas ?? []) area.update(dt);
  // 舰船视角：跟随目标存活时保持焦点同步；目标沉没后切换为自动俯视并抬高视角
  const activeCamera = scene.activeCamera as FreeCamera | null;
  const shipTarget = getShipCameraTarget();
  if (shipTarget) {
    if (!game.ships.includes(shipTarget as Ship)) {
      setShipCameraTarget(null);
    } else if (shipTarget.alive) {
      setCameraFocus(shipTarget.x, shipTarget.y);
    } else {
      setCameraFocus(shipTarget.x, shipTarget.y, 2);
      elevateOverviewCamera();
      if (activeCamera) applyZoomToCamera(activeCamera);
      oceanSurface?.setViewHeight(getViewHeight());
    }
  }
  const activeShipTarget = getShipCameraTarget() as Ship | null;
  if (game.over) {
    cancelTorpedoAim();
  } else {
    syncTorpedoAim(activeShipTarget ? [activeShipTarget] : (shipSelection?.list ?? []));
  }
  const cursorActive = Boolean((activeShipTarget && activeShipTarget.alive && !isShipFreeLook()) || isTorpedoAiming());
  if (cursorActive !== lastCrosshairCursorActive) {
    lastCrosshairCursorActive = cursorActive;
    scene.defaultCursor = cursorActive ? "crosshair" : "default";
    scene.hoverCursor = cursorActive ? "crosshair" : "default";
  }
  updateTorpedoAimGuides(scene);
  // 大地图视口：跟随选中舰队或交战双方质心；minimap 跳转后短暂保持手动视角
  updateCameraFocus(scene, game.ships, shipSelection?.list ?? [], dt);
  // 镜头模式（正交 / 自动俯视 / 舰船视角）与轻微倾斜摆动；放在焦点更新之后
  const focus = getCameraFocus();
  updateCameraViewMode(activeCamera, focus.x, focus.y, dt);
  oceanSurface?.setViewHeight(getViewHeight());
  updateCameraEffect(activeCamera, game.time);
  // E 模式手动瞄准：鼠标射线落点 → 炮塔追随；摄像机更新后再取射线才准确
  updateManualAim(scene, !game.over);
  // 海域以 src/expanse/ocean-state.ts 的状态为准，状态变化后自动切换
  const tOcean0 = performance.now();
  const kind = getOceanKind();
  if (oceanSurface && oceanSurface.kind !== kind) {
    oceanSurface.setKind(kind);
    skyDome?.setSeaKind(kind);
  }
  const currentFocus = getCameraFocus();
  oceanSurface?.refresh(game.time, H / 2 - currentFocus.y, currentFocus.x - W / 2, getCameraHeading());
  if (skyDome) {
    const showSky = activeCamera?.mode === Camera.PERSPECTIVE_CAMERA;
    skyDome.setEnabled(showSky);
    if (showSky && activeCamera) skyDome.refresh(game.time, activeCamera.position);
  }
  const oceanMs = performance.now() - tOcean0;

  const tShips0 = performance.now();
  syncShips(game);
  syncPorts(game);
  // 船尾迹：存活且航速超过门槛的船，每走 WAKE_EMIT_SPACING 世界单位才在船尾发一次粒子。
  // 沉船 / 停船后清掉记录，屏上残留粒子按各自生命自然淡出，稳定消失、无残留。
  for (const ship of game.ships) {
    if (!ship.alive) {
      wakeTrailPoints.delete(ship);
      continue;
    }
    const speed = Math.hypot(ship.vx, ship.vy);
    if (speed < WAKE_MIN_SPEED) {
      wakeTrailPoints.delete(ship);
      continue;
    }
    const last = wakeTrailPoints.get(ship);
    if (last && Math.hypot(ship.x - last.x, ship.y - last.y) < WAKE_EMIT_SPACING) continue;
    wakeTrailPoints.set(ship, { x: ship.x, y: ship.y });
    const tailX = ship.x - Math.cos(ship.angle) * (ship.len / 2 + WAKE_TAIL_OFFSET);
    const tailY = ship.y - Math.sin(ship.angle) * (ship.len / 2 + WAKE_TAIL_OFFSET);
    emitWake(tailX, tailY, ship.angle, speed);
  }
  const shipsMs = performance.now() - tShips0;

  const tFx0 = performance.now();
  weaponRender?.sync(game.projectiles, dt);
  particleFx?.sync(dt);
  const weaponsFxMs = performance.now() - tFx0;
  const renderSyncMs = performance.now() - syncStart;

  const bjsStart = performance.now();
  scene.render();
  const bjsRenderMs = performance.now() - bjsStart;

  recordRenderBreakdown(oceanMs, shipsMs, weaponsFxMs, renderSyncMs, bjsRenderMs);
  recordSceneStats(scene.getActiveMeshes().length, scene.getTotalVertices());
}
