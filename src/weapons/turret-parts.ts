// 3D 炮塔共用几何构建工具、配色常量与顶点着色辅助（供 127mm / 152mm 及通用炮塔共用）。
import { Color3, MeshBuilder, VertexBuffer, type Mesh, type Scene } from "@babylonjs/core";

export interface TurretMeshBuilders {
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
  createPrismMesh: (
    name: string,
    scene: Scene,
    polygonTop: readonly [number, number][],
    polygonBottom: readonly [number, number][],
    zTop: number,
    zBottom: number,
    topColor: Color3,
    sideColor: Color3,
  ) => Mesh;
  paintVerticalShade: (mesh: Mesh, color: Color3, topTint?: number, bottomTint?: number) => void;
  mergeTurretParts: (name: string, parts: Mesh[], scene: Scene) => Mesh;
}

/** 炮管耳轴组装结果：所有炮管局部原点均位于耳轴 (0, 0, 0)，便于绕耳轴俯仰与沿轴线独立后坐 */
export interface TurretBarrelRig {
  /** 耳轴在炮塔局部坐标系中的 X 位置 */
  trunnionX: number;
  /** 耳轴在炮塔局部坐标系中的 Z 位置（负值为上方） */
  trunnionZ: number;
  /** 每根独立炮管的合并网格 */
  barrels: Mesh[];
  /** 每根炮管在 Y 轴的局部横向偏移 */
  barrelYOffsets: number[];
  /** 从耳轴到炮口端面的局部长度 */
  muzzleLength: number;
}

export const TURRET_STEEL_DARK = Color3.FromHexString("#475059");
export const TURRET_STEEL_MID = Color3.FromHexString("#6a737d");
export const TURRET_STEEL_LIGHT = Color3.FromHexString("#8e98a2");
export const TURRET_BARREL_COLOR = Color3.FromHexString("#77808a");
export const TURRET_BARREL_DARK = Color3.FromHexString("#434b53");
export const TURRET_BOOT_COLOR = Color3.FromHexString("#2b323a");
export const TURRET_OPTIC_LENS_COLOR = Color3.FromHexString("#182028");
export const TURRET_TRIM_STEEL_COLOR = Color3.FromHexString("#59636e");
export const TURRET_BORE_COLOR = Color3.FromHexString("#12171d");
export const TURRET_AO_SHADOW_COLOR = Color3.FromHexString("#1e252c");

export function scalePolygon(points: readonly [number, number][], sx: number, sy: number): [number, number][] {
  return points.map(([x, y]) => [x * sx, y * sy]);
}

/** 给炮管前端叠一层轻微的硝烟熏黑渐变，增强金属炮口层次 */
function applyMuzzleSmokeShade(mesh: Mesh, xStart: number, xEnd: number, strength: number): void {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  const colors = mesh.getVerticesData(VertexBuffer.ColorKind);
  if (!positions || !colors) return;
  const span = Math.max(0.001, xEnd - xStart);
  const count = positions.length / 3;
  for (let i = 0; i < count; i++) {
    const t = Math.max(0, Math.min(1, (positions[i * 3] - xStart) / span));
    const darken = 1 - strength * t * t;
    colors[i * 4] *= darken;
    colors[i * 4 + 1] *= darken;
    colors[i * 4 + 2] *= darken;
  }
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
}

export interface HorizontalBarrelCylOptions {
  diameterTop: number;
  diameterBottom: number;
  length: number;
  xCenter: number;
  y: number;
  z: number;
  color: Color3;
  tessellation?: number;
  muzzleSmoke?: number;
}

/** 水平炮管分段圆柱（沿 +X 轴延伸，带垂直受光顶点色与可选炮口硝烟暗化） */
export function makeHorizontalBarrelCyl(partName: string, scene: Scene, b: TurretMeshBuilders, opts: HorizontalBarrelCylOptions): Mesh {
  const { diameterTop, diameterBottom, length, xCenter, y, z, color, tessellation = 12, muzzleSmoke = 0 } = opts;
  const cyl = MeshBuilder.CreateCylinder(partName, { diameterTop, diameterBottom, height: length, tessellation }, scene);
  cyl.rotation.z = -Math.PI / 2;
  cyl.position.set(xCenter, y, z);
  cyl.bakeCurrentTransformIntoVertices();
  cyl.convertToFlatShadedMesh();
  b.paintVerticalShade(cyl, color);
  if (muzzleSmoke > 0) {
    applyMuzzleSmokeShade(cyl, xCenter - length / 2, xCenter + length / 2, muzzleSmoke);
  }
  return cyl;
}

/** 在炮室底部座圈外侧添加一圈薄接触阴影环（AO Ring），强化俯视贴地立体感 */
export function makeBaseContactShadow(name: string, scene: Scene, outerDia: number, xOffset: number, b: TurretMeshBuilders, tessellation = 16): Mesh {
  return b.makeFlatCylinder(
    name,
    scene,
    outerDia * 0.96,
    outerDia * 1.06,
    Math.max(0.35, outerDia * 0.015),
    tessellation,
    xOffset,
    0,
    -0.18,
    TURRET_AO_SHADOW_COLOR,
  );
}
