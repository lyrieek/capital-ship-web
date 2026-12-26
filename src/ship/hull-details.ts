// 舰船程序化甲板与船体细节构建（纯顶点色 Low-Poly 几何，与舰体合并为单次绘制）。
// 包含：甲板拼缝/走道板、锚机与锚链、系缆桩、侧舷防擦条、舰桥舷窗带、甲板舱盖、流线驾驶室、副炮造型与舰载水上机。
import { Color3, Mesh, MeshBuilder, StandardMaterial, VertexBuffer, VertexData, type Scene } from "@babylonjs/core";
import { buildRecessedBridgeTower, type BeveledBoxOptions } from "./bevel-box";
import { resolveAutoTurretPedestals, resolveHullModuleAnchors, resolveTurretElevation } from "./deck-layout";
import type { ShipHullSpec } from "./hull-spec";
import type { ShipTurretSpec } from "./ship-class";

export interface HullDetailBuilders {
  makeFlatBox: (
    name: string,
    scene: Scene,
    width: number,
    depthY: number,
    heightZ: number,
    x: number,
    y: number,
    zCenter: number,
    color: Color3,
  ) => Mesh;
  makeFlatCylinder: (
    name: string,
    scene: Scene,
    diameterTop: number,
    diameterBottom: number,
    height: number,
    tessellation: number,
    x: number,
    y: number,
    zCenter: number,
    color: Color3,
  ) => Mesh;
  makeBeveledBox?: (name: string, scene: Scene, options: BeveledBoxOptions) => Mesh;
}

const DECK_PANEL_DARK = Color3.FromHexString("#232d38");
const DECK_PANEL_LIGHT = Color3.FromHexString("#3e4c5a");
const CHAIN_COLOR = Color3.FromHexString("#222830");
const HARDWARE_COLOR = Color3.FromHexString("#74808c");
const HATCH_COLOR = Color3.FromHexString("#596572");
const RUB_RAIL_COLOR = Color3.FromHexString("#6b7783");
export const WINDOW_SLIT_COLOR = Color3.FromHexString("#141b22");
const SEC_TURRET_BASE = Color3.FromHexString("#47515c");
const SEC_TURRET_BODY = Color3.FromHexString("#8c96a0");
const SEC_TURRET_ROOF = Color3.FromHexString("#adb6bf");
const SEC_BARREL_COLOR = Color3.FromHexString("#525c66");
const PLANE_FUSELAGE = Color3.FromHexString("#4c647d");
const PLANE_WING = Color3.FromHexString("#6b839b");
const PLANE_ACCENT = Color3.FromHexString("#dce3ea");
const PLANE_FLOAT = Color3.FromHexString("#8a95a0");
const TORPEDO_BASE_COLOR = Color3.FromHexString("#4f5964");
const TORPEDO_TUBE_COLOR = Color3.FromHexString("#7d8995");
const TORPEDO_CLAMP_COLOR = Color3.FromHexString("#b8c1ca");
const TORPEDO_HOOD_COLOR = Color3.FromHexString("#9aa4ae");
const BREAKWATER_COLOR = Color3.FromHexString("#67727d");

export interface HullContourParams {
  len: number;
  wid: number;
  bow: number;
  sternLen: number;
  sternWidthRatio: number;
}

export interface HullDetailMetrics extends HullContourParams {
  zDeckTop: number;
  zFreeboardTop: number;
  shipSize: number;
  /** 可选首楼起始比例与抬升高度（世界单位，已乘 shipSize） */
  forecastleStartX?: number;
  forecastleHeight?: number;
  /** 炮塔占用区间（本地 X 中心与半径），用于锚机与甲板舱盖自动避让，杜绝穿模 */
  turretZones?: readonly { x: number; radius: number }[];
}

function paintUniformColor(mesh: Mesh, color: Color3): void {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!positions) return;
  const count = positions.length / 3;
  const colors = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    colors[i * 4] = color.r;
    colors[i * 4 + 1] = color.g;
    colors[i * 4 + 2] = color.b;
    colors[i * 4 + 3] = 1;
  }
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  mesh.useVertexColors = true;
}

const HULL_AFT_STATIONS = [1.0, 0.92, 0.78, 0.6, 0.4, 0.2] as const;
const HULL_FWD_STATIONS = [0.2, 0.4, 0.58, 0.74, 0.87, 0.95] as const;
const HULL_FWD_CURVE_EXP = 2.75;
const HULL_AFT_CURVE_EXP = 2.25;

