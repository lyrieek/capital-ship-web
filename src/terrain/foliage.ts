// 岛屿植被摆位与合批：结合每座岛独立的疏密性格与岛内功能分区（密林核心 / 林间空地 / 裸岩区 / 海岸带），
// 将 6 类生态原型（主树种、次树种、内陆林冠、边缘矮树、低矮灌木、枯木/倒木点缀）与日光落影通过 ThinInstance 批量绘制。
import type { Material, Mesh, Scene } from "@babylonjs/core";
import { islandSdfNormalized } from "./coastline";
import type { IslandSurfaceSample } from "./island";
import {
  createBorealCopsePrototype,
  createBorealSnagPrototype,
  createBroadPinePrototype,
  createBushPrototype,
  createDwarfPinePrototype,
  createGrassTuftPrototype,
  createPalmPrototype,
  createSpireSprucePrototype,
  createTropicalAccentPrototype,
  createTropicalCanopyPrototype,
  createTropicalCoastalTreePrototype,
  createTwinPalmPrototype,
  createWildflowerPrototype,
} from "./foliage-meshes";
import {
  buildIslandZoneProfile,
  createThinInstanceBatch,
  isBlockedByShipyard,
  isInsideZones,
  type IslandZoneProfile,
  type PropInstance,
} from "./props";
import type { TerrainStyle } from "./style";
import { TROPICAL_STYLE } from "./style-tropical";
import type { TerrainItem } from "./types";

const TREE_MIN_SCALE = 0.68;
const MAX_PRIMARY_PER_ISLAND = 20;
const MAX_SECONDARY_PER_ISLAND = 14;
const MAX_CANOPIES_PER_ISLAND = 20;
const MAX_STUNTED_PER_ISLAND = 14;
const MAX_BUSHES_PER_ISLAND = 28;
const MAX_ACCENTS_PER_ISLAND = 6;
const MAX_GRASS_PER_ISLAND = 44;
const MAX_FLOWERS_PER_ISLAND = 16;

export interface LocalFoliagePlacement {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  angle: number;
  tiltX: number;
  tiltY: number;
  colorR: number;
  colorG: number;
  colorB: number;
}

export interface IslandFoliagePlacements {
  primary: LocalFoliagePlacement[];
  secondary: LocalFoliagePlacement[];
  canopies: LocalFoliagePlacement[];
  stunted: LocalFoliagePlacement[];
  bushes: LocalFoliagePlacement[];
  accents: LocalFoliagePlacement[];
  grass: LocalFoliagePlacement[];
  flowers: LocalFoliagePlacement[];
}

export { createTerrainShadowBatch, type ShadowInstance } from "./prop-shader";

interface FoliagePlacementContext {
  item: TerrainItem;
  scale: number;
  rWorld: number;
  isPalm: boolean;
  isPine: boolean;
  density: number;
  scaleFactor: number;
  shipyards: readonly TerrainItem[];
  style: TerrainStyle;
  zoneProfile: IslandZoneProfile;
  rng: () => number;
  sdfAtLocal: (lx: number, ly: number) => number;
  surfaceAt?: (lx: number, ly: number) => IslandSurfaceSample;
  rockAnchors: readonly { x: number; y: number }[];
}

function makeRng(seed: number): () => number {
  let s = Math.abs(Math.floor(seed * 7919 + 17)) % 2_147_483_647;
  if (s <= 0) s = 1;
  return () => {
    s = (s * 16_807) % 2_147_483_647;
    return s / 2_147_483_647;
  };
}

function isTooClose(x: number, y: number, list: readonly LocalFoliagePlacement[], minDist: number): boolean {
  const minDist2 = minDist * minDist;
  for (const existing of list) {
    const dx = x - existing.x;
    const dy = y - existing.y;
    if (dx * dx + dy * dy < minDist2) return true;
  }
  return false;
}

