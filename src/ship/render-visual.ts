// 舰船可视对象的创建：主游戏与 playground 共用同一套，避免重复实现。
// 选择/输入由 game/selection.ts 的 bindPointerInput 统一处理；此处只负责 Mesh / 贴图 / 选中圈的创建。
import {
  Color3,
  DynamicTexture,
  LinesMesh,
  MeshBuilder,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexBuffer,
  VertexData,
  type Mesh,
  type Scene,
} from "@babylonjs/core";
import { MAIN_TURRET_BARREL, MAIN_TURRET_RADIUS, paintHull } from "../game/textures";
import { createSelectionRing, type SelectionRing } from "../game/selection";
import { P } from "../game/utils";
import { createPlane, createSpriteMaterial, toCanvas2D, worldToScene } from "../babylon";
import { getWeaponSpec } from "../weapons/spec";
import { paintTurretBarrel, paintTurretHouse, type TurretVariant } from "../weapons";
import { getShipClassSpec, turretRestAngle } from "./ship-class";
import type { ShipHud, ShipHudLayer } from "./hud";
import type { Ship } from "./ship";

// 渲染分组：海面在最底层，选中圈 / 舰船 / 炮塔同组，靠 alphaIndex 排序，HUD 再叠加
export const RG_SHIP = 1;
export const RG_HUD = 2;

// 舰船贴图放大倍率（矢量绘制，放大后更清晰）
export const SHIP_TEX_SCALE = 2;

// 同组内的透明排序：圈(0) → 舰体(1) → 炮塔(2)。图层顺序由 alphaIndex 决定，不再用世界 Z 当图层。
const SHIP_ALPHA_INDEX = 1;
const TURRET_ALPHA_INDEX = 2;

// 满后坐时炮塔沿炮管方向后退的世界距离（shipSize = 1 时）
const TURRET_KICK = 3.2;
// 炮塔贴图四周留白（世界单位，shipSize = 1 时），保证旋转时炮口/炮尾不被裁掉
const TURRET_PAD = 4;

// 导航虚线颜色（LinesMesh 原生 color/alpha，不需要单独材质）
const NAV_LINE_COLOR = Color3.FromHexString("#4ade80");
const NAV_LINE_ALPHA = 0.6;
const NAV_DASH_COUNT = 24;
const NAV_DASH_RATIO = 0.55;

interface SceneVisualCache {
  hullTextures: Map<string, DynamicTexture>;
  turretTextures: Map<string, DynamicTexture>;
  rangeArcFillMaterial: StandardMaterial | null;
}

const sceneVisualCaches = new WeakMap<Scene, SceneVisualCache>();

function getSceneCache(scene: Scene): SceneVisualCache {
  const existing = sceneVisualCaches.get(scene);
  if (existing) return existing;
  const cache: SceneVisualCache = {
    hullTextures: new Map(),
    turretTextures: new Map(),
    rangeArcFillMaterial: null,
  };
  sceneVisualCaches.set(scene, cache);
  scene.onDisposeObservable.addOnce(() => {
    sceneVisualCaches.delete(scene);
  });
  return cache;
}

function getSharedHullTexture(scene: Scene, ship: Ship, scale: number): DynamicTexture {
  const cache = getSceneCache(scene);
  const key = `${ship.shipClass}:${ship.len}:${ship.wid}:${ship.light}:${ship.dark}:${scale}`;
  const existing = cache.hullTextures.get(key);
  if (existing) return existing;

  const texture = new DynamicTexture(
    `shipTexture_${ship.shipClass}_${ship.team}`,
    { width: ship.len * scale, height: ship.wid * scale },
    scene,
    true,
  );
  paintHull(toCanvas2D(texture), ship, scale);
  texture.update();
  cache.hullTextures.set(key, texture);
  return texture;
}

