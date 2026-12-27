// 舰船双旗（军舰旗 + 长旒）3D 网格与轻柔飘动动画。
// 配色严格使用标准阵营色（红 / 蓝），不受舰船个体色相偏移（ship.light / ship.dark）影响。
import { Color3, Mesh, MeshBuilder, type StandardMaterial, TransformNode, VertexBuffer, VertexData, type Scene } from "@babylonjs/core";
import { createLitVertexMaterial } from "../weapons";
import { getShipClassSpec, type ShipClassId, type ShipClassSpec } from "./ship-class";
import { getDeckSurfaceZAtX, type ShipHullSpec } from "./hull-spec";

export interface ShipFlagColors {
  main: Color3;
  trim: Color3;
  shade: Color3;
}

// 标准阵营旗帜色（不读取舰船偏移色）
const STANDARD_FLAG_COLORS: Record<"red" | "blue", ShipFlagColors> = {
  red: {
    main: Color3.FromHexString("#dc352e"),
    trim: Color3.FromHexString("#f4ebe6"),
    shade: Color3.FromHexString("#b5231e"),
  },
  blue: {
    main: Color3.FromHexString("#2272e0"),
    trim: Color3.FromHexString("#eaf2fb"),
    shade: Color3.FromHexString("#1654ab"),
  },
};

const STAFF_COLOR = Color3.FromHexString("#b5bcc4");

export interface FlagShipDescriptor {
  name: string;
  team: "red" | "blue";
  shipClass?: ShipClassId;
  spec?: Pick<ShipClassSpec, "hull">;
  hull?: ShipHullSpec;
  len: number;
  wid: number;
}

export interface ShipFlagsVisual {
  root: TransformNode;
  ensignPivot: TransformNode | null;
  pennantPivot: TransformNode;
  material: StandardMaterial;
  staffMaterial: StandardMaterial;
  sync(timeSec: number, phase: number, darken: number, flash: number, alpha: number): void;
  dispose(): void;
}

function resolveHull(ship: FlagShipDescriptor): ShipHullSpec {
  if (ship.hull) return ship.hull;
  const spec = ship.spec ?? getShipClassSpec(ship.shipClass ?? "torpedoBoat");
  return spec.hull;
}

/** 根据舰体模块布局定位最高桅杆顶部（用于挂载长旒） */
function resolveMainMastTop(
  ship: FlagShipDescriptor,
  len: number,
  wid: number,
  zDeckTop: number,
  shipSize: number,
): { x: number; y: number; zTop: number } {
  const hull = resolveHull(ship);
  const anchors = new Map<string, { x: number; zTop: number }>();
  let best: { x: number; y: number; zTop: number } | null = null;

  for (const mod of hull.modules) {
    const parent = mod.mountOn ? anchors.get(mod.mountOn) : undefined;
    const baseX = (parent ? parent.x : 0) + mod.xRatio * len;
    const baseY = (mod.yRatio ?? 0) * wid;
    const zBase = parent ? parent.zTop : getDeckSurfaceZAtX(hull, mod.xRatio, shipSize);
    let zTop = zBase;

    if (mod.kind === "bridge") {
      zTop = zBase - mod.height * shipSize;
    } else if (mod.kind === "funnel") {
      zTop = zBase - (mod.height + mod.capHeight) * shipSize;
    } else if (mod.kind === "mast") {
      zTop = zBase - mod.height * shipSize;
      if (!best || zTop < best.zTop) {
        best = { x: baseX, y: baseY, zTop };
      }
    } else if (mod.kind === "box") {
      const boxH = mod.height * shipSize;
      const zCenter = mod.zLift === undefined ? zBase - boxH / 2 : zBase - mod.zLift * shipSize;
      zTop = zCenter - boxH / 2;
    }

    if (mod.id) anchors.set(mod.id, { x: baseX, zTop });
  }

  return best ?? { x: 0, y: 0, zTop: zDeckTop - 6 * shipSize };
}