function hullBeamPeakX(p: HullContourParams, scaleXY = 1): number {
  const hl = (p.len / 2) * scaleXY;
  const bowScaled = Math.min(p.bow * scaleXY, hl * 0.96);
  const sternScaled = Math.min(p.sternLen * scaleXY, Math.max(0, p.len * scaleXY - bowScaled - p.len * scaleXY * 0.14));
  return Math.max(-hl * 0.22, Math.min(hl * 0.12, (sternScaled - bowScaled) * 0.5));
}

/** 根据舰体连续曲边轮廓计算指定 X 处的局部半宽（C¹ 平滑、全段严格上凸） */
function hullHalfWidthAtX(x: number, p: HullContourParams): number {
  const hl = p.len / 2;
  const hw = p.wid / 2;
  if (x >= hl) return 0;
  const sternRatio = Math.max(0.35, Math.min(0.95, p.sternWidthRatio));
  if (x <= -hl) return hw * sternRatio;

  const xPeak = hullBeamPeakX(p, 1);
  if (x >= xPeak) {
    const t = Math.max(0, Math.min(1, (x - xPeak) / Math.max(0.001, hl - xPeak)));
    return hw * (1 - t ** HULL_FWD_CURVE_EXP);
  }
  const t = Math.max(0, Math.min(1, (xPeak - x) / Math.max(0.001, hl + xPeak)));
  return hw * (1 - (1 - sternRatio) * t ** HULL_AFT_CURVE_EXP);
}

/**
 * 舰体 27 边形连续流线凸多边形轮廓（逆时针）：
 * 舯部最大船宽处自然鼓出，向舰首与舰尾均采用连续凸幂曲线平滑收拢，
 * 消除中段平直方砖舷边与肩部折角，同时严格保持凸多边形以适配扇形封盖。
 */
export function buildHullPolygon(p: HullContourParams, scaleXY = 1): [number, number][] {
  const hl = (p.len / 2) * scaleXY;
  const xPeak = hullBeamPeakX(p, scaleXY);
  const scaledParams: HullContourParams =
    scaleXY === 1
      ? p
      : {
          len: p.len * scaleXY,
          wid: p.wid * scaleXY,
          bow: p.bow * scaleXY,
          sternLen: p.sternLen * scaleXY,
          sternWidthRatio: p.sternWidthRatio,
        };

  const aftSpan = hl + xPeak;
  const fwdSpan = hl - xPeak;

  // 从船尾到船首采样单侧 X 坐标（不含船首尖点）
  const xs: number[] = [];
  for (const t of HULL_AFT_STATIONS) xs.push(xPeak - aftSpan * t);
  xs.push(xPeak);
  for (const t of HULL_FWD_STATIONS) xs.push(xPeak + fwdSpan * t);

  const pts: [number, number][] = [];
  for (const x of xs) {
    pts.push([x, -hullHalfWidthAtX(x, scaledParams)]);
  }
  pts.push([hl, 0]);
  for (let i = xs.length - 1; i >= 0; i--) {
    const x = xs[i];
    pts.push([x, hullHalfWidthAtX(x, scaledParams)]);
  }
  return pts;
}

/**
 * 从 11 边形舰体轮廓切出 x >= startX 的首楼凸多边形（逆时针），
 * 用于构建与船舷严密齐平的首楼侧壁与首楼甲板。
 */
export function buildForecastlePolygon(p: HullContourParams, startX: number, scaleXY = 1): [number, number][] {
  const full = buildHullPolygon(p, scaleXY);
  const clipX = startX * scaleXY;
  const hwAtClip = hullHalfWidthAtX(clipX, {
    len: p.len * scaleXY,
    wid: p.wid * scaleXY,
    bow: p.bow * scaleXY,
    sternLen: p.sternLen * scaleXY,
    sternWidthRatio: p.sternWidthRatio,
  });
  const pts: [number, number][] = [[clipX, -hwAtClip]];
  for (const [x, y] of full) {
    if (x > clipX + 1e-3) {
      pts.push([x, y]);
    }
  }
  pts.push([clipX, hwAtClip]);
  return pts;
}

