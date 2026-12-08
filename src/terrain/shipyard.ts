// 船厂：一半在岸上（码头 / 船台 / 吊车 / 旗杆），一半在水里（船坞）。
//
// 静态主体（码头、仓库、堆场、吊车基座、旗杆、船坞框）合并到 terrainBatch_shipyard；
// 长期动画部件（左右晃动的龙门吊臂、迎风飘动的阵营旗帜）由 createShipyardCraneMesh /
// createShipyardFlagMesh 独立生成，在 render.ts 中只更新 Transform 旋转，零帧率开销。
import { Color3, Mesh, MeshBuilder, type Scene, StandardMaterial, VertexBuffer } from "@babylonjs/core";
import { SHIPYARD_LAND_BOXES, shipyardBoxLocal, shipyardZoneLocal, type ShipyardBox } from "./shipyard-zone";
import type { TerrainSpec } from "./spec";
import type { TerrainItem } from "./types";

// 静态设施配色
const QUAY_COLOR = Color3.FromHexString("#9299a2");
const QUAY_TRIM = Color3.FromHexString("#d6a33a");
const FENDER_COLOR = Color3.FromHexString("#2e343b");
const SHED_COLOR = Color3.FromHexString("#6a737d");
const SHED_ROOF = Color3.FromHexString("#858e98");
const CRATE_WARM = Color3.FromHexString("#9e6b43");
const CRATE_COOL = Color3.FromHexString("#4b6c80");
const CRANE_COLOR = Color3.FromHexString("#d9a13b");
const CRANE_DARK = Color3.FromHexString("#3a4149");
const BEACON_COLOR = Color3.FromHexString("#ff5b4d");
const POLE_COLOR = Color3.FromHexString("#cfd6de");
const ZONE_COLOR = Color3.FromHexString("#7fe3ff");

// 阵营旗帜配色（与 create-ship.ts 保持一致）
const FLAG_COLORS: Record<"red" | "blue", { light: Color3; dark: Color3 }> = {
  red: { light: Color3.FromHexString("#ff7b6b"), dark: Color3.FromHexString("#b8322a") },
  blue: { light: Color3.FromHexString("#7cc4ff"), dark: Color3.FromHexString("#1d5c9e") },
};

interface LandRenderSpec {
  height: number;
  z: number;
  color: Color3;
}

/** 独立动画部件及其在船厂局部坐标系下的挂点 */
export interface ShipyardPartMesh {
  mesh: Mesh;
  localX: number;
  localY: number;
  localZ: number;
}

function paintSolid(mesh: Mesh, color: Color3): void {
  const count = mesh.getTotalVertices();
  const colors = Array.from({ length: count }, () => [color.r, color.g, color.b, 1]).flat();
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  mesh.useVertexColors = true;
}

function addBox(scene: Scene, name: string, width: number, depth: number, height: number, x: number, y: number, z: number, color: Color3): Mesh {
  const box = MeshBuilder.CreateBox(name, { width, height: depth, depth: height }, scene);
  box.position.set(x, y, z);
  paintSolid(box, color);
  return box;
}

function addLocalBox(scene: Scene, name: string, box: { minX: number; maxX: number; minY: number; maxY: number }, spec: LandRenderSpec): Mesh {
  return addBox(
    scene,
    name,
    box.maxX - box.minX,
    box.maxY - box.minY,
    spec.height,
    (box.minX + box.maxX) / 2,
    (box.minY + box.maxY) / 2,
    spec.z,
    spec.color,
  );
}

function landRenderSpecs(height: number): Record<ShipyardBox["id"], LandRenderSpec> {
  const shedHeight = height * 0.52;
  const craneHeight = height * 0.88;
  return {
    quay: { height: 6, z: -7, color: QUAY_COLOR },
    shedTop: { height: shedHeight, z: -4 - shedHeight / 2, color: SHED_COLOR },
    shedBottom: { height: shedHeight, z: -4 - shedHeight / 2, color: SHED_COLOR },
    crane: { height: craneHeight, z: -4 - craneHeight / 2, color: CRANE_COLOR },
  };
}