function makeStaffCylinder(name: string, scene: Scene, diaTop: number, diaBot: number, height: number): Mesh {
  const cyl = MeshBuilder.CreateCylinder(name, { diameterTop: diaTop, diameterBottom: diaBot, height, tessellation: 6 }, scene);
  cyl.rotation.x = -Math.PI / 2;
  cyl.bakeCurrentTransformIntoVertices();
  const positions = cyl.getVerticesData(VertexBuffer.PositionKind);
  if (positions) {
    const count = positions.length / 3;
    const colors = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      colors[i * 4] = STAFF_COLOR.r;
      colors[i * 4 + 1] = STAFF_COLOR.g;
      colors[i * 4 + 2] = STAFF_COLOR.b;
      colors[i * 4 + 3] = 1;
    }
    cyl.setVerticesData(VertexBuffer.ColorKind, colors);
    cyl.useVertexColors = true;
  }
  cyl.isPickable = false;
  return cyl;
}

/**
 * 构建军舰旗（矩形、沿 -X 飘向船尾，局部原点位于旗杆挂边上端中点）。
 * 纯顶点色绘制经典海军十字/横纹配色，不受色相偏移影响。
 */
function createNavalEnsignMesh(name: string, scene: Scene, flagLen: number, flagH: number, colors: ShipFlagColors): Mesh {
  const cols = 6;
  const rows = 3;
  const positions: number[] = [];
  const indices: number[] = [];
  const vertColors: number[] = [];

  for (let c = 0; c <= cols; c++) {
    const u = c / cols;
    const x = -u * flagLen;
    // 静态微弧起伏，即使单帧静止也呈飘动感
    const waveY = Math.sin(u * Math.PI * 2) * flagH * 0.08 * u;
    const shade = 1.04 - u * 0.14;
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      const z = v * flagH;
      positions.push(x, waveY, z);

      // 经典简洁十字徽带（中横带 + 靠杆竖带用微亮白色，其余为纯正标准阵营色）
      const isCrossH = r === 1 && c >= 1 && c <= cols - 1;
      const isCrossV = c === 2;
      const isBorder = u > 0.88 && (r === 0 || r === rows);
      const base = isCrossH || isCrossV ? colors.trim : isBorder ? colors.shade : colors.main;
      vertColors.push(Math.min(1, base.r * shade), Math.min(1, base.g * shade), Math.min(1, base.b * shade), 1);
    }
  }

  const stride = rows + 1;
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const i0 = c * stride + r;
      const i1 = i0 + 1;
      const i2 = (c + 1) * stride + r;
      const i3 = i2 + 1;
      indices.push(i0, i2, i1, i1, i2, i3);
    }
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.colors = vertColors;

  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  mesh.useVertexColors = true;
  mesh.isPickable = false;
  return mesh;
}

/**
 * 构建长旒（细长锥形三角旗，沿 -X 飘向船尾，局部原点位于桅顶挂边中心）。
 * 靠旗杆端为洁白短条，主体为纯正标准阵营色。
 */
function createCommissioningPennantMesh(name: string, scene: Scene, pennantLen: number, hoistH: number, colors: ShipFlagColors): Mesh {
  const segs = 8;
  const positions: number[] = [];
  const indices: number[] = [];
  const vertColors: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const x = -u * pennantLen;
    const halfH = hoistH * 0.5 * (1 - u * 0.92);
    const waveY = Math.sin(u * Math.PI * 2.5) * hoistH * 0.24 * u;
    const shade = 1.06 - u * 0.16;
    const base = u <= 0.18 ? colors.trim : u > 0.72 ? colors.shade : colors.main;

    positions.push(x, waveY, -halfH);
    vertColors.push(Math.min(1, base.r * shade), Math.min(1, base.g * shade), Math.min(1, base.b * shade), 1);
    positions.push(x, waveY, halfH);
    vertColors.push(Math.min(1, base.r * shade), Math.min(1, base.g * shade), Math.min(1, base.b * shade), 1);
  }

  for (let i = 0; i < segs; i++) {
    const i0 = i * 2;
    const i1 = i0 + 1;
    const i2 = i0 + 2;
    const i3 = i0 + 3;
    indices.push(i0, i2, i1, i1, i2, i3);
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.colors = vertColors;

  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  mesh.useVertexColors = true;
  mesh.isPickable = false;
  return mesh;
}

