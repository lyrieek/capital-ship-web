// 岛屿植被与岩石共享着色器：与 island-shader.ts 共用完全一致的暖阳 + 冷天光模型，
// 并原生支持 ThinInstance（world0..world3 + instanceColor），在片元阶段自动叠加：
// 1. 根部接触环境遮蔽（Contact AO）与地表土壤微过渡，彻底消除“摆在草皮上”的硬接缝
// 2. 岩石近海潮湿暗带（随世界高程自动触发）与内陆顶面同源苔藓覆层
// 3. 树冠迎光暖边提亮与层间深邃冷影，且比多灯 StandardMaterial 更轻量
import { Axis, Color3, Matrix, Mesh, Quaternion, type Scene, ShaderMaterial, StandardMaterial, Vector3, VertexData } from "@babylonjs/core";
import type { RgbColor, TerrainStyle } from "./style";

const PROP_VERTEX_SHADER = `
precision highp float;

attribute vec3 position;
attribute vec3 normal;
attribute vec4 color;

#ifdef INSTANCES
attribute vec4 world0;
attribute vec4 world1;
attribute vec4 world2;
attribute vec4 world3;
#ifdef INSTANCESCOLOR
attribute vec4 instanceColor;
#endif
#endif

uniform mat4 world;
uniform mat4 viewProjection;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vColor;
varying float vLocalHeight;

void main(void) {
#ifdef INSTANCES
  mat4 instMat = mat4(world0, world1, world2, world3);
  mat4 finalWorld = world * instMat;
#else
  mat4 finalWorld = world;
#endif

  vec4 wp = finalWorld * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize((finalWorld * vec4(normal, 0.0)).xyz);
  // 局部坐标中 -Z 向上，vLocalHeight = 0 在根部接地面，向上递增
  vLocalHeight = max(0.0, -position.z);

#ifdef INSTANCESCOLOR
  vColor = color.rgb * instanceColor.rgb;
#else
  vColor = color.rgb;
#endif

  gl_Position = viewProjection * wp;
}
`;

const PROP_FRAGMENT_SHADER = `
precision highp float;

uniform vec3 uWetSand;
uniform vec3 uSoil;
uniform vec3 uGrassDark;
uniform vec3 uGrassLight;
uniform float uIsRock;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vColor;
varying float vLocalHeight;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

void main(void) {
  vec3 N = normalize(vNormal);
  vec2 wp = vWorldPos.xy;
  float worldElev = max(0.0, -vWorldPos.z);
  float grain = hash21(floor(wp * 0.65));

  vec3 albedo = vColor;

  // 1) 根部接触环境遮蔽（Contact AO）与极贴地处的微弱地表土色过渡，让树干/灌木/岩石“长”进地面
  float baseT = smoothstep(0.0, 3.6, vLocalHeight);
  float contactAO = mix(0.72, 1.0, baseT);
  float groundBlend = (1.0 - smoothstep(0.0, 1.8, vLocalHeight)) * 0.24;
  vec3 groundTint = mix(uSoil, uGrassDark, smoothstep(2.0, 8.0, worldElev));
  albedo = mix(albedo, groundTint, groundBlend);

  if (uIsRock > 0.5) {
    // 2A) 岩石专属：低海拔潮间带水线湿润压暗 + 内陆朝上岩面自动覆同源苔藓
    float shoreWet = (1.0 - smoothstep(0.6, 5.2, worldElev)) * (1.0 - smoothstep(0.0, 5.5, vLocalHeight));
    albedo = mix(albedo, uWetSand * 0.62, shoreWet * 0.55);

    float upFace = clamp(-N.z, 0.0, 1.0);
    float inlandMask = smoothstep(3.5, 11.0, worldElev);
    float mossMask = smoothstep(0.56, 0.9, upFace) * inlandMask * (0.45 + 0.45 * grain);
    vec3 mossCol = mix(uGrassDark, uGrassLight, 0.38 + 0.35 * grain);
    albedo = mix(albedo, mossCol, mossMask * 0.48);

    // 轻微岩石颗粒微明暗
    albedo *= 0.94 + 0.1 * grain;
  } else {
    // 2B) 植被专属：顶部受光叶片微提亮，内部与底部保留自然层次
    float canopyLift = smoothstep(2.0, 18.0, vLocalHeight) * 0.07;
    albedo *= 0.96 + canopyLift + 0.06 * grain;
  }

  // 3) 与 island-shader.ts 完全同源的暖阳 + 冷影天光，保证地形与地物光影融为一体
  vec3 sunDir = normalize(vec3(0.515, 0.736, -0.438));
  float ndl = dot(N, sunDir);
  // 植被采用更柔和的半兰伯特模拟叶冠透光散射，岩石保留更干脆的棱面明暗
  float sunTerm = uIsRock > 0.5
    ? smoothstep(0.02, 0.88, max(ndl, 0.0))
    : smoothstep(-0.22, 0.9, ndl) * 0.92;
  float hemiT = clamp(-N.z * 0.5 + 0.5, 0.0, 1.0);

  vec3 skyLight = mix(vec3(0.16, 0.25, 0.32), vec3(0.84, 0.91, 0.97), hemiT) * 0.68;
  vec3 sunLightCol = vec3(1.0, 0.945, 0.82) * (0.58 * sunTerm);

  vec3 litColor = albedo * (skyLight + sunLightCol) * contactAO;

  // 海岸湿岩微弱水光感（仅岩石近水线迎光面）
  if (uIsRock > 0.5 && worldElev < 4.5) {
    float wetSheen = (1.0 - smoothstep(0.5, 4.5, worldElev)) * pow(max(ndl, 0.0), 6.0);
    litColor += vec3(0.12, 0.16, 0.18) * wetSheen;
  }

  gl_FragColor = vec4(litColor, 1.0);
}
`;

