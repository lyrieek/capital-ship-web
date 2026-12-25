// 岛屿与礁石的水下 3D 岩架与半沉暗礁着色器（写实克制风格）
// 核心思路：
// 1. 沉底暗青感：水下岩坡与半沉暗礁吸收红光、比水面更沉稳偏暗青，彻底去掉刺眼白网格。
// 2. 柔焦透明折射：用缓慢漂移的宽斑驳水光与微弱坐标折射扰动，营造隔着海水看水底的朦胧感。
// 3. 非对称断续岸沫：按局部岸段权重与低频世界噪声打断浪花，只在迎浪/浅滩处偶现柔软细沫。
import { Color3, MeshBuilder, ShaderMaterial, VertexBuffer, VertexData, type Mesh, type Scene } from "@babylonjs/core";
import type { TerrainStyle } from "./style";

export interface SubmergedRockOptions {
  name: string;
  scene: Scene;
  cx: number;
  cy: number;
  depthZ: number;
  rx: number;
  ry: number;
  rz: number;
  rotZ: number;
  baseColor: Color3;
  uApprox: number;
  seed: number;
}

/** 构造一块半沉在水下的低模暗礁石（岛屿与礁石共用，直接合批进水下折射网格） */
export function createSubmergedRockMesh(opts: SubmergedRockOptions): Mesh {
  const { name, scene, cx, cy, depthZ, rx, ry, rz, rotZ, baseColor, uApprox, seed } = opts;
  const rock = MeshBuilder.CreateIcoSphere(name, { radius: 1, subdivisions: 1, flat: true }, scene);
  const positions = rock.getVerticesData(VertexBuffer.PositionKind);
  const indices = rock.getIndices();
  if (!positions || !indices) return rock;

  const cosR = Math.cos(rotZ);
  const sinR = Math.sin(rotZ);
  const count = positions.length / 3;
  const colors = new Float32Array(count * 4);
  const uvs = new Float32Array(count * 2);

  for (let i = 0; i < count; i++) {
    const pi = i * 3;
    const px = positions[pi];
    const py = positions[pi + 1];
    const pz = positions[pi + 2];
    const jitter = 0.78 + 0.36 * (0.5 + 0.5 * Math.sin(px * 4.1 + py * 3.3 + seed * 2.7));
    const lx = px * rx * jitter;
    const ly = py * ry * jitter;
    const lz = pz * rz * jitter;

    positions[pi] = lx * cosR - ly * sinR + cx;
    positions[pi + 1] = lx * sinR + ly * cosR + cy;
    // 确保整块暗礁都在水面以下（z >= 0.35）
    positions[pi + 2] = Math.max(0.35, depthZ + lz);

    // uv.y = 0.92 标识水下实体暗礁，由水下着色器按水深做沉底暗青渲染
    uvs[i * 2] = uApprox;
    uvs[i * 2 + 1] = 0.92;

    const shade = 0.7 + 0.3 * Math.max(0, -pz);
    colors[i * 4] = baseColor.r * shade;
    colors[i * 4 + 1] = baseColor.g * shade;
    colors[i * 4 + 2] = baseColor.b * shade;
    colors[i * 4 + 3] = 1;
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  rock.updateVerticesData(VertexBuffer.PositionKind, positions);
  rock.updateVerticesData(VertexBuffer.NormalKind, normals);
  rock.setVerticesData(VertexBuffer.UVKind, uvs);
  rock.setVerticesData(VertexBuffer.ColorKind, colors);
  rock.useVertexColors = true;
  rock.hasVertexAlpha = true;
  return rock;
}

const SHORE_VERTEX_SHADER = `
precision highp float;

attribute vec3 position;
attribute vec3 normal;
attribute vec2 uv;
attribute vec4 color;

uniform mat4 world;
uniform mat4 worldViewProjection;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vUV;
varying vec4 vColor;

void main(void) {
  vec4 wp = world * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize((world * vec4(normal, 0.0)).xyz);
  vUV = uv;
  vColor = color;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

const SHORE_FRAGMENT_SHADER = `
precision highp float;

uniform float uTime;
uniform vec3 uShallowTint;
uniform vec3 uDeepTint;
uniform vec3 uFoamColor;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vUV;
varying vec4 vColor;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

void main(void) {
  float u = vUV.x;            // 0 = 岸内衔接, ~0.22 = 水线, 1 = 深海最外缘
  float shoreWeight = vUV.y;  // 0.10..0.78 = 局部浅滩/浪花权重；> 0.88 = 半沉水下实体暗礁石
  bool isSubRock = shoreWeight > 0.88;

  float depth = max(0.0, vWorldPos.z);
  vec2 wp = vWorldPos.xy;

  // 1) 柔和的水面折射晃动（模拟透过起伏海水观察水底岩面）
  float refractAmp = clamp(depth * 0.28, 0.0, 2.4);
  vec2 refractOffset = vec2(
    sin(wp.x * 0.055 + wp.y * 0.032 + uTime * 1.25),
    cos(wp.y * 0.052 - wp.x * 0.036 - uTime * 1.05)
  ) * refractAmp;
  vec2 refractedPos = wp + refractOffset;

  // 2) 真实 3D 水下受光（方向与主场景太阳一致），保持沉稳暗青基调
  vec3 N = normalize(vNormal);
  if (N.z > 0.0) N = -N;
  vec3 sunDir = normalize(vec3(0.515, 0.736, -0.438));
  float ndl = max(dot(N, sunDir), 0.0);
  float hemi = clamp(-N.z * 0.5 + 0.5, 0.0, 1.0);
  float lit = 0.40 + 0.28 * hemi + 0.38 * ndl;

  // 水底岩石与沙砾有机肌理
  float grain = valueNoise(refractedPos * 0.095) * 0.65 + valueNoise(refractedPos * 0.24) * 0.35;
  vec3 seabedColor = vColor.rgb * lit * (0.76 + 0.32 * grain);

  // 3) 极柔和的宽斑驳水下柔光（取代锐利网格，模拟日光透过波浪在水底晃动的淡淡光斑）
  float softDapple = valueNoise(refractedPos * 0.048 + vec2(uTime * 0.22, -uTime * 0.16))
                   * valueNoise(refractedPos * 0.082 + vec2(-uTime * 0.18, uTime * 0.20) + N.xy * 2.0);
  float dappleWindow = smoothstep(0.35, 1.8, depth) * (1.0 - smoothstep(4.5, 10.5, depth));
  seabedColor += uShallowTint * smoothstep(0.22, 0.78, softDapple) * dappleWindow * 0.22;

  // 4) Beer-Lambert 水深吸收：水下先吃红光再吃绿光，越深越沉入深青海影
  vec3 absorption = exp(-depth * vec3(0.28, 0.14, 0.095));
  vec3 absorbedBed = seabedColor * mix(vec3(0.42, 0.62, 0.70), vec3(1.0), absorption);
  float clarity = exp(-depth * 0.16);
  vec3 waterTint = mix(uDeepTint * 0.82, uShallowTint * 0.86, clamp(exp(-depth * 0.22), 0.0, 1.0));
  vec3 underwaterColor = mix(waterTint, absorbedBed, clamp(clarity * (isSubRock ? 0.92 : 0.78), 0.18, 0.90));

  // 5) 断断续续、极克制的贴岸柔软白沫（不再画一整圈闭合白线）
  float foam = 0.0;
  if (!isSubRock) {
    // 大尺度斑块遮罩 + 岸段权重：让同一座岛只有部分迎浪/凸角有泡沫，其余岸段自然断开
    float patchNoise = valueNoise(wp * 0.018 + vec2(uTime * 0.04, -uTime * 0.03));
    float foamPresence = smoothstep(0.46 - shoreWeight * 0.24, 0.76 - shoreWeight * 0.18, patchNoise);

    float detailNoise = valueNoise(wp * 0.14 - vec2(uTime * 0.16, uTime * 0.12));
    float surge = sin(uTime * 1.15 + patchNoise * 6.28318);

    // 紧贴水线的一缕极柔和短浪沫
    float foamCenter = 0.225 + surge * 0.022;
    float foamBand = exp(-pow((u - foamCenter) / 0.036, 2.0));
    foam = foamBand * foamPresence * smoothstep(0.32, 0.85, detailNoise) * (0.32 + 0.26 * (0.5 + 0.5 * surge));
  }

  vec3 finalColor = mix(underwaterColor, uFoamColor, clamp(foam, 0.0, 0.55));

  // 6) 宽缓柔和的外缘透明衰减：无明显截断边界，让水下结构自然融入深海
  float edgeNoise = (valueNoise(wp * 0.026) - 0.5) * 0.18;
  float alpha = 0.0;
  if (isSubRock) {
    // 半沉暗礁石：越浅越隐约可见暗青立体石影，越深越淡入海水
    alpha = clamp(exp(-depth * 0.26) * 0.72, 0.0, 0.72);
  } else {
    float outerFade = 1.0 - smoothstep(0.28 + edgeNoise, 0.96, u);
    outerFade = outerFade * outerFade;
    float innerFade = smoothstep(0.0, 0.12, u);
    float shelfAlpha = outerFade * innerFade * mix(0.22, 0.76, clamp(clarity, 0.0, 1.0));
    alpha = clamp(max(shelfAlpha, foam * 0.85 * outerFade), 0.0, 0.82);
  }

  if (alpha < 0.006) discard;
  gl_FragColor = vec4(finalColor, alpha);
}
`;

export interface TerrainShoreMaterialHandle {
  material: ShaderMaterial;
  dispose(): void;
}

/** 创建岛屿与礁石共享的水下折射 & 断续拍岸浪花着色器材质 */
export function createTerrainShoreMaterial(scene: Scene, style: TerrainStyle): TerrainShoreMaterialHandle {
  const pal = style.palette;
  const material = new ShaderMaterial(
    "terrainShoreShaderMat",
    scene,
    { vertexSource: SHORE_VERTEX_SHADER, fragmentSource: SHORE_FRAGMENT_SHADER },
    {
      attributes: ["position", "normal", "uv", "color"],
      uniforms: ["world", "worldViewProjection", "uTime", "uShallowTint", "uDeepTint", "uFoamColor"],
      needAlphaBlending: true,
    },
  );
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  material.setFloat("uTime", 0);
  material.setColor3("uShallowTint", new Color3(pal.shoalMid.r, pal.shoalMid.g, pal.shoalMid.b));
  material.setColor3("uDeepTint", new Color3(pal.shoalEdge.r, pal.shoalEdge.g, pal.shoalEdge.b));
  material.setColor3("uFoamColor", new Color3(pal.shoalFoam.r, pal.shoalFoam.g, pal.shoalFoam.b));

  const timeObserver = scene.onBeforeRenderObservable.add(() => {
    material.setFloat("uTime", performance.now() * 0.001);
  });

  return {
    material,
    dispose() {
      scene.onBeforeRenderObservable.remove(timeObserver);
      material.dispose();
    },
  };
}