/** 创建甲板表面肌理：防滑走道板、舰首锚机与锚链、系缆桩、舷侧护板、舱盖 */
export function buildDeckAndHullDetails(name: string, scene: Scene, m: HullDetailMetrics, b: HullDetailBuilders): Mesh[] {
  const { len, wid, zDeckTop, zFreeboardTop, shipSize } = m;
  const fcStartX = m.forecastleStartX;
  const fcH = m.forecastleHeight ?? 0;
  const deckZAt = (x: number) => (fcStartX !== undefined && x >= fcStartX ? zDeckTop - fcH : zDeckTop);
  const overlapsTurret = (x: number, halfLen: number) => (m.turretZones ?? []).some((t) => Math.abs(x - t.x) < t.radius + halfLen);

  const plateH = 0.14 * shipSize;
  const parts: Mesh[] = [];

  // 1. 纵向中线防滑钢板与左右舷行走步道（仅铺在首楼之后的主甲板区域，避免穿过首楼阶差）
  const mainEnd = fcStartX === undefined ? len * 0.27 : Math.min(len * 0.27, fcStartX - 2 * shipSize);
  const mainStart = -len * 0.35;
  if (mainEnd - mainStart > 8 * shipSize) {
    const walkwayLen = mainEnd - mainStart;
    const walkwayX = (mainStart + mainEnd) / 2;
    const plateZ = zDeckTop - plateH / 2;
    parts.push(b.makeFlatBox(`${name}_dCenterStrip`, scene, walkwayLen, wid * 0.1, plateH, walkwayX, 0, plateZ, DECK_PANEL_DARK));
    for (const side of [-1, 1] as const) {
      parts.push(
        b.makeFlatBox(`${name}_dWalk_${side}`, scene, walkwayLen * 0.78, wid * 0.075, plateH, walkwayX, side * wid * 0.28, plateZ, DECK_PANEL_LIGHT),
      );
    }
  }

  // 2. 横向甲板接缝暗线（按局部舰宽与首楼高度自适应）
  const seamRatios = [-0.36, -0.22, -0.08, 0.08, 0.22, 0.34];
  for (let i = 0; i < seamRatios.length; i++) {
    const sx = seamRatios[i] * len;
    const localW = hullHalfWidthAtX(sx, m) * 2 * 0.78;
    if (localW < 2 * shipSize) continue;
    const pz = deckZAt(sx) - plateH / 2;
    parts.push(b.makeFlatBox(`${name}_dSeam_${i}`, scene, 0.55 * shipSize, localW, plateH * 0.9, sx, 0, pz, DECK_PANEL_DARK));
  }

  // 3. 舰首锚机（绞盘鼓）与双侧锚链：自动定位在最前主炮塔前方的空余甲板，杜绝与 1 号炮穿模
  let foremostTurretEdge = len * 0.24;
  for (const t of m.turretZones ?? []) {
    foremostTurretEdge = Math.max(foremostTurretEdge, t.x + t.radius);
  }
  const capstanX = Math.min(len * 0.435, Math.max(len * 0.36, foremostTurretEdge + 2.8 * shipSize));
  const capstanHalfW = hullHalfWidthAtX(capstanX, m);
  if (capstanHalfW > 2.6 * shipSize) {
    const zBowDeck = deckZAt(capstanX);
    const chainSpread = Math.min(wid * 0.085, capstanHalfW * 0.42);
    const chainLen = Math.min(len * 0.065, Math.max(2.5 * shipSize, len * 0.48 - capstanX - 2.2 * shipSize));
    parts.push(
      b.makeFlatBox(
        `${name}_windlassBase`,
        scene,
        2.8 * shipSize,
        Math.min(wid * 0.26, capstanHalfW * 1.15),
        0.5 * shipSize,
        capstanX,
        0,
        zBowDeck - 0.25 * shipSize,
        HARDWARE_COLOR,
      ),
      b.makeFlatCylinder(
        `${name}_capstanL`,
        scene,
        1.15 * shipSize,
        1.35 * shipSize,
        0.85 * shipSize,
        8,
        capstanX,
        chainSpread,
        zBowDeck - 0.78 * shipSize,
        CHAIN_COLOR,
      ),
      b.makeFlatCylinder(
        `${name}_capstanR`,
        scene,
        1.15 * shipSize,
        1.35 * shipSize,
        0.85 * shipSize,
        8,
        capstanX,
        -chainSpread,
        zBowDeck - 0.78 * shipSize,
        CHAIN_COLOR,
      ),
    );
    for (const side of [-1, 1] as const) {
      parts.push(
        b.makeFlatBox(
          `${name}_chain_${side}`,
          scene,
          chainLen,
          0.68 * shipSize,
          0.2 * shipSize,
          capstanX + chainLen * 0.55,
          side * chainSpread * 0.9,
          zBowDeck - 0.1 * shipSize,
          CHAIN_COLOR,
        ),
      );
    }
  }

  // 4. 左右舷系缆桩（船肩与船尾各一对，贴合局部舷缘与首楼高度）
  const bollardX = [len * 0.24, -len * 0.42];
  for (let i = 0; i < bollardX.length; i++) {
    const localHalfW = hullHalfWidthAtX(bollardX[i], m);
    const by = Math.max(1.2 * shipSize, localHalfW - 2.6 * shipSize);
    const bz = deckZAt(bollardX[i]) - 0.36 * shipSize;
    for (const side of [-1, 1] as const) {
      parts.push(
        b.makeFlatCylinder(
          `${name}_bollard_${i}_${side}`,
          scene,
          1.1 * shipSize,
          1.25 * shipSize,
          0.72 * shipSize,
          6,
          bollardX[i],
          side * by,
          bz,
          HARDWARE_COLOR,
        ),
      );
    }
  }

  // 5. 舷侧水平防擦装甲条（分段顺沿弯曲舷缘贴合，避免直条悬空）
  const railZ = zFreeboardTop + 0.55 * shipSize;
  const railStations = [-0.36, -0.24, -0.12, 0, 0.12, 0.24];
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < railStations.length - 1; i++) {
      const x0 = railStations[i] * len;
      const x1 = railStations[i + 1] * len;
      const y0 = side * (hullHalfWidthAtX(x0, m) + 0.08 * shipSize);
      const y1 = side * (hullHalfWidthAtX(x1, m) + 0.08 * shipSize);
      const dx = x1 - x0;
      const dy = y1 - y0;
      const segLen = Math.hypot(dx, dy) + 0.2 * shipSize;
      const seg = MeshBuilder.CreateBox(`${name}_rubRail_${side}_${i}`, { width: segLen, height: 0.42 * shipSize, depth: 0.38 * shipSize }, scene);
      seg.rotation.z = Math.atan2(dy, dx);
      seg.position.set((x0 + x1) / 2, (y0 + y1) / 2, railZ);
      seg.bakeCurrentTransformIntoVertices();
      seg.convertToFlatShadedMesh();
      paintUniformColor(seg, RUB_RAIL_COLOR);
      parts.push(seg);
    }
  }

  // 6. 甲板检修小舱盖（避开炮塔与首楼接缝，贴合靠舷开阔甲板）
  const hatchX = [len * 0.08, -len * 0.31];
  for (let i = 0; i < hatchX.length; i++) {
    if (overlapsTurret(hatchX[i], 2.2 * shipSize)) continue;
    const localHalfW = hullHalfWidthAtX(hatchX[i], m);
    const hy = Math.min(wid * 0.28, localHalfW - 3.2 * shipSize);
    if (hy < 2.2 * shipSize) continue;
    const hz = deckZAt(hatchX[i]) - 0.21 * shipSize;
    for (const side of [-1, 1] as const) {
      parts.push(
        b.makeFlatBox(`${name}_hatch_${i}_${side}`, scene, 3.0 * shipSize, 2.2 * shipSize, 0.42 * shipSize, hatchX[i], side * hy, hz, HATCH_COLOR),
      );
    }
  }

  return parts;
}

