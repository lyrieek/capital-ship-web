// 海军造船局 3D 辅助视觉 Gizmo：标尺参考网格、单炮/全舰射界扇区与甲板干涉红环。
import { Color3, Mesh, MeshBuilder, StandardMaterial, TransformNode, Vector3, VertexData, type LinesMesh, type Scene } from "@babylonjs/core";
import { resolveTurretElevation, type DeckInterferenceResult, type TurretArcAnalysis } from "../ship/deck-layout";
import { DEFAULT_TURRET_RADIUS, degToRad } from "../ship/hull-spec";
import { turretRestAngle, type ShipClassSpec } from "../ship/ship-class";

const RG_SHIP = 1;
const RG_GIZMO = 2;

/** 创建半透明扇形填充网格（XY 平面，局部 +X 为基准角 0） */
export function createSectorMesh(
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
export function createRingLine(name: string, scene: Scene, radius: number, colorHex: string, alpha: number, segments = 36): LinesMesh {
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
export function createRulerGrid(scene: Scene, shipLen: number, shipWid: number): TransformNode {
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
export function buildSelectedTurretGizmo(scene: Scene, spec: ShipClassSpec, turretIndex: number, analysis: TurretArcAnalysis): TransformNode {
  const root = new TransformNode("shipyardTurretGizmo", scene);
  const mount = spec.turrets[turretIndex];
  if (!mount) return root;

  const elev = resolveTurretElevation(spec.hull, spec.len, spec.wid, mount);
  const tx = mount.offsetRatio * spec.len;
  const tz = -(elev.hPivot + 0.35);
  root.position.set(tx, 0, tz);
  root.rotation.z = -turretRestAngle(mount);

  const turretRadius = (spec.hull.turretRadius ?? DEFAULT_TURRET_RADIUS) * mount.scale;
  const innerR = Math.max(6, turretRadius * 1.15);
  const outerR = Math.max(66, Math.min(145, spec.len * 0.42));
  const effRad = degToRad(analysis.effectiveHalfArcDeg);
  const cfgRad = degToRad(analysis.configuredHalfArcDeg);

  const greenFill = createSectorMesh("gizmoArcGreen", scene, innerR, outerR, -effRad, effRad, "#34d399", 0.22);
  greenFill.parent = root;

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

  if (analysis.configuredHalfArcDeg - analysis.effectiveHalfArcDeg > 0.5) {
    const occLeft = createSectorMesh("gizmoArcOccL", scene, innerR, outerR, effRad, cfgRad, "#f97316", 0.28);
    const occRight = createSectorMesh("gizmoArcOccR", scene, innerR, outerR, -cfgRad, -effRad, "#f97316", 0.28);
    occLeft.parent = root;
    occRight.parent = root;
  }

  if (analysis.forwardShadowHalfDeg > 1) {
    const shadowRad = degToRad(analysis.forwardShadowHalfDeg);
    const shadowFill = createSectorMesh("gizmoArcFwdShadow", scene, innerR, outerR * 0.72, -shadowRad, shadowRad, "#fbbf24", 0.25);
    shadowFill.parent = root;
  }

  const selectRing = createRingLine("gizmoSelectRing", scene, innerR * 1.12, "#38bdf8", 0.95);
  selectRing.position.z = -0.15;
  selectRing.parent = root;

  return root;
}

/** 创建全舰主炮射界叠加层（淡青半透明扇区，直观查看全舰齐射覆盖角与死角） */
export function buildAllTurretsArcOverlay(
  scene: Scene,
  spec: ShipClassSpec,
  analyses: readonly TurretArcAnalysis[],
  selectedIdx: number,
): TransformNode {
  const root = new TransformNode("shipyardAllArcsOverlay", scene);
  const turretRadius = spec.hull.turretRadius ?? DEFAULT_TURRET_RADIUS;
  const outerR = Math.max(66, Math.min(145, spec.len * 0.42));

  for (let i = 0; i < spec.turrets.length; i++) {
    if (i === selectedIdx) continue;
    const mount = spec.turrets[i];
    const analysis = analyses[i];
    if (!mount || !analysis) continue;
    const elev = resolveTurretElevation(spec.hull, spec.len, spec.wid, mount);
    const holder = new TransformNode(`allArcHolder_${i}`, scene);
    holder.position.set(mount.offsetRatio * spec.len, 0, -(elev.hPivot + 0.15));
    holder.rotation.z = -turretRestAngle(mount);
    holder.parent = root;

    const innerR = Math.max(6, turretRadius * mount.scale * 1.15);
    const effRad = degToRad(analysis.effectiveHalfArcDeg);
    const sector = createSectorMesh(`allArcSector_${i}`, scene, innerR, outerR * 0.92, -effRad, effRad, "#38bdf8", 0.1);
    sector.parent = holder;
  }

  return root;
}

/** 创建甲板穿模干涉警示红环 */
export function buildInterferenceMarkers(scene: Scene, spec: ShipClassSpec, interference: DeckInterferenceResult): LinesMesh[] {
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

export function disposeNodeWithMaterials(node: TransformNode | null): void {
  if (!node) return;
  for (const child of node.getChildMeshes(false)) {
    const mat = child.material;
    child.material = null;
    if (mat) mat.dispose();
  }
  node.dispose();
}