// 旗杆在船厂局部坐标系下的位置
function flagAnchor(r: number, h: number): { x: number; y: number; topZ: number } {
  const poleH = h * 0.95;
  return { x: r * 0.72, y: -r * 0.46, topZ: -10 - poleH };
}

/**
 * 建一座船厂静态主体（码头、仓库屋脊、堆场、吊车基座、旗杆、船坞框）
 */
export function createShipyardMesh(name: string, scene: Scene, spec: TerrainSpec, item: TerrainItem): Mesh {
  const r = spec.radius;
  const h = spec.height;
  const specs = landRenderSpecs(h);
  const team = item.team ?? "blue";
  const teamColors = FLAG_COLORS[team];

  const parts: Mesh[] = SHIPYARD_LAND_BOXES.map((box) => addLocalBox(scene, `${name}_${box.id}`, shipyardBoxLocal(box, r), specs[box.id]));

  // 码头临水防撞护舷、安全黄线、阵营识别边条与系缆桩
  const quayBoxSpec = SHIPYARD_LAND_BOXES.find((box) => box.id === "quay");
  if (quayBoxSpec) {
    const quay = shipyardBoxLocal(quayBoxSpec, r);
    const quayD = quay.maxY - quay.minY;
    parts.push(
      addBox(scene, `${name}_fender`, r * 0.04, quayD, 3.2, quay.maxX + r * 0.015, 0, -5.5, FENDER_COLOR),
      addBox(scene, `${name}_safety`, r * 0.035, quayD * 0.94, 0.8, quay.maxX - r * 0.04, 0, -10.2, QUAY_TRIM),
      addBox(scene, `${name}_teamQuayStripe`, r * 0.025, quayD * 0.6, 0.9, quay.maxX - r * 0.09, 0, -10.3, teamColors.dark),
    );
    for (const frac of [-0.42, -0.18, 0.18, 0.42]) {
      parts.push(addBox(scene, `${name}_bollard_${frac}`, r * 0.035, r * 0.035, 2.6, quay.maxX - r * 0.04, quayD * frac, -11.3, CRANE_DARK));
    }
    // 码头栈桥支撑桩柱
    for (const frac of [-0.48, -0.25, 0, 0.25, 0.48]) {
      parts.push(addBox(scene, `${name}_piling_${frac}`, r * 0.045, r * 0.045, 5.5, quay.maxX + r * 0.01, quayD * frac, -2.5, CRANE_DARK));
    }
  }

  // 两座仓库屋脊天窗、通风口、大门与阵营屋檐饰条
  for (const id of ["shedTop", "shedBottom"] as const) {
    const boxSpec = SHIPYARD_LAND_BOXES.find((box) => box.id === id);
    if (!boxSpec) continue;
    const b = shipyardBoxLocal(boxSpec, r);
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    const bw = b.maxX - b.minX;
    const bd = b.maxY - b.minY;
    const roofZ = -4 - specs[id].height;
    parts.push(
      addBox(scene, `${name}_${id}_ridge`, bw * 0.92, bd * 0.55, 4.5, cx, cy, roofZ - 2.2, SHED_ROOF),
      addBox(scene, `${name}_${id}_trim`, bw * 0.94, bd * 0.14, 1.4, cx, cy, roofZ - 4.6, teamColors.light),
      addBox(scene, `${name}_${id}_vent0`, bw * 0.1, bd * 0.14, 2.2, cx - bw * 0.22, cy, roofZ - 4.8, CRANE_DARK),
      addBox(scene, `${name}_${id}_vent1`, bw * 0.1, bd * 0.14, 2.2, cx + bw * 0.22, cy, roofZ - 4.8, CRANE_DARK),
      addBox(
        scene,
        `${name}_${id}_door`,
        r * 0.025,
        bd * 0.48,
        specs[id].height * 0.62,
        b.maxX + r * 0.008,
        cy,
        -4 - specs[id].height * 0.31,
        CRANE_DARK,
      ),
    );
  }
  // 码头集装箱堆场（保留中性工业色，仅一个集装箱带阵营色）
  parts.push(
    addBox(scene, `${name}_crate0`, r * 0.12, r * 0.07, 4.2, r * 0.36, -r * 0.04, -12, CRATE_WARM),
    addBox(scene, `${name}_crate1`, r * 0.1, r * 0.07, 4.2, r * 0.5, r * 0.03, -12, CRATE_COOL),
    addBox(scene, `${name}_crate2`, r * 0.1, r * 0.06, 3.8, r * 0.38, r * 0.05, -12, teamColors.dark),
    addBox(scene, `${name}_crateTop`, r * 0.08, r * 0.05, 3.2, r * 0.36, -r * 0.04, -15.6, SHED_ROOF),
  );

  // 吊车底座转盘
  const craneBoxSpec = SHIPYARD_LAND_BOXES.find((box) => box.id === "crane");
  if (!craneBoxSpec) throw new Error("[terrain] 船厂缺少 crane 占地定义");
  const craneBox = shipyardBoxLocal(craneBoxSpec, r);
  const craneCx = (craneBox.minX + craneBox.maxX) / 2;
  const craneCy = (craneBox.minY + craneBox.maxY) / 2;
  parts.push(addBox(scene, `${name}_turntable`, r * 0.15, r * 0.15, 3, craneCx, craneCy, -4 - specs.crane.height - 1.5, CRANE_DARK));

  // 阵营旗杆（银灰杆 + 金色顶珠）
  const anchor = flagAnchor(r, h);
  const poleH = h * 0.95;
  const pole = MeshBuilder.CreateCylinder(`${name}_pole`, { diameter: r * 0.024, height: poleH, tessellation: 6 }, scene);
  pole.rotation.x = -Math.PI / 2;
  pole.position.set(anchor.x, anchor.y, -10 - poleH / 2);
  paintSolid(pole, POLE_COLOR);
  parts.push(pole, addBox(scene, `${name}_finial`, r * 0.04, r * 0.04, r * 0.04, anchor.x, anchor.y, anchor.topZ - 1.2, CRANE_COLOR));

  // 水面船坞检测区：亮青色框 + 四角系泊桩
  const zone = shipyardZoneLocal(r);
  const bar = r * 0.045;
  const zoneZ = -0.6;
  const zoneW = zone.maxX - zone.minX;
  const zoneD = zone.maxY - zone.minY;
  const zoneCx = (zone.minX + zone.maxX) / 2;
  const zoneCy = (zone.minY + zone.maxY) / 2;
  parts.push(
    addBox(scene, `${name}_zoneTop`, zoneW, bar, 1.2, zoneCx, zone.minY, zoneZ, ZONE_COLOR),
    addBox(scene, `${name}_zoneBottom`, zoneW, bar, 1.2, zoneCx, zone.maxY, zoneZ, ZONE_COLOR),
    addBox(scene, `${name}_zoneLeft`, bar, zoneD, 1.2, zone.minX, zoneCy, zoneZ, ZONE_COLOR),
    addBox(scene, `${name}_zoneRight`, bar, zoneD, 1.2, zone.maxX, zoneCy, zoneZ, ZONE_COLOR),
  );
  for (const dx of [zone.minX + r * 0.08, zone.maxX - r * 0.06]) {
    for (const dy of [zone.minY, zone.maxY]) {
      parts.push(
        addBox(scene, `${name}_dolphin_${dx}_${dy}`, r * 0.08, r * 0.08, 4, dx, dy, -2, FENDER_COLOR),
        addBox(scene, `${name}_dolphinCap_${dx}_${dy}`, r * 0.055, r * 0.055, 1.1, dx, dy, -4.5, teamColors.light),
      );
    }
  }

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
  if (!merged) throw new Error(`[terrain] 船厂网格合并失败: ${name}`);
  merged.name = name;
  return merged;
}