function makeFoliageTint(rng: () => number, isPine: boolean): [number, number, number] {
  // 明显但自然的色相与冷暖偏离：在同种生态内混出冷青蓝绿、暖橄榄绿、深林暗绿、微枯秋褐绿等丰富层次
  const roll = rng();
  const bright = 0.84 + rng() * 0.34;
  let dr = 0;
  let dg = 0;
  let db = 0;

  if (isPine) {
    if (roll < 0.28) {
      // 偏冷青蓝云杉感
      dr = -0.14;
      dg = 0.04;
      db = 0.2;
    } else if (roll < 0.58) {
      // 偏暖苔藓/橄榄松绿
      dr = 0.16;
      dg = 0.1;
      db = -0.14;
    } else if (roll < 0.82) {
      // 深沉老林暗绿
      dr = -0.06;
      dg = -0.02;
      db = 0.02;
    } else {
      // 少量受风微枯的黄褐绿
      dr = 0.28;
      dg = 0.08;
      db = -0.22;
    }
  } else if (roll < 0.32) {
    // 向阳嫩黄绿
    dr = 0.18;
    dg = 0.14;
    db = -0.16;
  } else if (roll < 0.65) {
    // 浓郁深翠绿
    dr = -0.12;
    dg = 0.06;
    db = 0.08;
  } else if (roll < 0.86) {
    // 暖橄榄海岛绿
    dr = 0.12;
    dg = 0.04;
    db = -0.1;
  } else {
    // 微焦日晒暖绿
    dr = 0.24;
    dg = 0.06;
    db = -0.2;
  }

  const jitter = (rng() - 0.5) * 0.08;
  return [
    Math.min(1.36, Math.max(0.68, bright + dr + jitter)),
    Math.min(1.32, Math.max(0.7, bright + dg + jitter)),
    Math.min(1.34, Math.max(0.66, bright + db - jitter)),
  ];
}

function makeTreeEntry(x: number, y: number, baseScale: number, rng: () => number, isPine: boolean, maxTilt = 0.1): LocalFoliagePlacement {
  const widthJitter = 0.84 + rng() * 0.34;
  const heightJitter = 0.8 + rng() * 0.44;
  const [colorR, colorG, colorB] = makeFoliageTint(rng, isPine);
  return {
    x,
    y,
    scaleX: baseScale * widthJitter,
    scaleY: baseScale * widthJitter * (0.92 + rng() * 0.16),
    scaleZ: baseScale * heightJitter,
    angle: rng() * Math.PI * 2,
    tiltX: (rng() - 0.5) * maxTilt * 2,
    tiltY: (rng() - 0.5) * maxTilt * 2,
    colorR,
    colorG,
    colorB,
  };
}

function sampleFromGrovesOrInland(ctx: FoliagePlacementContext, groveBias: number, maxR = 0.74): { x: number; y: number } {
  const { zoneProfile, rWorld, rng } = ctx;
  if (zoneProfile.groves.length > 0 && rng() < groveBias) {
    const g = zoneProfile.groves[Math.floor(rng() * zoneProfile.groves.length)];
    const a = rng() * Math.PI * 2;
    const d = Math.sqrt(rng()) * g.radius * 1.05;
    return { x: g.x + Math.cos(a) * d, y: g.y + Math.sin(a) * d };
  }
  const a = rng() * Math.PI * 2;
  const r = Math.sqrt(rng()) * rWorld * maxR;
  return { x: Math.cos(a) * r, y: Math.sin(a) * r };
}

function canPlaceTallTree(ctx: FoliagePlacementContext, x: number, y: number, minSdf: number): boolean {
  const { item, shipyards, zoneProfile, rng, sdfAtLocal, surfaceAt } = ctx;
  if (sdfAtLocal(x, y) > minSdf) return false;
  if (isBlockedByShipyard(item, x, y, shipyards)) return false;
  if (isInsideZones(x, y, zoneProfile.clearings, 0.95) && rng() < 0.92) return false;
  if (isInsideZones(x, y, zoneProfile.rockZones, 0.9) && rng() < 0.88) return false;
  const surf = surfaceAt?.(x, y);
  // 真实地形约束：陡崖与高裸岩区禁止高大乔木生长，避免大树插在灰白裸岩脊上
  if (surf && (surf.slope > 0.24 || surf.rockMask > 0.5)) return false;
  return true;
}

function slopeGrowthFactor(surf: IslandSurfaceSample | undefined): number {
  if (!surf) return 1;
  if (surf.slope < 0.12 && surf.rockMask < 0.25) return 1.07;
  if (surf.slope > 0.18 || surf.rockMask > 0.35) return 0.88;
  return 1;
}