function getSharedTurretPartTexture(
  scene: Scene,
  ship: Ship,
  shipSize: number,
  turretTexSize: number,
  pxPerWorld: number,
  variant: TurretVariant,
  part: "house" | "barrel",
): DynamicTexture {
  const cache = getSceneCache(scene);
  const key =
    part === "barrel" ? `barrel:${shipSize}:${turretTexSize}:${variant}` : `house:${ship.light}:${ship.dark}:${shipSize}:${turretTexSize}:${variant}`;
  const existing = cache.turretTextures.get(key);
  if (existing) return existing;

  const texture = new DynamicTexture(`shipTurret_${part}_${variant}_${turretTexSize}`, { width: turretTexSize, height: turretTexSize }, scene, true);
  const ctx = toCanvas2D(texture);
  const radius = MAIN_TURRET_RADIUS * shipSize * pxPerWorld;
  const barrelLen = MAIN_TURRET_BARREL * shipSize * pxPerWorld;
  if (part === "barrel") {
    paintTurretBarrel(ctx, turretTexSize / 2, turretTexSize / 2, 0, radius, barrelLen, 0, variant);
  } else {
    paintTurretHouse(ctx, turretTexSize / 2, turretTexSize / 2, 0, radius, ship.light, ship.dark, variant);
  }
  texture.update();
  cache.turretTextures.set(key, texture);
  return texture;
}

function getRangeArcFillMaterial(scene: Scene): StandardMaterial {
  const cache = getSceneCache(scene);
  if (cache.rangeArcFillMaterial) return cache.rangeArcFillMaterial;
  const fillMat = new StandardMaterial("rangeArcFillMat", scene);
  fillMat.diffuseColor = Color3.FromHexString("#ff6b6b");
  fillMat.emissiveColor = Color3.FromHexString("#ff6b6b");
  fillMat.alpha = 0.06;
  fillMat.disableDepthWrite = true;
  cache.rangeArcFillMaterial = fillMat;
  return fillMat;
}

// 单个炮塔：pivot 负责转向，houseMesh 固定炮座不动，barrelMesh 仅负责炮管后坐
export interface TurretVisual {
  pivot: TransformNode;
  houseMesh: Mesh;
  barrelMesh: Mesh;
  /** 相对主炮塔的缩放，后坐位移也按它换算 */
  scale: number;
  /** 非交战状态下炮管相对舰体的停靠角度 */
  restAngle: number;
}

// 每艘舰船对应的可视对象
export interface ShipVisual {
  mesh: Mesh;
  material: StandardMaterial;
  texture: DynamicTexture;
  hud: ShipHud;
  ring: SelectionRing;
  line: LinesMesh | null;
  linePositions: Float32Array | null;
  turrets: TurretVisual[];
  turretMaterials: StandardMaterial[];
  shipSize: number;
  /** 每门炮的射程扇形（选中时显示，1秒可转角度）：fill 是填充区域，edge 是合并后的边缘线 */
  rangeArcs: { fill: Mesh; edge: LinesMesh }[];
}

// 创建一门炮塔：pivot 挂在舰体上负责转向，炮座与炮管分别作为子平面
function createTurret(
  name: string,
  hull: Mesh,
  scene: Scene,
  x: number,
  scale: number,
  size: number,
  houseMaterial: StandardMaterial,
  barrelMaterial: StandardMaterial,
  variant: TurretVariant,
  restAngle = 0,
): TurretVisual {
  const pivot = new TransformNode(`turretPivot_${name}`, scene);
  pivot.parent = hull;
  pivot.position.x = x;
  pivot.rotation.z = restAngle;

  const houseMesh = createPlane(`turretHouse_${name}`, size, size, scene, RG_SHIP);
  houseMesh.material = houseMaterial;
  houseMesh.parent = pivot;
  houseMesh.scaling.setAll(scale);

  const barrelMesh = createPlane(`turretBarrel_${name}`, size, size, scene, RG_SHIP);
  barrelMesh.material = barrelMaterial;
  barrelMesh.parent = pivot;
  barrelMesh.scaling.setAll(scale);

  // 重炮/双联炮管从装甲炮盾槽内伸出，后坐时缩回炮室下层；轻炮敞开防盾炮尾置于上层
  if (variant === "light") {
    houseMesh.alphaIndex = TURRET_ALPHA_INDEX;
    barrelMesh.alphaIndex = TURRET_ALPHA_INDEX + 1;
  } else {
    barrelMesh.alphaIndex = TURRET_ALPHA_INDEX;
    houseMesh.alphaIndex = TURRET_ALPHA_INDEX + 1;
  }

  return { pivot, houseMesh, barrelMesh, scale, restAngle };
}