/** 创建烟囱后侧细排汽管 */
export function buildFunnelSteamPipe(
  name: string,
  scene: Scene,
  baseX: number,
  baseY: number,
  zBase: number,
  funnelD: number,
  funnelH: number,
  shipSize: number,
  b: HullDetailBuilders,
): Mesh {
  return b.makeFlatCylinder(
    `${name}_steamPipe`,
    scene,
    0.45 * shipSize,
    0.58 * shipSize,
    funnelH * 0.92,
    6,
    baseX - funnelD * 0.56,
    baseY,
    zBase - funnelH * 0.46,
    CHAIN_COLOR,
  );
}

/** 对网格施加沿 -X（舰尾）方向的水平剪切，实现烟囱后倾且底面/顶面保持水平 */
export function shearMeshAft(mesh: Mesh, zBase: number, rakeRad: number): void {
  if (Math.abs(rakeRad) < 1e-4) return;
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!positions) return;
  const slope = Math.tan(rakeRad);
  for (let i = 0; i < positions.length; i += 3) {
    const heightAboveBase = zBase - positions[i + 2];
    positions[i] -= heightAboveBase * slope;
  }
  mesh.setVerticesData(VertexBuffer.PositionKind, positions);
}

export interface StreamlinedBridgeOptions {
  x: number;
  y: number;
  zBase: number;
  len: number;
  wid: number;
  height: number;
  shipSize: number;
  bridgeColor: Color3;
  roofColor: Color3;
  seamColor: Color3;
}