function placeCanopies(ctx: FoliagePlacementContext): LocalFoliagePlacement[] {
  const { scale, rWorld, density, scaleFactor, isPine, rng, surfaceAt } = ctx;
  const canopies: LocalFoliagePlacement[] = [];
  const target = Math.min(MAX_CANOPIES_PER_ISLAND, Math.max(2, Math.round((3.4 + scale * 4.2) * density)));
  const minGap = Math.max(18, rWorld * 0.11);
  for (let attempt = 0; attempt < target * 16 && canopies.length < target; attempt++) {
    const pt = sampleFromGrovesOrInland(ctx, 0.84, 0.72);
    if (!canPlaceTallTree(ctx, pt.x, pt.y, -0.24)) continue;
    if (isTooClose(pt.x, pt.y, canopies, minGap)) continue;
    const grow = slopeGrowthFactor(surfaceAt?.(pt.x, pt.y));
    canopies.push(makeTreeEntry(pt.x, pt.y, (0.82 + rng() * 0.36) * scaleFactor * grow, rng, isPine, 0.05));
  }
  return canopies;
}

function placePrimaryTrees(ctx: FoliagePlacementContext, canopies: readonly LocalFoliagePlacement[]): LocalFoliagePlacement[] {
  const { item, scale, rWorld, isPalm, isPine, density, scaleFactor, shipyards, zoneProfile, rng, sdfAtLocal, surfaceAt } = ctx;
  const primary: LocalFoliagePlacement[] = [];
  const target = Math.min(MAX_PRIMARY_PER_ISLAND, Math.max(2, Math.round((3.2 + scale * 4.0) * density)));
  const minGap = Math.max(17, rWorld * 0.11);

  for (let attempt = 0; attempt < target * 16 && primary.length < target; attempt++) {
    let x = 0;
    let y = 0;
    if (isPalm) {
      const theta = rng() * Math.PI * 2;
      const r = (0.5 + rng() * 0.38) * rWorld;
      x = Math.cos(theta) * r;
      y = Math.sin(theta) * r;
      const sdf = sdfAtLocal(x, y);
      if (sdf > -0.14 || (sdf < -0.52 && rng() < 0.72)) continue;
      if (isBlockedByShipyard(item, x, y, shipyards)) continue;
      if (isInsideZones(x, y, zoneProfile.rockZones, 0.85) && rng() < 0.82) continue;
    } else {
      const pt = sampleFromGrovesOrInland(ctx, 0.72, 0.8);
      x = pt.x;
      y = pt.y;
      if (!canPlaceTallTree(ctx, x, y, -0.18)) continue;
    }
    const surf = surfaceAt?.(x, y);
    if (surf && (surf.slope > 0.25 || surf.rockMask > 0.52)) continue;
    if (isTooClose(x, y, primary, minGap)) continue;
    if (isTooClose(x, y, canopies, minGap * 0.72)) continue;
    const entry = makeTreeEntry(x, y, (0.82 + rng() * 0.4) * scaleFactor * slopeGrowthFactor(surf), rng, isPine, 0.08);
    // 热带海岸椰树顺着海岸下坡向海面自然外倾
    if (isPalm && surf && surf.slope > 0.03) {
      entry.angle = Math.atan2(surf.ny, surf.nx) + (rng() - 0.5) * 0.9;
    }
    primary.push(entry);
  }
  return primary;
}