/** 根据舰体模块布局定位军舰旗挂载点（优先放在 ensignPedestal 小高台上，其次 aftHouse） */
function resolveEnsignAnchor(
  ship: FlagShipDescriptor,
  len: number,
  wid: number,
  zDeckTop: number,
  shipSize: number,
): { x: number; y: number; zBase: number } {
  const hull = resolveHull(ship);
  const anchors = new Map<string, { x: number; zTop: number }>();
  let aftHouseFallback: { x: number; y: number; zBase: number } | null = null;

  for (const mod of hull.modules) {
    const parent = mod.mountOn ? anchors.get(mod.mountOn) : undefined;
    const baseX = (parent ? parent.x : 0) + mod.xRatio * len;
    const zBase = parent ? parent.zTop : getDeckSurfaceZAtX(hull, mod.xRatio, shipSize);
    let zTop = zBase;

    if (mod.kind === "bridge") {
      zTop = zBase - mod.height * shipSize;
    } else if (mod.kind === "funnel") {
      zTop = zBase - (mod.height + mod.capHeight) * shipSize;
    } else if (mod.kind === "mast") {
      zTop = zBase - mod.height * shipSize;
      if (mod.id === "ensignMast") {
        // 巡洋舰/重巡后桅带中部探照灯平台与斜桁：军舰旗顺沿斜桁后端挂出，避免穿模平台
        if (mod.style === "cruiserAft" || mod.style === "heavyCruiserAft") {
          const aftOffset = mod.style === "heavyCruiserAft" ? 3.2 : 2.5;
          return { x: baseX - aftOffset * shipSize, y: (mod.yRatio ?? 0) * wid, zBase: zBase - mod.height * 0.58 * shipSize };
        }
        // 驱逐舰细长后副桅中上部（斜桁位置），既避免与舰炮穿模又无需笨重底座
        return { x: baseX, y: (mod.yRatio ?? 0) * wid, zBase: zBase - mod.height * 0.42 * shipSize };
      }
    } else if (mod.kind === "box") {
      const boxH = mod.height * shipSize;
      const zCenter = mod.zLift === undefined ? zBase - boxH / 2 : zBase - mod.zLift * shipSize;
      zTop = zCenter - boxH / 2;
      if (mod.id === "ensignPedestal") {
        return { x: baseX, y: (mod.yRatio ?? 0) * wid, zBase: zTop };
      }
      if (mod.id === "aftHouse") {
        const houseLen = mod.len === undefined ? (mod.lenRatio ?? 0.1) * len : mod.len * shipSize;
        const xOffset = houseLen > 24 * shipSize ? 0.005 * len : -houseLen * 0.42;
        aftHouseFallback = { x: baseX + xOffset, y: (mod.yRatio ?? 0) * wid, zBase: zTop };
      }
    }

    if (mod.id) anchors.set(mod.id, { x: baseX, zTop });
  }

  return aftHouseFallback ?? { x: -len * 0.255, y: 0, zBase: zDeckTop };
}