/**
 * 建可左右旋转晃动的龙门吊臂（以旋转中心为原点）
 */
export function createShipyardCraneMesh(name: string, scene: Scene, spec: TerrainSpec, item?: TerrainItem): ShipyardPartMesh {
  const r = spec.radius;
  const h = spec.height;
  const teamColors = FLAG_COLORS[item?.team ?? "blue"];
  const craneBoxSpec = SHIPYARD_LAND_BOXES.find((box) => box.id === "crane");
  if (!craneBoxSpec) throw new Error("[terrain] 船厂缺少 crane 占地定义");
  const craneBox = shipyardBoxLocal(craneBoxSpec, r);
  const craneCx = (craneBox.minX + craneBox.maxX) / 2;
  const craneCy = (craneBox.minY + craneBox.maxY) / 2;
  const jibZ = -4 - h * 0.88 - 3.5;

  const parts: Mesh[] = [
    // 主悬臂（向水面 +X 伸出）与配重尾臂（向 -X 伸出）
    addBox(scene, `${name}_boom`, r * 0.78, r * 0.055, r * 0.055, r * 0.18, 0, 0, CRANE_COLOR),
    addBox(scene, `${name}_counterweight`, r * 0.16, r * 0.11, r * 0.08, -r * 0.2, 0, 0, CRANE_DARK),
    addBox(scene, `${name}_cwStripe`, r * 0.14, r * 0.12, r * 0.025, -r * 0.2, 0, -r * 0.035, teamColors.light),
    // 驾驶室与顶塔警示灯
    addBox(scene, `${name}_cab`, r * 0.11, r * 0.1, r * 0.08, r * 0.08, r * 0.05, 2, CRANE_COLOR),
    addBox(scene, `${name}_cabRoof`, r * 0.09, r * 0.09, r * 0.02, r * 0.08, r * 0.05, -r * 0.03, teamColors.dark),
    addBox(scene, `${name}_towerTop`, r * 0.06, r * 0.06, r * 0.09, 0, 0, -r * 0.05, CRANE_COLOR),
    addBox(scene, `${name}_beacon`, r * 0.035, r * 0.035, r * 0.035, 0, 0, -r * 0.1, BEACON_COLOR),
    // 悬垂吊索与吊钩
    addBox(scene, `${name}_cable`, r * 0.018, r * 0.018, r * 0.18, r * 0.52, 0, r * 0.09, CRANE_DARK),
    addBox(scene, `${name}_hook`, r * 0.045, r * 0.045, r * 0.045, r * 0.52, 0, r * 0.18, CRANE_COLOR),
  ];

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
  if (!merged) throw new Error(`[terrain] 龙门吊臂网格合并失败: ${name}`);
  merged.name = name;
  return { mesh: merged, localX: craneCx, localY: craneCy, localZ: jibZ };
}