function placeSecondaryTrees(
  ctx: FoliagePlacementContext,
  primary: readonly LocalFoliagePlacement[],
  canopies: readonly LocalFoliagePlacement[],
): LocalFoliagePlacement[] {
  const { item, scale, rWorld, isPalm, isPine, density, scaleFactor, shipyards, rng, sdfAtLocal, surfaceAt } = ctx;
  const secondary: LocalFoliagePlacement[] = [];
  const target = Math.min(MAX_SECONDARY_PER_ISLAND, Math.max(1, Math.round((2.0 + scale * 2.8) * density)));
  const minGap = Math.max(20, rWorld * 0.13);

  for (let attempt = 0; attempt < target * 16 && secondary.length < target; attempt++) {
    let x = 0;
    let y = 0;
    if (isPalm) {
      const theta = rng() * Math.PI * 2;
      const r = (0.48 + rng() * 0.36) * rWorld;
      x = Math.cos(theta) * r;
      y = Math.sin(theta) * r;
      const sdf = sdfAtLocal(x, y);
      if (sdf > -0.15 || (sdf < -0.55 && rng() < 0.65)) continue;
      if (isBlockedByShipyard(item, x, y, shipyards)) continue;
    } else {
      const pt = sampleFromGrovesOrInland(ctx, 0.65, 0.78);
      x = pt.x;
      y = pt.y;
      if (!canPlaceTallTree(ctx, x, y, -0.2)) continue;
    }
    const surf = surfaceAt?.(x, y);
    if (surf && (surf.slope > 0.25 || surf.rockMask > 0.52)) continue;
    if (isTooClose(x, y, secondary, minGap)) continue;
    if (isTooClose(x, y, primary, minGap * 0.65)) continue;
    if (isTooClose(x, y, canopies, minGap * 0.75)) continue;
    const entry = makeTreeEntry(x, y, (0.84 + rng() * 0.36) * scaleFactor * slopeGrowthFactor(surf), rng, isPine, 0.07);
    if (isPalm && surf && surf.slope > 0.03) {
      entry.angle = Math.atan2(surf.ny, surf.nx) + (rng() - 0.5) * 1.1;
    }
    secondary.push(entry);
  }
  return secondary;
}

function placeStuntedTrees(ctx: FoliagePlacementContext, canopies: readonly LocalFoliagePlacement[]): LocalFoliagePlacement[] {
  const { item, scale, rWorld, isPine, scaleFactor, shipyards, style, zoneProfile, rng, sdfAtLocal, surfaceAt } = ctx;
  const stunted: LocalFoliagePlacement[] = [];
  const boost = zoneProfile.treeDensityMult < 0.75 ? 1.45 : 1.0;
  const target = Math.min(MAX_STUNTED_PER_ISLAND, Math.max(2, Math.round((2.2 + scale * 2.6) * boost * style.profile.treeDensity)));
  const minGap = Math.max(15, rWorld * 0.1);

  for (let attempt = 0; attempt < target * 16 && stunted.length < target; attempt++) {
    let x = 0;
    let y = 0;
    if (zoneProfile.rockZones.length > 0 && rng() < 0.42) {
      const rz = zoneProfile.rockZones[Math.floor(rng() * zoneProfile.rockZones.length)];
      const a = rng() * Math.PI * 2;
      const d = rz.radius * (0.7 + rng() * 0.6);
      x = rz.x + Math.cos(a) * d;
      y = rz.y + Math.sin(a) * d;
    } else {
      const a = rng() * Math.PI * 2;
      const r = (0.42 + rng() * 0.44) * rWorld;
      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
    }
    if (sdfAtLocal(x, y) > -0.15) continue;
    if (isBlockedByShipyard(item, x, y, shipyards)) continue;
    const surf = surfaceAt?.(x, y);
    // 矮松/海岸小乔木耐风耐岩，可长到较陡岩坡边缘，但避开垂直绝壁
    if (surf && surf.slope > 0.36) continue;
    if (isTooClose(x, y, stunted, minGap)) continue;
    if (isTooClose(x, y, canopies, minGap * 0.75)) continue;
    const entry = makeTreeEntry(x, y, (0.78 + rng() * 0.4) * Math.min(1.12, scaleFactor), rng, isPine, 0.1);
    if (surf && surf.slope > 0.06) {
      entry.angle = Math.atan2(surf.ny, surf.nx) + (rng() - 0.5) * 1.2;
    }
    stunted.push(entry);
  }
  return stunted;
}