/** 创建挂载在舰体上的旗帜可视对象（军舰旗 + 长旒，使用标准阵营色不受偏移色影响；鱼雷艇等小艇仅保留长旒） */
export function createShipFlags(
  name: string,
  ship: FlagShipDescriptor,
  hullMesh: Mesh,
  scene: Scene,
  shipSize: number,
  renderingGroupId: number,
): ShipFlagsVisual {
  const hull = resolveHull(ship);
  const len = ship.len * shipSize;
  const wid = ship.wid * shipSize;
  const zDeckTop = -(hull.freeboard + hull.deckThick) * shipSize;
  const colors = STANDARD_FLAG_COLORS[ship.team];

  const root = new TransformNode(`flagsRoot_${name}`, scene);
  root.parent = hullMesh;

  // 双面旗帜受光材质（不受偏移色影响）
  const material = createLitVertexMaterial(`flagMat_${name}`, scene);
  material.backFaceCulling = false;
  material.specularColor = new Color3(0.06, 0.06, 0.06);

  const staffMaterial = createLitVertexMaterial(`flagStaffMat_${name}`, scene);

  // ===== 1. 军舰旗（仅护航舰及以上较大型舰船挂载，位于后甲板室上方/后缘，避免飘出船尾） =====
  const showEnsign = ship.shipClass !== "torpedoBoat" && ship.len >= 120;
  let ensignPivot: TransformNode | null = null;
  if (showEnsign) {
    const anchor = resolveEnsignAnchor(ship, len, wid, zDeckTop, shipSize);
    const staffH = Math.max(6.8, hull.freeboard * 1.05) * shipSize;
    const staffTiltRad = 0.08;
    const ensignStaff = makeStaffCylinder(`ensignStaff_${name}`, scene, 0.3 * shipSize, 0.42 * shipSize, staffH);
    ensignStaff.position.set(anchor.x - Math.sin(staffTiltRad) * (staffH / 2), anchor.y, anchor.zBase - Math.cos(staffTiltRad) * (staffH / 2));
    ensignStaff.rotation.y = -staffTiltRad;
    ensignStaff.material = staffMaterial;
    ensignStaff.parent = root;
    ensignStaff.renderingGroupId = renderingGroupId;

    const ensignTipX = anchor.x - Math.sin(staffTiltRad) * staffH;
    const ensignTipZ = anchor.zBase - Math.cos(staffTiltRad) * staffH;
    ensignPivot = new TransformNode(`ensignPivot_${name}`, scene);
    ensignPivot.position.set(ensignTipX, anchor.y, ensignTipZ);
    ensignPivot.parent = root;

    const flagLen = Math.min(16.5, Math.max(11, ship.len * 0.105)) * shipSize;
    const flagH = flagLen * 0.62;
    const ensignMesh = createNavalEnsignMesh(`ensign_${name}`, scene, flagLen, flagH, colors);
    ensignMesh.material = material;
    ensignMesh.parent = ensignPivot;
    ensignMesh.renderingGroupId = renderingGroupId;
  }

  // ===== 2. 长旒（主桅杆顶端细长三角旗） =====
  const mastTop = resolveMainMastTop(ship, len, wid, zDeckTop, shipSize);
  const finialH = Math.max(3.6, hull.freeboard * 0.68) * shipSize;
  const pennantStaff = makeStaffCylinder(`pennantStaff_${name}`, scene, 0.2 * shipSize, 0.3 * shipSize, finialH);
  pennantStaff.position.set(mastTop.x, mastTop.y, mastTop.zTop - finialH / 2 - 0.35 * shipSize);
  pennantStaff.material = staffMaterial;
  pennantStaff.parent = root;
  pennantStaff.renderingGroupId = renderingGroupId;

  const pennantPivot = new TransformNode(`pennantPivot_${name}`, scene);
  pennantPivot.position.set(mastTop.x, mastTop.y, mastTop.zTop - finialH - 0.35 * shipSize);
  pennantPivot.parent = root;

  const pennantLen = Math.min(40, Math.max(22, ship.len * 0.25)) * shipSize;
  const pennantHoistH = Math.max(2.6, ship.wid * 0.13) * shipSize;
  const pennantMesh = createCommissioningPennantMesh(`pennant_${name}`, scene, pennantLen, pennantHoistH, colors);
  pennantMesh.material = material;
  pennantMesh.parent = pennantPivot;
  pennantMesh.renderingGroupId = renderingGroupId;

  return {
    root,
    ensignPivot,
    pennantPivot,
    material,
    staffMaterial,
    sync(timeSec: number, phase: number, darken: number, flash: number, alpha: number) {
      // 轻柔风偏与微倾：确保正交俯视与斜视角下均清晰可见旗帜轮廓
      if (ensignPivot) {
        ensignPivot.rotation.z = 0.2 + Math.sin(timeSec * 3.8 + phase) * 0.12;
        ensignPivot.rotation.x = 0.56 + Math.sin(timeSec * 4.7 + phase * 1.3) * 0.08;
      }
      pennantPivot.rotation.z = -0.22 + Math.sin(timeSec * 4.6 + phase + 0.9) * 0.16;
      pennantPivot.rotation.x = 0.64 + Math.cos(timeSec * 5.4 + phase) * 0.08;

      material.diffuseColor.set(darken, darken, darken);
      material.emissiveColor.set(flash, flash, flash);
      material.alpha = alpha;

      staffMaterial.diffuseColor.set(darken, darken, darken);
      staffMaterial.emissiveColor.set(flash, flash, flash);
      staffMaterial.alpha = alpha;
    },
    dispose() {
      root.dispose();
      material.dispose();
      staffMaterial.dispose();
    },
  };
}
