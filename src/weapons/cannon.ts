// 主炮（炮弹）的 3D 极简低模与自发光顶点色材质
// 弹体沿 +X 轴朝向（弹尖在 +0.5，尾焰在 -0.55），由武器渲染器按 3D 速度方向做 ThinInstance 合批。
import { Color3, Mesh, StandardMaterial, VertexData, type Scene } from "@babylonjs/core";

const TAU = Math.PI * 2;
const SEGMENTS = 6;

interface RingSpec {
  x: number;
  radius: number;
  color: [number, number, number];
}

// 流线型曳光弹截面：白热弹尖 -> 暖金弹身 -> 琥珀橙尾焰（更修长锐利，避免像圆豆子）
const SHELL_RINGS: readonly RingSpec[] = [
  { x: 0.24, radius: 0.36, color: [0.98, 0.88, 0.52] },
  { x: -0.08, radius: 0.42, color: [0.92, 0.58, 0.18] },
  { x: -0.46, radius: 0.18, color: [0.74, 0.28, 0.06] },
];

const NOSE_COLOR: readonly [number, number, number] = [1.0, 0.97, 0.84];
const TAIL_COLOR: readonly [number, number, number] = [0.58, 0.16, 0.04];

/**
 * 创建极简 3D 炮弹低模（6 棱流线型曳光弹，约 36 个三角形）
 */
export function createCannonShellMesh(name: string, scene: Scene): Mesh {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  function pushVertex(x: number, y: number, z: number, color: readonly [number, number, number]): number {
    const idx = positions.length / 3;
    positions.push(x, y, z);
    colors.push(color[0], color[1], color[2], 1);
    return idx;
  }

  const noseIdx = pushVertex(0.5, 0, 0, NOSE_COLOR);
  const ringIndices: number[][] = [];
  for (const ring of SHELL_RINGS) {
    const row: number[] = [];
    for (let i = 0; i < SEGMENTS; i++) {
      const a = (i / SEGMENTS) * TAU;
      row.push(pushVertex(ring.x, Math.cos(a) * ring.radius, Math.sin(a) * ring.radius, ring.color));
    }
    ringIndices.push(row);
  }
  const tailIdx = pushVertex(-0.56, 0, 0, TAIL_COLOR);

  // 弹尖锥面
  const firstRing = ringIndices[0];
  for (let i = 0; i < SEGMENTS; i++) {
    const next = (i + 1) % SEGMENTS;
    indices.push(noseIdx, firstRing[i], firstRing[next]);
  }

  // 弹身与尾焰过渡段
  for (let r = 0; r < ringIndices.length - 1; r++) {
    const cur = ringIndices[r];
    const nxt = ringIndices[r + 1];
    for (let i = 0; i < SEGMENTS; i++) {
      const next = (i + 1) % SEGMENTS;
      indices.push(cur[i], cur[next], nxt[next], cur[i], nxt[next], nxt[i]);
    }
  }

  // 尾部收尖
  const lastRing = ringIndices.at(-1)!;
  for (let i = 0; i < SEGMENTS; i++) {
    const next = (i + 1) % SEGMENTS;
    indices.push(tailIdx, lastRing[next], lastRing[i]);
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);

  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.colors = colors;

  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh, false);
  mesh.useVertexColors = true;
  return mesh;
}

/**
 * 创建炮弹自发光材质：不透明、无光照衰减、高对比度，保证俯视与透视下都清晰可见
 */
export function createCannonShellMaterial(name: string, scene: Scene): StandardMaterial {
  const material = new StandardMaterial(name, scene);
  material.emissiveColor = Color3.White();
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.disableLighting = true;
  material.backFaceCulling = true;
  return material;
}