function placeBushes(ctx: FoliagePlacementContext, hosts: readonly LocalFoliagePlacement[]): LocalFoliagePlacement[] {
  const { item, scale, rWorld, isPine, shipyards, style, zoneProfile, rng, sdfAtLocal, surfaceAt, rockAnchors } = ctx;
  const bushes: LocalFoliagePlacement[] = [];
  const bushDensity = zoneProfile.bushDensityMult * style.profile.bushDensity;
  const target = Math.min(MAX_BUSHES_PER_ISLAND, Math.max(4, Math.round((5 + scale * 5.2) * bushDensity)));

  for (let attempt = 0; attempt < target * 8 && bushes.length < target; attempt++) {
    let x = 0;
    let y = 0;
    const roll = rng();
    if (rockAnchors.length > 0 && roll < 0.24) {
      // 岩植共生：灌木自然依附在露头岩根部背风侧
      const rk = rockAnchors[Math.floor(rng() * rockAnchors.length)];
      const a = rng() * Math.PI * 2;
      const d = 7 + rng() * 8;
      x = rk.x + Math.cos(a) * d;
      y = rk.y + Math.sin(a) * d;
    } else if (hosts.length > 0 && roll < 0.78) {
      const host = hosts[Math.floor(rng() * hosts.length)];
      const a = rng() * Math.PI * 2;
      const d = 7 + rng() * 14;
      x = host.x + Math.cos(a) * d;
      y = host.y + Math.sin(a) * d;
    } else if (zoneProfile.clearings.length > 0 && roll < 0.9) {
      const cl = zoneProfile.clearings[Math.floor(rng() * zoneProfile.clearings.length)];
      const a = rng() * Math.PI * 2;
      const d = cl.radius * (0.65 + rng() * 0.45);
      x = cl.x + Math.cos(a) * d;
      y = cl.y + Math.sin(a) * d;
    } else {
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * rWorld * 0.84;
      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
    }
    if (sdfAtLocal(x, y) > -0.15) continue;
    if (isBlockedByShipyard(item, x, y, shipyards)) continue;
    const surf = surfaceAt?.(x, y);
    if (surf && (surf.slope > 0.36 || surf.rockMask > 0.72)) continue;
    const [cr, cg, cb] = makeFoliageTint(rng, isPine);
    const bs = 0.68 + rng() * 0.68;
    bushes.push({
      x,
      y,
      scaleX: bs * (0.86 + rng() * 0.34),
      scaleY: bs * (0.86 + rng() * 0.34),
      scaleZ: bs * (0.76 + rng() * 0.42),
      angle: rng() * Math.PI * 2,
      tiltX: (rng() - 0.5) * 0.1,
      tiltY: (rng() - 0.5) * 0.1,
      colorR: cr,
      colorG: cg,
      colorB: cb,
    });
  }
  return bushes;
}

function placeAccents(ctx: FoliagePlacementContext): LocalFoliagePlacement[] {
  const { item, scale, rWorld, isPalm, isPine, shipyards, zoneProfile, rng, sdfAtLocal } = ctx;
  const accents: LocalFoliagePlacement[] = [];
  const target = Math.min(MAX_ACCENTS_PER_ISLAND, Math.max(1, Math.round((1.2 + scale * 1.4) * zoneProfile.rockDensityMult)));

  for (let attempt = 0; attempt < target * 10 && accents.length < target; attempt++) {
    let x = 0;
    let y = 0;
    if (isPine && zoneProfile.rockZones.length > 0 && rng() < 0.65) {
      const rz = zoneProfile.rockZones[Math.floor(rng() * zoneProfile.rockZones.length)];
      const a = rng() * Math.PI * 2;
      const d = rz.radius * (0.35 + rng() * 0.75);
      x = rz.x + Math.cos(a) * d;
      y = rz.y + Math.sin(a) * d;
    } else {
      const a = rng() * Math.PI * 2;
      const r = (isPalm ? 0.62 + rng() * 0.24 : 0.35 + rng() * 0.45) * rWorld;
      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
    }
    if (sdfAtLocal(x, y) > -0.14) continue;
    if (isBlockedByShipyard(item, x, y, shipyards)) continue;
    if (isTooClose(x, y, accents, 24)) continue;
    const s = (0.78 + rng() * 0.44) * Math.min(1.15, Math.max(0.75, scale));
    const v = 0.88 + rng() * 0.22;
    accents.push({
      x,
      y,
      scaleX: s,
      scaleY: s,
      scaleZ: s * (0.85 + rng() * 0.35),
      angle: rng() * Math.PI * 2,
      tiltX: (rng() - 0.5) * 0.18,
      tiltY: (rng() - 0.5) * 0.18,
      colorR: v,
      colorG: v,
      colorB: v,
    });
  }
  return accents;
}