// 创建单门炮的射程扇形：以 (0,0) 为中心、局部 +X 为基准方向，从 -turnRate 到 +turnRate 的扇形区域。
// fill 是极其透明的浅红扇形面积，edges 是淡红色的边缘弧线与半径线。
// 创建后由调用方通过 position / rotation.z 把它放到炮塔世界坐标并朝向当前 aimAngle。
function createRangeArc(
  name: string,
  scene: Scene,
  range: number,
  turnRate: number,
): {
  fill: Mesh;
  edge: LinesMesh;
} {
  const inner = 6;
  const outer = range;
  const segments = 36;
  const innerArc: Vector3[] = [];
  const outerArc: Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const a = -turnRate + turnRate * 2 * t;
    const cx = Math.cos(a);
    const cy = Math.sin(a);
    innerArc.push(new Vector3(cx * inner, cy * inner, 0));
    outerArc.push(new Vector3(cx * outer, cy * outer, 0));
  }

  // 扇形填充区域：inner -> outer 的环带 Ribbon，共用材质
  const fill = MeshBuilder.CreateRibbon(`rangeArcFill_${name}`, { pathArray: [innerArc, outerArc] }, scene);
  fill.material = getRangeArcFillMaterial(scene);
  fill.renderingGroupId = RG_SHIP;
  fill.isPickable = false;
  fill.alphaIndex = TURRET_ALPHA_INDEX;

  // 边缘：将内外弧线与两条半径线合并为单次绘制的 LineSystem
  const startA = -turnRate;
  const endA = turnRate;
  const scx = Math.cos(startA);
  const scy = Math.sin(startA);
  const ecx = Math.cos(endA);
  const ecy = Math.sin(endA);

  const edge = MeshBuilder.CreateLineSystem(
    `rangeArcEdge_${name}`,
    {
      lines: [
        innerArc,
        outerArc,
        [Vector3.Zero(), new Vector3(scx * inner, scy * inner, 0), new Vector3(scx * outer, scy * outer, 0)],
        [Vector3.Zero(), new Vector3(ecx * inner, ecy * inner, 0), new Vector3(ecx * outer, ecy * outer, 0)],
      ],
    },
    scene,
  );
  edge.color = Color3.FromHexString("#ff6b6b");
  edge.alpha = 0.35;
  edge.renderingGroupId = RG_SHIP;
  edge.isPickable = false;

  return { fill, edge };
}

/**
 * 创建舰船本体 + 头顶 HUD + 选中圈 + 可转动炮塔
 * 贴图复用游戏内同一套绘制函数
 * shipSize 缩放舰船与 HUD 尺寸，默认 1
 * 注意：限制区虚线不在此处创建，应在画船前由 RestrictArea 统一画出。
 * 若舰船位置超出其限制区，由 RestrictArea.validate 在画前抛错拒绝画。
 */