/** 创建低矮前倾流线型驾驶室（鱼雷艇用） */
export function buildStreamlinedBridgeParts(name: string, scene: Scene, o: StreamlinedBridgeOptions, b: HullDetailBuilders): Mesh[] {
  const { x, y, zBase, len, wid, height, shipSize, bridgeColor, roofColor, seamColor } = o;
  const lowerH = height * 0.58;
  const upperH = height - lowerH;
  const zLowerMid = zBase - lowerH / 2;
  const zUpperMid = zBase - lowerH - upperH / 2;
  const upperLen = len * 0.68;
  const upperWid = wid * 0.78;
  const upperX = x - len * 0.08;

  const nose = b.makeFlatBox(`${name}_nose`, scene, len * 0.34, wid * 0.88, lowerH * 0.92, x + len * 0.36, y, zBase - lowerH * 0.46, bridgeColor);
  // 前脸向后倾斜，形成高速艇破风驾驶室
  shearMeshAft(nose, zBase, 0.34);

  return [
    b.makeBeveledBox
      ? b.makeBeveledBox(`${name}_seam`, scene, {
          width: len + 0.8 * shipSize,
          depthY: wid + 0.8 * shipSize,
          heightZ: 0.3 * shipSize,
          x,
          y,
          zCenter: zBase - 0.15 * shipSize,
          color: seamColor,
          cornerRadius: Math.min(len, wid) * 0.1,
        })
      : b.makeFlatBox(`${name}_seam`, scene, len + 0.8 * shipSize, wid + 0.8 * shipSize, 0.3 * shipSize, x, y, zBase - 0.15 * shipSize, seamColor),
    b.makeBeveledBox
      ? b.makeBeveledBox(`${name}_base`, scene, {
          width: len * 0.82,
          depthY: wid,
          heightZ: lowerH,
          x: x - len * 0.08,
          y,
          zCenter: zLowerMid,
          color: bridgeColor,
          cornerRadius: Math.min(len * 0.82, wid) * 0.1,
          topBevel: Math.min(0.26 * shipSize, lowerH * 0.14),
        })
      : b.makeFlatBox(`${name}_base`, scene, len * 0.82, wid, lowerH, x - len * 0.08, y, zLowerMid, bridgeColor),
    nose,
    ...buildRecessedBridgeTower(`${name}_cabin`, scene, {
      x: upperX,
      y,
      zCenter: zUpperMid,
      len: upperLen,
      wid: upperWid,
      height: upperH,
      shipSize,
      wallColor: roofColor,
      windowColor: WINDOW_SLIT_COLOR,
      cornerRadius: Math.min(0.9 * shipSize, Math.min(upperLen, upperWid) * 0.1),
      topBevel: Math.min(0.28 * shipSize, upperH * 0.14),
    }),
    b.makeFlatBox(`${name}_visor`, scene, upperLen * 0.32, upperWid * 1.04, 0.28 * shipSize, upperX + upperLen * 0.42, y, zBase - height, roofColor),
  ];
}

/** 构建船首 V 形防浪板 */
export function buildBreakwaterParts(name: string, scene: Scene, x: number, halfSpanY: number, zDeck: number, shipSize: number): Mesh[] {
  const h = 1.05 * shipSize;
  const thick = 0.85 * shipSize;
  const wingLen = halfSpanY * 1.15;
  const makeWing = (suffix: string, side: 1 | -1) => {
    const wing = MeshBuilder.CreateBox(`${name}_${suffix}`, { width: thick, height: wingLen, depth: h }, scene);
    wing.rotation.z = side * 0.42;
    wing.position.set(x - halfSpanY * 0.2, side * (halfSpanY * 0.52), zDeck - h / 2);
    wing.bakeCurrentTransformIntoVertices();
    wing.convertToFlatShadedMesh();
    paintUniformColor(wing, BREAKWATER_COLOR);
    return wing;
  };
  return [makeWing("l", 1), makeWing("r", -1)];
}