function placeGrassTufts(ctx: FoliagePlacementContext, hosts: readonly LocalFoliagePlacement[]): LocalFoliagePlacement[] {
  const { item, scale, rWorld, isPine, shipyards, style, zoneProfile, rng, sdfAtLocal, surfaceAt, rockAnchors } = ctx;
  const grass: LocalFoliagePlacement[] = [];
  const target = Math.min(MAX_GRASS_PER_ISLAND, Math.max(10, Math.round((12 + scale * 11) * style.profile.bushDensity)));

  for (let attempt = 0; attempt < target * 6 && grass.length < target; attempt++) {
    let x = 0;
    let y = 0;
    const roll = rng();
    if (rockAnchors.length > 0 && roll < 0.24) {
      const rk = rockAnchors[Math.floor(rng() * rockAnchors.length)];
      const a = rng() * Math.PI * 2;
      const d = 5 + rng() * 8;
      x = rk.x + Math.cos(a) * d;
      y = rk.y + Math.sin(a) * d;
    } else if (hosts.length > 0 && roll < 0.58) {
      const h = hosts[Math.floor(rng() * hosts.length)];
      const a = rng() * Math.PI * 2;
      const d = 4.5 + rng() * 11;
      x = h.x + Math.cos(a) * d;
      y = h.y + Math.sin(a) * d;
    } else if (zoneProfile.clearings.length > 0 && roll < 0.82) {
      const cl = zoneProfile.clearings[Math.floor(rng() * zoneProfile.clearings.length)];
      const a = rng() * Math.PI * 2;
      const d = Math.sqrt(rng()) * cl.radius * 1.05;
      x = cl.x + Math.cos(a) * d;
      y = cl.y + Math.sin(a) * d;
    } else {
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * rWorld * 0.85;
      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
    }
    if (sdfAtLocal(x, y) > -0.14) continue;
    if (isBlockedByShipyard(item, x, y, shipyards)) continue;
    const surf = surfaceAt?.(x, y);
    if (surf && (surf.profile < 0.08 || surf.rockMask > 0.65)) continue;
    const [cr, cg, cb] = makeFoliageTint(rng, isPine);
    const s = 0.72 + rng() * 0.78;
    grass.push({
      x,
      y,
      scaleX: s * (0.85 + rng() * 0.35),
      scaleY: s * (0.85 + rng() * 0.35),
      scaleZ: s * (0.75 + rng() * 0.55),
      angle: rng() * Math.PI * 2,
      tiltX: (rng() - 0.5) * 0.12,
      tiltY: (rng() - 0.5) * 0.12,
      colorR: cr,
      colorG: cg,
      colorB: cb,
    });
  }
  return grass;
}

function placeWildflowers(ctx: FoliagePlacementContext, hosts: readonly LocalFoliagePlacement[]): LocalFoliagePlacement[] {
  const { item, scale, rWorld, shipyards, zoneProfile, rng, sdfAtLocal, surfaceAt } = ctx;
  const flowers: LocalFoliagePlacement[] = [];
  const target = Math.min(MAX_FLOWERS_PER_ISLAND, Math.max(3, Math.round((3.5 + scale * 3.8) * zoneProfile.bushDensityMult)));

  for (let attempt = 0; attempt < target * 10 && flowers.length < target; attempt++) {
    let x = 0;
    let y = 0;
    if (zoneProfile.clearings.length > 0 && rng() < 0.62) {
      const cl = zoneProfile.clearings[Math.floor(rng() * zoneProfile.clearings.length)];
      const a = rng() * Math.PI * 2;
      const d = Math.sqrt(rng()) * cl.radius * 0.95;
      x = cl.x + Math.cos(a) * d;
      y = cl.y + Math.sin(a) * d;
    } else if (hosts.length > 0 && rng() < 0.6) {
      const h = hosts[Math.floor(rng() * hosts.length)];
      const a = rng() * Math.PI * 2;
      const d = 8 + rng() * 12;
      x = h.x + Math.cos(a) * d;
      y = h.y + Math.sin(a) * d;
    } else {
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * rWorld * 0.78;
      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
    }
    if (sdfAtLocal(x, y) > -0.17) continue;
    if (isBlockedByShipyard(item, x, y, shipyards)) continue;
    const surf = surfaceAt?.(x, y);
    if (surf && (surf.profile < 0.12 || surf.rockMask > 0.42 || surf.slope > 0.24)) continue;
    if (isTooClose(x, y, flowers, 14)) continue;
    const s = 0.76 + rng() * 0.62;
    const v = 0.88 + rng() * 0.26;
    const warm = (rng() - 0.5) * 0.16;
    flowers.push({
      x,
      y,
      scaleX: s * (0.9 + rng() * 0.25),
      scaleY: s * (0.9 + rng() * 0.25),
      scaleZ: s * (0.85 + rng() * 0.3),
      angle: rng() * Math.PI * 2,
      tiltX: (rng() - 0.5) * 0.08,
      tiltY: (rng() - 0.5) * 0.08,
      colorR: Math.min(1.25, Math.max(0.78, v + warm)),
      colorG: Math.min(1.25, Math.max(0.78, v)),
      colorB: Math.min(1.25, Math.max(0.78, v - warm * 0.8)),
    });
  }
  return flowers;
}