export function createShipVisual(ship: Ship, scene: Scene, hudLayer: ShipHudLayer, shipSize = 1): ShipVisual {
  // 贴图分辨率随 shipSize 放大，矢量绘制放大后更清晰
  const scale = SHIP_TEX_SCALE * shipSize;

  // 舰体贴图按舰级 + 阵营共享（不再每艘船重复绘制与上传纹理）
  const texture = getSharedHullTexture(scene, ship, scale);

  // 舰船本体网格
  const mesh = createPlane(`ship_${ship.name}`, ship.len * shipSize, ship.wid * shipSize, scene, RG_SHIP);
  mesh.material = createSpriteMaterial(`shipMaterial_${ship.name}`, texture, scene);
  mesh.position.copyFrom(worldToScene(ship.x, ship.y));
  mesh.metadata = ship;
  mesh.isPickable = true;
  mesh.alphaIndex = SHIP_ALPHA_INDEX;

  // 碰撞不在这里：game/collision.ts 用 2D 胶囊 vs 地形圆，和渲染完全解耦。

  // 头顶 HUD：Babylon GUI 控件，随 mesh 投影跟随，不再生成贴图平面
  const hud = hudLayer.create(ship, mesh, shipSize);

  // 选中圈：与舰船同组（RG_SHIP）。海面在 group 0，波峰位移到 -Z 也只影响 group 0；
  // 组间会清深度缓冲，所以圈不会被波峰"擦掉"。组内顺序由 alphaIndex 决定（圈 0 → 舰体 1 → 炮塔 2）。
  const ring = createSelectionRing(scene, ship, RG_SHIP);
  ring.mesh.position.copyFrom(worldToScene(ship.x, ship.y));

  // ===== 炮塔：按样式缓存炮座与炮管贴图，转动时只改变换，后坐时只动炮管不动炮座 =====
  const turretWorldSize = (MAIN_TURRET_BARREL + TURRET_PAD) * 2 * shipSize;
  const turretTexSize = Math.max(1, Math.round(turretWorldSize * SHIP_TEX_SCALE));
  const pxPerWorld = turretTexSize / turretWorldSize;
  const turretMaterialByKey = new Map<string, StandardMaterial>();

  const getTurretPartMaterial = (variant: TurretVariant, part: "house" | "barrel"): StandardMaterial => {
    const key = `${variant}:${part}`;
    const existing = turretMaterialByKey.get(key);
    if (existing) return existing;
    const tex = getSharedTurretPartTexture(scene, ship, shipSize, turretTexSize, pxPerWorld, variant, part);
    const mat = createSpriteMaterial(`shipTurretMaterial_${ship.name}_${variant}_${part}`, tex, scene);
    turretMaterialByKey.set(key, mat);
    return mat;
  };

  const turrets = getShipClassSpec(ship.shipClass).turrets.map((mount, index) => {
    const restAngle = mount.facing === "aft" ? Math.PI : 0;
    const variant: TurretVariant = mount.variant ?? (mount.scale >= 0.9 ? "heavy" : "light");
    return createTurret(
      `${ship.name}_${index}`,
      mesh,
      scene,
      mount.offsetRatio * ship.len * shipSize,
      mount.scale,
      turretWorldSize,
      getTurretPartMaterial(variant, "house"),
      getTurretPartMaterial(variant, "barrel"),
      variant,
      restAngle,
    );
  });

  // 射程扇形：选中时显示每门炮 1 秒内可转到的扇形区域，跟随各炮当前朝向旋转
  const cannonRange = getWeaponSpec("shell").range;
  const rangeArcs = getShipClassSpec(ship.shipClass).turrets.map((mount, index) =>
    createRangeArc(`${ship.name}_arc_${index}`, scene, cannonRange, P.turretTurnRate * (mount.turnRateScale ?? 1)),
  );

  return {
    mesh,
    material: mesh.material as StandardMaterial,
    texture,
    hud,
    ring,
    line: null,
    linePositions: null,
    turrets,
    turretMaterials: [...turretMaterialByKey.values()],
    shipSize,
    rangeArcs,
  };
}

// 每帧同步炮塔：各炮塔独立跟随 ship.turretAngles[i]，开火时仅炮管后坐
export function syncShipTurrets(visual: ShipVisual, ship: Ship): void {
  for (let i = 0; i < visual.turrets.length; i++) {
    const turret = visual.turrets[i];
    const localAngle = ship.turretAngles[i] ?? turret.restAngle;
    turret.pivot.rotation.z = -localAngle;
    // 逐门开火时只有当前炮塔的炮管后坐，炮座保持固定
    const kick = Math.max(ship.recoil, ship.turretRecoil[i] ?? 0);
    turret.barrelMesh.position.x = -kick * TURRET_KICK * turret.scale * visual.shipSize;
  }
}