export interface TorpedoPodBuildOptions {
  x: number;
  y: number;
  zDeck: number;
  tubeLen: number;
  tubeDia: number;
  tubeCount: number;
  yawRad: number;
  shipSize: number;
}

/** 构建多联鱼雷发射管模块（带金属箍带与操雷罩） */
export function buildTorpedoPodParts(name: string, scene: Scene, o: TorpedoPodBuildOptions, b: HullDetailBuilders): Mesh[] {
  const { x, y, zDeck, tubeLen, tubeDia, tubeCount, yawRad, shipSize } = o;
  const mountH = 1.1 * shipSize;
  const zTubes = zDeck - mountH - tubeDia * 0.55;
  const totalSpanY = tubeDia * (tubeCount + 0.3);
  const parts: Mesh[] = [b.makeFlatBox(`${name}_base`, scene, tubeLen * 0.48, totalSpanY, mountH, x, y, zDeck - mountH / 2, TORPEDO_BASE_COLOR)];

  const spacing = tubeDia * 1.08;
  const startOffset = -((tubeCount - 1) * spacing) / 2;
  for (let i = 0; i < tubeCount; i++) {
    const localY = startOffset + i * spacing;
    const tube = MeshBuilder.CreateCylinder(`${name}_tube_${i}`, { diameter: tubeDia, height: tubeLen, tessellation: 8 }, scene);
    tube.rotation.z = -Math.PI / 2;
    tube.position.set(0, localY, 0);
    tube.bakeCurrentTransformIntoVertices();
    tube.rotation.z = yawRad;
    tube.position.set(x, y, zTubes);
    tube.bakeCurrentTransformIntoVertices();
    tube.convertToFlatShadedMesh();
    paintUniformColor(tube, TORPEDO_TUBE_COLOR);
    parts.push(tube);
  }

  // 鱼雷管中部金属箍带与顶部操雷罩，提升俯视角下的武器辨识度
  const clamp = MeshBuilder.CreateBox(`${name}_clamp`, { width: tubeLen * 0.18, height: totalSpanY * 1.02, depth: tubeDia * 1.08 }, scene);
  clamp.rotation.z = yawRad;
  clamp.position.set(x, y, zTubes);
  clamp.bakeCurrentTransformIntoVertices();
  clamp.convertToFlatShadedMesh();
  paintUniformColor(clamp, TORPEDO_CLAMP_COLOR);
  parts.push(clamp);

  if (tubeCount >= 3) {
    const hood = MeshBuilder.CreateBox(`${name}_hood`, { width: tubeLen * 0.28, height: tubeDia * 1.45, depth: tubeDia * 0.72 }, scene);
    hood.position.set(-tubeLen * 0.08, 0, -tubeDia * 0.82);
    hood.bakeCurrentTransformIntoVertices();
    hood.rotation.z = yawRad;
    hood.position.set(x, y, zTubes);
    hood.bakeCurrentTransformIntoVertices();
    hood.convertToFlatShadedMesh();
    paintUniformColor(hood, TORPEDO_HOOD_COLOR);
    parts.push(hood);
  }

  return parts;
}