/**
 * 建迎风飘动的阵营旗帜（以旗杆顶端为原点）
 */
export function createShipyardFlagMesh(name: string, scene: Scene, spec: TerrainSpec, item: TerrainItem): ShipyardPartMesh {
  const r = spec.radius;
  const h = spec.height;
  const anchor = flagAnchor(r, h);
  const team = item.team ?? "blue";
  const palette = FLAG_COLORS[team];

  // 两段微折旗面，转动时呈现飘扬波浪感
  const seg1 = addBox(scene, `${name}_f0`, r * 0.15, r * 0.015, r * 0.11, r * 0.08, 0, r * 0.05, palette.light);
  const seg2 = addBox(scene, `${name}_f1`, r * 0.13, r * 0.015, r * 0.09, r * 0.2, r * 0.025, r * 0.05, palette.dark);
  seg2.rotation.z = 0.18;

  const merged = Mesh.MergeMeshes([seg1, seg2], true, true, undefined, false, false);
  if (!merged) throw new Error(`[terrain] 船厂旗帜网格合并失败: ${name}`);
  merged.name = name;
  return { mesh: merged, localX: anchor.x, localY: anchor.y, localZ: anchor.topZ };
}

/** 船厂材质：白色底 + 顶点色 + 受光（和岛屿同一套思路，斜视角才有体积感） */
export function createShipyardMaterial(name: string, scene: Scene): StandardMaterial {
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = Color3.White();
  material.specularColor = Color3.Black();
  material.emissiveColor = Color3.Black();
  material.backFaceCulling = false;
  return material;
}