/** 在岛上按岛屿疏密性格、真实地形坡度/裸岩场与岩植共生关系放置全家族植被 */
export function placeIslandFoliage(
  item: TerrainItem,
  islandRadius: number,
  shipyards: readonly TerrainItem[],
  style: TerrainStyle,
  profile?: IslandZoneProfile,
  surfaceAt?: (lx: number, ly: number) => IslandSurfaceSample,
  rockAnchors: readonly { x: number; y: number }[] = [],
): IslandFoliagePlacements {
  const scale = item.scale ?? 1;
  const seed = item.seed ?? 0;
  const rot = item.rotation ?? 0;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const rWorld = Math.max(1, islandRadius * scale);
  const zoneProfile = profile ?? buildIslandZoneProfile(item, islandRadius, shipyards);
  const isPalm = style.palette.foliageKind === "palm";

  const ctx: FoliagePlacementContext = {
    item,
    scale,
    rWorld,
    isPalm,
    isPine: !isPalm,
    density: zoneProfile.treeDensityMult * style.profile.treeDensity,
    scaleFactor: Math.min(1.2, Math.max(0.76, scale)) * zoneProfile.treeScaleBias,
    shipyards,
    style,
    zoneProfile,
    rng: makeRng(seed + 103),
    sdfAtLocal: (lx, ly) => {
      const rx = cosR * lx + sinR * ly;
      const ry = -sinR * lx + cosR * ly;
      return islandSdfNormalized(rx / rWorld, -ry / rWorld, seed, item.lobes);
    },
    surfaceAt,
    rockAnchors,
  };

  const canopies = scale >= TREE_MIN_SCALE ? placeCanopies(ctx) : [];
  const primary = scale >= TREE_MIN_SCALE ? placePrimaryTrees(ctx, canopies) : [];
  const secondary = scale >= TREE_MIN_SCALE ? placeSecondaryTrees(ctx, primary, canopies) : [];
  const stunted = scale >= TREE_MIN_SCALE ? placeStuntedTrees(ctx, canopies) : [];
  const treeHosts = [...canopies, ...primary, ...secondary, ...stunted];
  const bushes = placeBushes(ctx, treeHosts);
  const accents = placeAccents(ctx);
  const grass = placeGrassTufts(ctx, treeHosts);
  const flowers = placeWildflowers(ctx, treeHosts);

  return { primary, secondary, canopies, stunted, bushes, accents, grass, flowers };
}

// ============================================================================
// ThinInstance 批量网格构建
// ============================================================================

/** 建第一主树种合批网格（寒带尖塔云杉 / 热带弯干椰树） */
export function createTreeForest(
  name: string,
  scene: Scene,
  renderingGroupId: number,
  instances: readonly PropInstance[],
  style: TerrainStyle = TROPICAL_STYLE,
  sharedMaterial?: Material,
): Mesh | null {
  if (instances.length === 0) return null;
  const isPine = style.palette.foliageKind === "pine";
  const proto = isPine ? createSpireSprucePrototype(`${name}_spruceProto`, scene, style) : createPalmPrototype(`${name}_palmProto`, scene, style);
  return createThinInstanceBatch(name, scene, proto, renderingGroupId, instances, true, sharedMaterial);
}

/** 建第二主树种合批网格（寒带宽冠老松 / 热带双株丛生椰树） */
export function createSecondaryTreeForest(
  name: string,
  scene: Scene,
  renderingGroupId: number,
  instances: readonly PropInstance[],
  style: TerrainStyle = TROPICAL_STYLE,
  sharedMaterial?: Material,
): Mesh | null {
  if (instances.length === 0) return null;
  const isPine = style.palette.foliageKind === "pine";
  const proto = isPine
    ? createBroadPinePrototype(`${name}_broadPineProto`, scene, style)
    : createTwinPalmPrototype(`${name}_twinPalmProto`, scene, style);
  return createThinInstanceBatch(name, scene, proto, renderingGroupId, instances, true, sharedMaterial);
}