/** 创建装饰性双联 127mm 副炮塔（用于巡洋舰舯部副炮群） */
export function buildSecondaryTurretParts(
  name: string,
  scene: Scene,
  x: number,
  y: number,
  zBase: number,
  radius: number,
  barrelLen: number,
  yawRad: number,
  shipSize: number,
  b: HullDetailBuilders,
): Mesh[] {
  const barbH = 1.2 * shipSize;
  const houseH = radius * 0.72;
  const zHouseBase = zBase - barbH;

  const makeOrientedBox = (suffix: string, w: number, d: number, h: number, lx: number, ly: number, lz: number, color: Color3): Mesh => {
    const box = MeshBuilder.CreateBox(`${name}_${suffix}`, { width: w, height: d, depth: h }, scene);
    box.position.set(lx, ly, lz);
    box.bakeCurrentTransformIntoVertices();
    box.rotation.z = yawRad;
    box.position.set(x, y, zHouseBase);
    box.bakeCurrentTransformIntoVertices();
    box.convertToFlatShadedMesh();
    paintUniformColor(box, color);
    return box;
  };

  const parts: Mesh[] = [
    b.makeFlatCylinder(`${name}_barb`, scene, radius * 1.65, radius * 1.85, barbH, 10, x, y, zBase - barbH / 2, SEC_TURRET_BASE),
    makeOrientedBox("house", radius * 1.75, radius * 1.48, houseH, -radius * 0.08, 0, -houseH / 2, SEC_TURRET_BODY),
    makeOrientedBox("roof", radius * 1.42, radius * 1.18, houseH * 0.24, -radius * 0.12, 0, -houseH - houseH * 0.1, SEC_TURRET_ROOF),
    makeOrientedBox("mantlet", radius * 0.32, radius * 1.05, houseH * 0.54, radius * 0.82, 0, -houseH * 0.5, SEC_TURRET_BASE),
  ];

  const gap = radius * 0.32;
  const tubeDia = radius * 0.2;
  const elevRad = 0.48;
  for (const side of [-1, 1] as const) {
    const tube = MeshBuilder.CreateCylinder(
      `${name}_b_${side}`,
      { diameterTop: tubeDia * 0.74, diameterBottom: tubeDia, height: barrelLen, tessellation: 8 },
      scene,
    );
    tube.rotation.z = -Math.PI / 2;
    tube.rotation.y = elevRad;
    tube.position.set(radius * 0.62 + barrelLen * 0.46 * Math.cos(elevRad), side * gap, -houseH * 0.56 - barrelLen * 0.46 * Math.sin(elevRad));
    tube.bakeCurrentTransformIntoVertices();
    tube.rotation.z = yawRad;
    tube.position.set(x, y, zHouseBase);
    tube.bakeCurrentTransformIntoVertices();
    tube.convertToFlatShadedMesh();
    paintUniformColor(tube, SEC_BARREL_COLOR);
    parts.push(tube);
  }

  return parts;
}

/** 创建舰尾弹射器上的 Low-Poly 水上侦察机 */
export function buildFloatplaneParts(name: string, scene: Scene, x: number, y: number, zBase: number, scale: number, yawRad: number): Mesh[] {
  const railH = scale * 0.14;
  const zPlane = zBase - railH - scale * 0.16;

  const makePart = (suffix: string, w: number, d: number, h: number, lx: number, ly: number, lz: number, color: Color3): Mesh => {
    const box = MeshBuilder.CreateBox(`${name}_${suffix}`, { width: w, height: d, depth: h }, scene);
    box.position.set(lx, ly, lz);
    box.bakeCurrentTransformIntoVertices();
    box.rotation.z = yawRad;
    box.position.set(x, y, zPlane);
    box.bakeCurrentTransformIntoVertices();
    box.convertToFlatShadedMesh();
    paintUniformColor(box, color);
    return box;
  };

  return [
    // 弹射器桁架滑轨
    makePart("rail", scale * 1.25, scale * 0.22, railH, 0, 0, scale * 0.16 + railH / 2, SEC_TURRET_BASE),
    // 主浮筒（中央浮舟）
    makePart("float", scale * 0.62, scale * 0.16, scale * 0.13, scale * 0.08, 0, scale * 0.08, PLANE_FLOAT),
    // 机身与座舱盖
    makePart("fuselage", scale * 0.92, scale * 0.17, scale * 0.17, -scale * 0.04, 0, -scale * 0.07, PLANE_FUSELAGE),
    makePart("canopy", scale * 0.28, scale * 0.13, scale * 0.1, scale * 0.05, 0, -scale * 0.18, PLANE_ACCENT),
    // 平直主翼 + 翼尖亮色识别块
    makePart("wing", scale * 0.24, scale * 1.08, scale * 0.06, scale * 0.1, 0, -scale * 0.06, PLANE_WING),
    makePart("tipL", scale * 0.16, scale * 0.14, scale * 0.07, scale * 0.1, scale * 0.42, -scale * 0.065, PLANE_ACCENT),
    makePart("tipR", scale * 0.16, scale * 0.14, scale * 0.07, scale * 0.1, -scale * 0.42, -scale * 0.065, PLANE_ACCENT),
    // 水平尾翼与垂直尾舵
    makePart("tailH", scale * 0.14, scale * 0.36, scale * 0.045, -scale * 0.42, 0, -scale * 0.1, PLANE_WING),
    makePart("tailV", scale * 0.16, scale * 0.05, scale * 0.2, -scale * 0.43, 0, -scale * 0.2, PLANE_FUSELAGE),
  ];
}