function toColor3(c: RgbColor): Color3 {
  return new Color3(c.r, c.g, c.b);
}

/** 创建与岛屿地表光影/生态色同源的 ThinInstance 共享着色器材质（isRock 区分岩石与植被） */
export function createTerrainPropShaderMaterial(name: string, scene: Scene, style: TerrainStyle, isRock: boolean): ShaderMaterial {
  const pal = style.palette;
  const material = new ShaderMaterial(
    name,
    scene,
    { vertexSource: PROP_VERTEX_SHADER, fragmentSource: PROP_FRAGMENT_SHADER },
    {
      attributes: ["position", "normal", "color"],
      uniforms: ["world", "viewProjection", "uWetSand", "uSoil", "uGrassDark", "uGrassLight", "uIsRock"],
    },
  );
  material.backFaceCulling = true;
  material.setColor3("uWetSand", toColor3(pal.wetSand));
  material.setColor3("uSoil", toColor3(pal.soil));
  material.setColor3("uGrassDark", toColor3(pal.grassDark));
  material.setColor3("uGrassLight", toColor3(pal.grassLight));
  material.setFloat("uIsRock", isRock ? 1 : 0);
  material.freeze();
  return material;
}

/** 创建共享顶点的轻量索引单位球（顶点仅为 flat CreateIcoSphere(2) 的 1/8~1/12，适合大批量 ThinInstance） */
export function createIndexedUnitSphere(name: string, scene: Scene, rings: number, segments: number): Mesh {
  const positions: number[] = [0, 0, -1];
  const indices: number[] = [];

  for (let r = 1; r < rings; r++) {
    const phi = (r / rings) * Math.PI;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    for (let s = 0; s < segments; s++) {
      const theta = (s / segments) * Math.PI * 2;
      positions.push(Math.cos(theta) * sinP, Math.sin(theta) * sinP, -cosP);
    }
  }
  const bottomIdx = positions.length / 3;
  positions.push(0, 0, 1);

  for (let s = 0; s < segments; s++) {
    const next = (s + 1) % segments;
    indices.push(0, 1 + next, 1 + s);
  }
  for (let r = 0; r < rings - 2; r++) {
    const rowA = 1 + r * segments;
    const rowB = 1 + (r + 1) * segments;
    for (let s = 0; s < segments; s++) {
      const next = (s + 1) % segments;
      indices.push(rowA + s, rowA + next, rowB + next, rowA + s, rowB + next, rowB + s);
    }
  }
  const lastRow = 1 + (rings - 2) * segments;
  for (let s = 0; s < segments; s++) {
    const next = (s + 1) % segments;
    indices.push(bottomIdx, lastRow + s, lastRow + next);
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;

  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  if (normals[2] > 0) mesh.flipFaces(true);
  return mesh;
}

export interface ShadowInstance {
  x: number;
  y: number;
  z: number;
  radiusX: number;
  radiusY: number;
  /** 落影所处地表的场景空间单位法线（朝天为 -Z） */
  nx?: number;
  ny?: number;
  nz?: number;
  /** 太阳投射方向的平面角度（弧度），用于把椭圆长轴拉向日光反方向 */
  sunAngle?: number;
}

/** 建顺坡贴地柔和日光落影（双环羽化软边 + 法线顺坡旋转 + 日光方向椭圆拉长，全图 1 次 DrawCall） */
export function createTerrainShadowBatch(name: string, scene: Scene, renderingGroupId: number, instances: readonly ShadowInstance[]): Mesh | null {
  if (instances.length === 0) return null;

  const segments = 12;
  const positions: number[] = [0, 0, 0];
  const colors: number[] = [0.02, 0.05, 0.04, 0.34];
  const indices: number[] = [];

  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    positions.push(Math.cos(a) * 0.52, Math.sin(a) * 0.52, 0);
    colors.push(0.02, 0.05, 0.04, 0.22);
  }
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    positions.push(Math.cos(a), Math.sin(a), 0);
    colors.push(0.02, 0.05, 0.04, 0);
  }
  const innerStart = 1;
  const outerStart = 1 + segments;
  for (let i = 0; i < segments; i++) {
    const next = (i + 1) % segments;
    indices.push(
      0,
      innerStart + next,
      innerStart + i,
      innerStart + i,
      innerStart + next,
      outerStart + next,
      innerStart + i,
      outerStart + next,
      outerStart + i,
    );
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.colors = colors;

  const proto = new Mesh(name, scene);
  data.applyToMesh(proto);
  proto.useVertexColors = true;
  proto.hasVertexAlpha = true;
  proto.renderingGroupId = renderingGroupId;
  proto.alphaIndex = 1;
  proto.isPickable = false;

  const mat = new StandardMaterial(`${name}_mat`, scene);
  mat.diffuseColor = Color3.Black();
  mat.emissiveColor = Color3.Black();
  mat.specularColor = Color3.Black();
  mat.disableDepthWrite = true;
  mat.backFaceCulling = false;
  mat.freeze();
  proto.material = mat;

  const matrixBuffer = new Float32Array(instances.length * 16);
  const skyUp = new Vector3(0, 0, -1);
  const tmpPos = new Vector3();
  const tmpScale = new Vector3();
  const tmpN = new Vector3();
  const qSlope = new Quaternion();
  const qSun = new Quaternion();
  const tmpRot = new Quaternion();
  const tmpMat = new Matrix();

  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    tmpPos.set(inst.x, inst.y, inst.z);
    tmpScale.set(inst.radiusX, inst.radiusY, 1);
    Quaternion.RotationAxisToRef(Axis.Z, inst.sunAngle ?? 0, qSun);
    if (inst.nz === undefined) {
      tmpRot.copyFrom(qSun);
    } else {
      tmpN.set(inst.nx ?? 0, inst.ny ?? 0, inst.nz);
      Quaternion.FromUnitVectorsToRef(skyUp, tmpN, qSlope);
      qSlope.multiplyToRef(qSun, tmpRot);
    }
    Matrix.ComposeToRef(tmpScale, tmpRot, tmpPos, tmpMat);
    tmpMat.copyToArray(matrixBuffer, i * 16);
  }

  proto.thinInstanceSetBuffer("matrix", matrixBuffer, 16, true);
  proto.thinInstanceCount = instances.length;
  proto.thinInstanceRefreshBoundingInfo(false);
  proto.doNotSyncBoundingInfo = true;
  proto.freezeWorldMatrix();
  return proto;
}