/** 建内陆林冠合批网格（寒带混交云杉-松林簇 / 热带雨林宽冠大乔木） */
export function createCanopyForest(
  name: string,
  scene: Scene,
  renderingGroupId: number,
  instances: readonly PropInstance[],
  style: TerrainStyle = TROPICAL_STYLE,
  sharedMaterial?: Material,
): Mesh | null {
  if (instances.length === 0) return null;
  const isPine = style.palette.foliageKind === "pine";
  const proto = isPine
    ? createBorealCopsePrototype(`${name}_copseProto`, scene, style)
    : createTropicalCanopyPrototype(`${name}_canopyProto`, scene, style);
  return createThinInstanceBatch(name, scene, proto, renderingGroupId, instances, true, sharedMaterial);
}

/** 建过渡/边缘树种合批网格（寒带风剪矮松 / 热带海岸阔叶小乔木） */
export function createStuntedTreeForest(
  name: string,
  scene: Scene,
  renderingGroupId: number,
  instances: readonly PropInstance[],
  style: TerrainStyle = TROPICAL_STYLE,
  sharedMaterial?: Material,
): Mesh | null {
  if (instances.length === 0) return null;
  const isPine = style.palette.foliageKind === "pine";
  const proto = isPine
    ? createDwarfPinePrototype(`${name}_dwarfPineProto`, scene, style)
    : createTropicalCoastalTreePrototype(`${name}_coastalTreeProto`, scene, style);
  return createThinInstanceBatch(name, scene, proto, renderingGroupId, instances, true, sharedMaterial);
}

/** 建灌木丛合批网格 */
export function createBushForest(
  name: string,
  scene: Scene,
  renderingGroupId: number,
  instances: readonly PropInstance[],
  style: TerrainStyle = TROPICAL_STYLE,
  sharedMaterial?: Material,
): Mesh | null {
  if (instances.length === 0) return null;
  const proto = createBushPrototype(`${name}_bushProto`, scene, style);
  return createThinInstanceBatch(name, scene, proto, renderingGroupId, instances, true, sharedMaterial);
}

/** 建点缀物合批网格（寒带倒木树桩 / 热带海滩倒木蕨丛） */
export function createAccentForest(
  name: string,
  scene: Scene,
  renderingGroupId: number,
  instances: readonly PropInstance[],
  style: TerrainStyle = TROPICAL_STYLE,
  sharedMaterial?: Material,
): Mesh | null {
  if (instances.length === 0) return null;
  const isPine = style.palette.foliageKind === "pine";
  const proto = isPine
    ? createBorealSnagPrototype(`${name}_snagProto`, scene, style)
    : createTropicalAccentPrototype(`${name}_driftwoodProto`, scene, style);
  return createThinInstanceBatch(name, scene, proto, renderingGroupId, instances, true, sharedMaterial);
}

/** 建 3D 野草/芦苇簇合批网格 */
export function createGrassForest(
  name: string,
  scene: Scene,
  renderingGroupId: number,
  instances: readonly PropInstance[],
  style: TerrainStyle = TROPICAL_STYLE,
  sharedMaterial?: Material,
): Mesh | null {
  if (instances.length === 0) return null;
  const proto = createGrassTuftPrototype(`${name}_grassProto`, scene, style);
  return createThinInstanceBatch(name, scene, proto, renderingGroupId, instances, true, sharedMaterial);
}

/** 建低矮花丛/石楠点缀合批网格 */
export function createWildflowerForest(
  name: string,
  scene: Scene,
  renderingGroupId: number,
  instances: readonly PropInstance[],
  style: TerrainStyle = TROPICAL_STYLE,
  sharedMaterial?: Material,
): Mesh | null {
  if (instances.length === 0) return null;
  const proto = createWildflowerPrototype(`${name}_flowerProto`, scene, style);
  return createThinInstanceBatch(name, scene, proto, renderingGroupId, instances, true, sharedMaterial);
}