// 同步射程弧：仅选中时显示，每帧把弧移到炮塔世界坐标并跟随各炮当前炮管朝向。
function syncRangeArcs(visual: ShipVisual, ship: Ship, selected: boolean): void {
  const mounts = getShipClassSpec(ship.shipClass).turrets;
  for (let i = 0; i < visual.rangeArcs.length; i++) {
    const arc = visual.rangeArcs[i];
    if (!selected) {
      arc.fill.setEnabled(false);
      arc.edge.setEnabled(false);
      continue;
    }

    const from = ship.turretPosition(i);
    const center = worldToScene(from.x, from.y);
    arc.fill.position.copyFrom(center);
    arc.edge.position.copyFrom(center);

    // 游戏坐标 Y 向下，Babylon 坐标 Y 向上，世界炮管角需要取反才是场景里的朝向
    const rest = mounts[i] ? turretRestAngle(mounts[i]) : 0;
    const worldTurretAngle = -(ship.angle + (ship.turretAngles[i] ?? rest));
    arc.fill.rotation.z = worldTurretAngle;
    arc.edge.rotation.z = worldTurretAngle;

    arc.fill.setEnabled(true);
    arc.edge.setEnabled(true);
  }
}

// 释放射程弧（fill 材质为场景共享，此处只释放网格）
export function disposeShipRangeArcs(visual: ShipVisual): void {
  for (const arc of visual.rangeArcs) {
    arc.fill.dispose();
    arc.edge.dispose();
  }
  visual.rangeArcs.length = 0;
}

// 释放炮塔：pivot.dispose() 会连同子 Mesh 一起销毁，共享贴图由场景统一释放
export function disposeShipTurrets(visual: ShipVisual): void {
  for (const turret of visual.turrets) turret.pivot.dispose();
  visual.turrets.length = 0;
  for (const mat of visual.turretMaterials) mat.dispose();
  visual.turretMaterials.length = 0;
  disposeShipRangeArcs(visual);
}

// 销毁导航虚线（材质由 LinesMesh 内部管理）
export function disposeNavLine(visual: ShipVisual): void {
  if (!visual.line) return;
  visual.line.dispose();
  visual.line = null;
  visual.linePositions = null;
}

/** 释放单艘舰船全部可视化资源（共享贴图由场景生命周期统一管理） */
export function disposeShipVisual(visual: ShipVisual): void {
  disposeShipTurrets(visual);
  visual.material.dispose();
  visual.mesh.dispose();
  visual.hud.dispose();
  visual.ring.dispose();
  disposeNavLine(visual);
}

/**
 * 更新舰船的航行导航虚线：从船当前位置到右键下达的目标点。
 * 首次创建固定拓扑的可更新 LinesMesh，之后每帧直接原地写入顶点缓冲，不再频繁创建/销毁 Mesh。
 */
export function updateShipNavigationLine(visual: ShipVisual, ship: Ship, scene: Scene): void {
  const order = ship.order;
  if (!order) {
    visual.line?.setEnabled(false);
    return;
  }

  const start = worldToScene(ship.x, ship.y);
  const end = worldToScene(order.x, order.y);

  if (!visual.line || !visual.linePositions) {
    const positions = new Float32Array(NAV_DASH_COUNT * 2 * 3);
    const indices: number[] = [];
    for (let i = 0; i < NAV_DASH_COUNT; i++) {
      indices.push(i * 2, i * 2 + 1);
    }
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;

    const line = new LinesMesh(`navLine_${ship.name}`, scene);
    data.applyToMesh(line, true);
    line.renderingGroupId = RG_HUD;
    line.isPickable = false;
    line.color = NAV_LINE_COLOR;
    line.alpha = NAV_LINE_ALPHA;
    visual.line = line;
    visual.linePositions = positions;
  }

  const positions = visual.linePositions;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  for (let i = 0; i < NAV_DASH_COUNT; i++) {
    const t0 = i / NAV_DASH_COUNT;
    const t1 = (i + NAV_DASH_RATIO) / NAV_DASH_COUNT;
    const offset = i * 6;
    positions[offset] = start.x + dx * t0;
    positions[offset + 1] = start.y + dy * t0;
    positions[offset + 2] = 0;
    positions[offset + 3] = start.x + dx * t1;
    positions[offset + 4] = start.y + dy * t1;
    positions[offset + 5] = 0;
  }
  visual.line.updateVerticesData(VertexBuffer.PositionKind, positions);
  visual.line.setEnabled(true);
}