/** 创建舰船水线柔和暗影（紧贴海面的椭圆顶点透明渐变网格，无需贴图） */
export function buildShipShadowMesh(name: string, len: number, wid: number, scene: Scene, shipSize: number, renderingGroupId: number): Mesh {
  const rx = len * 0.54 * shipSize;
  const ry = wid * 0.68 * shipSize;
  const segments = 20;
  const positions: number[] = [0, 0, 0];
  const colors: number[] = [0, 0, 0, 0.36];
  const indices: number[] = [];

  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    positions.push(Math.cos(a) * rx, Math.sin(a) * ry, 0);
    colors.push(0, 0, 0, 0);
  }
  for (let i = 0; i < segments; i++) {
    const next = (i + 1) % segments;
    indices.push(0, 1 + next, 1 + i);
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.colors = colors;

  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  mesh.useVertexColors = true;
  mesh.hasVertexAlpha = true;
  mesh.isPickable = false;
  mesh.renderingGroupId = renderingGroupId;
  mesh.alphaIndex = 0;

  const mat = new StandardMaterial(`${name}_mat`, scene);
  mat.diffuseColor = Color3.Black();
  mat.emissiveColor = Color3.Black();
  mat.specularColor = Color3.Black();
  mat.disableDepthWrite = true;
  mesh.material = mat;
  return mesh;
}

export interface TurretMountPartsOptions {
  name: string;
  scene: Scene;
  rawLen: number;
  rawWid: number;
  hull: ShipHullSpec;
  turrets: readonly ShipTurretSpec[];
  turretRadius: number;
  barbetteH: number;
  shipSize: number;
  pedestalColor: Color3;
  barbetteColor: Color3;
  seamAccentColor: Color3;
}

/** 构建背负炮塔自动装甲座台与全舰主炮圈底座（含首楼/后高台 mountOn 高度继承与缝隙阵营嵌边） */
export function buildTurretMountParts(o: TurretMountPartsOptions, b: HullDetailBuilders): Mesh[] {
  const { name, scene, rawLen, rawWid, hull, turrets, turretRadius, barbetteH, shipSize, pedestalColor, barbetteColor, seamAccentColor } = o;
  const pedestals = resolveAutoTurretPedestals({ len: rawLen, wid: rawWid, hull, turrets });
  const pedestalMeshes = pedestals.map((ped) => {
    const boxLen = ped.len * shipSize;
    const boxWid = ped.wid * shipSize;
    const boxH = ped.height * shipSize;
    const zDeck = ped.zDeck * shipSize;
    if (b.makeBeveledBox) {
      const r = Math.min(1.1 * shipSize, Math.min(boxLen, boxWid) * 0.1);
      return b.makeBeveledBox(`${name}_autoPedestal_${ped.turretIndex}`, scene, {
        width: boxLen,
        depthY: boxWid,
        heightZ: boxH,
        x: ped.x * shipSize,
        y: 0,
        zCenter: zDeck - boxH * 0.5,
        color: pedestalColor,
        cornerRadius: r,
        topBevel: Math.min(0.32 * shipSize, boxH * 0.16, r * 0.4),
      });
    }
    return b.makeFlatBox(
      `${name}_autoPedestal_${ped.turretIndex}`,
      scene,
      boxLen,
      boxWid,
      boxH,
      ped.x * shipSize,
      0,
      zDeck - boxH * 0.5,
      pedestalColor,
    );
  });

  const { byId } = resolveHullModuleAnchors(hull, rawLen, rawWid);
  const barbetteMeshes = turrets.flatMap((mount, i) => {
    const bx = mount.offsetRatio * rawLen * shipSize;
    const elev = resolveTurretElevation(hull, rawLen, rawWid, mount, byId);
    const zMountSurface = -elev.hMountSurface * shipSize;
    const diameter = turretRadius * mount.scale * 2.15 * shipSize;
    const liftH = elev.extraLift * shipSize;
    const totalH = barbetteH + liftH;
    return [
      b.makeFlatCylinder(
        `${name}_barbetteSeam_${i}`,
        scene,
        diameter * 1.04,
        diameter * 1.08,
        0.26 * shipSize,
        12,
        bx,
        0,
        zMountSurface - 0.13 * shipSize,
        seamAccentColor,
      ),
      b.makeFlatCylinder(
        `${name}_barbette_${i}`,
        scene,
        diameter * 0.94,
        diameter * (liftH > 0 ? 1.04 : 1),
        totalH,
        12,
        bx,
        0,
        zMountSurface - totalH / 2,
        barbetteColor,
      ),
    ];
  });

  return [...pedestalMeshes, ...barbetteMeshes];
}
