// 海洋（海浪）模块
// 全部由着色器程序化生成：主体涌浪 + 细浪法线 + 焦散 + 白沫 + 浮游闪烁 + 动态高光。
// 运行时只在 CPU 侧更新一个 uTime，Canvas 2D 那套每帧重绘贴图的开销被彻底去掉。
import { Color3, Mesh, type Scene, ShaderMaterial, Vector2, Vector3, VertexData } from "@babylonjs/core";
import { OCEAN_FRAGMENT_SHADER, OCEAN_VERTEX_SHADER } from "./ocean-shader";

/** 海域种类：浅海 / 深海 */
export type OceanKind = "shallow" | "deep";

/** 游戏默认海域（浅海）。不做设置界面，改这一处即可切换。 */
export const DEFAULT_OCEAN_KIND: OceanKind = "shallow";

/** 单个海域的着色参数 */
export interface OceanPreset {
  kind: OceanKind;
  /** 画面上下边缘的底色 */
  colorEdge: Color3;
  /** 画面中部的底色 */
  colorCenter: Color3;
  /** 天空反射色（坡度大时混入） */
  skyColor: Color3;
  /** 白沫强度 */
  foam: number;
  /** 焦散强度 */
  caustic: number;
  /** 浮游闪烁强度 */
  sparkle: number;
  /** 高光锐度（指数越大越集中） */
  specPower: number;
  /** 高光强度 */
  specStrength: number;
  /** 波高倍率 */
  amplitude: number;
  /** 波距随机偏移幅度（0 = 规则波距，越大波峰间距越自然随机） */
  waveJitter: number;
}

/** 海域参数表 */
export const OCEAN_PRESETS: Record<OceanKind, OceanPreset> = {
  shallow: {
    kind: "shallow",
    colorEdge: Color3.FromHexString("#0b4558"),
    colorCenter: Color3.FromHexString("#16819a"),
    skyColor: Color3.FromHexString("#d6f2fa"),
    foam: 0.22,
    caustic: 0.26,
    sparkle: 0,
    specPower: 48,
    specStrength: 0.44,
    amplitude: 0.92,
    waveJitter: 0.85,
  },
  deep: {
    kind: "deep",
    colorEdge: Color3.FromHexString("#07223a"),
    colorCenter: Color3.FromHexString("#0e4166"),
    skyColor: Color3.FromHexString("#8cc2e0"),
    foam: 0.12,
    caustic: 0,
    sparkle: 0.38,
    specPower: 72,
    specStrength: 0.56,
    amplitude: 1.2,
    waveJitter: 0.85,
  },
};

/** 默认光照：方位角 135°、高度角 45°（0° = 正上方，指向相机的 -Z 侧） */
export const DEFAULT_LIGHT_AZIMUTH = 135;
export const DEFAULT_LIGHT_ELEVATION = 45;

/** 由方位角/高度角算出指向光源的方向 */
export function lightDirection(azimuthDeg: number, elevationDeg: number): Vector3 {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  const horizontal = Math.cos(el);
  return new Vector3(horizontal * Math.sin(az), horizontal * Math.cos(az), -Math.sin(el));
}

const SKIRT_RINGS = 6;

// 生成单轴网格坐标：地图内部保持均匀细分，外围裙边按二次曲线向外延展
function buildAxisCoords(size: number, innerSegments: number, outerMargin: number): number[] {
  const half = size * 0.5;
  const coords: number[] = [];
  if (outerMargin > 0) {
    for (let i = SKIRT_RINGS; i >= 1; i--) {
      const t = i / SKIRT_RINGS;
      coords.push(-half - outerMargin * t * t);
    }
  }
  for (let i = 0; i <= innerSegments; i++) {
    coords.push((i / innerSegments - 0.5) * size);
  }
  if (outerMargin > 0) {
    for (let i = 1; i <= SKIRT_RINGS; i++) {
      const t = i / SKIRT_RINGS;
      coords.push(half + outerMargin * t * t);
    }
  }
  return coords;
}

// 海面网格：XY 平面上的细分网格（可选外围过渡裙边），顶点着色器再把它推成波浪
function createWaveMesh(scene: Scene, width: number, height: number, segmentsX: number, segmentsY: number, outerMargin: number): Mesh {
  const xs = buildAxisCoords(width, segmentsX, outerMargin);
  const ys = buildAxisCoords(height, segmentsY, outerMargin);
  const totalX = xs.length - 1;
  const totalY = ys.length - 1;
  const minX = xs[0];
  const spanX = xs[totalX] - minX || 1;
  const minY = ys[0];
  const spanY = ys[totalY] - minY || 1;

  const vertexCount = xs.length * ys.length;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices = new Uint32Array(totalX * totalY * 6);

  let vertex = 0;
  for (let y = 0; y <= totalY; y++) {
    const py = ys[y];
    const v = (py - minY) / spanY;
    for (let x = 0; x <= totalX; x++) {
      const px = xs[x];
      positions[vertex * 3] = px;
      positions[vertex * 3 + 1] = py;
      positions[vertex * 3 + 2] = 0;
      normals[vertex * 3] = 0;
      normals[vertex * 3 + 1] = 0;
      normals[vertex * 3 + 2] = -1;
      uvs[vertex * 2] = (px - minX) / spanX;
      uvs[vertex * 2 + 1] = v;
      vertex++;
    }
  }

  let index = 0;
  for (let y = 0; y < totalY; y++) {
    for (let x = 0; x < totalX; x++) {
      const i = y * (totalX + 1) + x;
      indices[index] = i;
      indices[index + 1] = i + 1;
      indices[index + 2] = i + totalX + 1;
      indices[index + 3] = i + 1;
      indices[index + 4] = i + totalX + 2;
      indices[index + 5] = i + totalX + 1;
      index += 6;
    }
  }

  const mesh = new Mesh("ocean", scene);
  const data = new VertexData();
  data.positions = positions;
  data.normals = normals;
  data.uvs = uvs;
  data.indices = indices;
  data.applyToMesh(mesh, false);
  return mesh;
}