/**
 * 把单艘舰船的运行状态同步到可视对象：
 * 显示/隐藏、选中圈、航行导航线、位置朝向、命中闪白、炮塔、头顶 HUD。
 * 主游戏（game/render）与 playground（TestShip）共用，避免两套逐行重复的同步逻辑。
 */
export function syncShipVisual(ship: Ship, visual: ShipVisual, selected: boolean, scene: Scene): void {
  const alive = ship.alive;
  const sinking = ship.sinking;
  const visible = alive || sinking;

  visual.mesh.setEnabled(visible);
  visual.hud.setVisible(alive);
  visual.ring.mesh.setEnabled(alive && selected);
  if (!alive) {
    // 船已阵亡：导航虚线、射程扇形和头顶 HUD 必须一起隐藏，否则会残留在海面上
    visual.line?.setEnabled(false);
    for (const arc of visual.rangeArcs) {
      arc.fill.setEnabled(false);
      arc.edge.setEnabled(false);
    }
    if (!sinking) return;

    // 下沉阶段（5 秒游戏时间）：逐渐变黑、微倾并缩小模拟沉入水面，最后淡出消失
    const p = ship.sinkProgress;
    visual.mesh.position.copyFrom(worldToScene(ship.x, ship.y));
    visual.mesh.rotation.x = p * 0.28;
    visual.mesh.rotation.y = p * 0.16;
    visual.mesh.rotation.z = -ship.angle;
    const scale = 1 - p * 0.35;
    visual.mesh.scaling.set(scale, scale, 1);

    const darken = Math.max(0.08, 1 - p ** 0.75 * 0.92);
    const brightness = darken + ship.hitFlash * 0.6 * (1 - p);
    const alpha = p < 0.64 ? 1 : Math.max(0, 1 - (p - 0.64) / 0.36);
    visual.material.emissiveColor.set(brightness, brightness, brightness);
    visual.material.alpha = alpha;
    for (const mat of visual.turretMaterials) {
      mat.emissiveColor.set(brightness, brightness, brightness);
      mat.alpha = alpha;
    }

    syncShipTurrets(visual, ship);
    return;
  }

  // 航行导航虚线：仅选中且有航行目标时显示，复用同一 Mesh 避免反复重建
  if (selected) updateShipNavigationLine(visual, ship, scene);
  else visual.line?.setEnabled(false);

  visual.mesh.position.copyFrom(worldToScene(ship.x, ship.y));
  visual.mesh.rotation.x = 0;
  visual.mesh.rotation.y = 0;
  visual.mesh.rotation.z = -ship.angle;
  visual.mesh.scaling.set(1, 1, 1);
  visual.ring.mesh.position.copyFrom(worldToScene(ship.x, ship.y));

  const flash = 1 + ship.hitFlash * 0.9;
  visual.material.emissiveColor.set(flash, flash, flash);
  visual.material.alpha = 1;
  for (const mat of visual.turretMaterials) {
    mat.emissiveColor.set(flash, flash, flash);
    mat.alpha = 1;
  }

  // 炮塔转向 / 后坐只改变换，舰体贴图创建后不再重绘
  syncShipTurrets(visual, ship);

  // 选中时显示每门炮的射程弧（1秒可转区域）
  syncRangeArcs(visual, ship, selected);

  visual.hud.sync(ship);
}