// 把海域参数写进着色器 uniform
function applyPreset(surface: OceanSurface, kind: OceanKind): void {
  const preset = OCEAN_PRESETS[kind];
  const material = surface.material;
  material.setColor3("uColorEdge", preset.colorEdge);
  material.setColor3("uColorCenter", preset.colorCenter);
  material.setColor3("uSkyColor", preset.skyColor);
  material.setFloat("uSpecPower", preset.specPower);
  material.setFloat("uSpecStrength", preset.specStrength);
  material.setFloat("uFoamAmount", preset.foam);
  material.setFloat("uCausticAmount", preset.caustic);
  material.setFloat("uSparkleAmount", preset.sparkle);
  material.setFloat("uAmplitude", preset.amplitude);
  material.setFloat("uWaveJitter", preset.waveJitter);
}

/** 铺在场景里的海面（网格 + 着色器材质） */
export interface OceanSurface {
  mesh: Mesh;
  material: ShaderMaterial;
  kind: OceanKind;
  segmentsX: number;
  segmentsY: number;
  /** 切换海域种类，下一帧生效 */
  setKind(kind: OceanKind): void;
  /** 设置光照方向 */
  setLight(azimuthDeg: number, elevationDeg: number): void;
  /** 推进动画时间（秒）；focusSceneY/X 与 heading 用于对齐当前镜头方向的画面上下渐变 */
  refresh(time: number, focusSceneY?: number, focusSceneX?: number, heading?: number): void;
  /** 更新可见视口高度，用于上下渐变的跨度 */
  setViewHeight(viewHeight: number): void;
  dispose(): void;
}

export interface OceanSurfaceOptions {
  scene: Scene;
  kind?: OceanKind;
  /** 海面在世界坐标中的宽度/高度 */
  worldWidth: number;
  worldHeight: number;
  /** 可见视口高度，用于渐变跨度（默认等于 worldHeight） */
  viewHeight?: number;
  /** 网格细分数（默认 200 x 112） */
  segmentsX?: number;
  segmentsY?: number;
  /** 地图外围平滑过渡裙边宽度（世界单位，默认 0 不延展；不影响地图尺寸与坐标） */
  outerMargin?: number;
  /** 渲染分组（决定层叠顺序） */
  renderingGroupId?: number;
}

/** 创建海面；海面以原点为中心 */
export function createOceanSurface(options: OceanSurfaceOptions): OceanSurface {
  const { scene, worldWidth, worldHeight } = options;
  const kind = options.kind ?? DEFAULT_OCEAN_KIND;
  const segmentsX = options.segmentsX ?? 200;
  const segmentsY = options.segmentsY ?? 112;
  const outerMargin = Math.max(0, options.outerMargin ?? 0);

  const mesh = createWaveMesh(scene, worldWidth, worldHeight, segmentsX, segmentsY, outerMargin);
  if (typeof options.renderingGroupId === "number") mesh.renderingGroupId = options.renderingGroupId;
  mesh.isPickable = false;

  const material = new ShaderMaterial(
    "oceanMaterial",
    scene,
    { vertexSource: OCEAN_VERTEX_SHADER, fragmentSource: OCEAN_FRAGMENT_SHADER },
    {
      attributes: ["position"],
      uniforms: [
        "worldViewProjection",
        "uTime",
        "uAmplitude",
        "uWaveJitter",
        "uMapHalfSize",
        "uOuterMargin",
        "uHalfHeight",
        "uFocusX",
        "uFocusY",
        "uForwardX",
        "uForwardY",
        "uColorEdge",
        "uColorCenter",
        "uSkyColor",
        "uLightDir",
        "uSpecPower",
        "uSpecStrength",
        "uFoamAmount",
        "uCausticAmount",
        "uSparkleAmount",
      ],
      needAlphaBlending: outerMargin > 0,
    },
  );
  material.backFaceCulling = false;
  mesh.material = material;

  const surface: OceanSurface = {
    mesh,
    material,
    kind,
    segmentsX,
    segmentsY,
    setKind(next: OceanKind) {
      surface.kind = next;
      applyPreset(surface, next);
    },
    setLight(azimuthDeg: number, elevationDeg: number) {
      material.setVector3("uLightDir", lightDirection(azimuthDeg, elevationDeg));
    },
    refresh(time: number, focusSceneY = 0, focusSceneX = 0, heading = 0) {
      material.setFloat("uTime", time);
      material.setFloat("uFocusX", focusSceneX);
      material.setFloat("uFocusY", focusSceneY);
      material.setFloat("uForwardX", Math.sin(heading));
      material.setFloat("uForwardY", Math.cos(heading));
    },
    setViewHeight(viewHeight: number) {
      material.setFloat("uHalfHeight", viewHeight / 2);
    },
    dispose() {
      mesh.dispose();
      material.dispose();
    },
  };

  applyPreset(surface, kind);
  surface.setLight(DEFAULT_LIGHT_AZIMUTH, DEFAULT_LIGHT_ELEVATION);
  surface.setViewHeight(options.viewHeight ?? worldHeight);
  material.setVector2("uMapHalfSize", new Vector2(worldWidth * 0.5, worldHeight * 0.5));
  material.setFloat("uOuterMargin", outerMargin);
  material.setFloat("uFocusX", 0);
  material.setFloat("uFocusY", 0);
  material.setFloat("uForwardX", 0);
  material.setFloat("uForwardY", 1);
  material.setFloat("uTime", 0);
  return surface;
}
