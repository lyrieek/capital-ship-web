// 程序化天空穹顶（天蓝渐变 + 太阳 + 轻量云层 + 地平线下方海面衔接色）
// 单一低面数球体 + 零纹理 GLSL 着色器，正交俯视下自动关闭，不影响主场景帧率。
import { MeshBuilder, type Mesh, type Scene, ShaderMaterial, type Vector3 } from "@babylonjs/core";
import { lightDirection, OCEAN_PRESETS, type OceanKind } from "./ocean";

/** 主战场太阳默认方向：东北偏上，舰船视角下易于看到太阳，同时给 3D 岛屿提供柔和侧光 */
export const DEFAULT_SUN_AZIMUTH = 35;
export const DEFAULT_SUN_ELEVATION = 26;

const SKY_VERTEX_SHADER = `
  precision highp float;

  attribute vec3 position;
  uniform mat4 worldViewProjection;

  varying vec3 vDir;

  void main(void) {
    vDir = position;
    vec4 clip = worldViewProjection * vec4(position, 1.0);
    // 压到远平面内侧，保证天空永远位于海面、岛屿与舰船之后，且不受 maxZ 裁剪
    gl_Position = vec4(clip.xy, clip.w * 0.9999, clip.w);
  }
`;

const SKY_FRAGMENT_SHADER = `
  precision highp float;

  varying vec3 vDir;

  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSeaColor;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float cloudFbm(vec2 p) {
    float n = 0.0;
    n += 0.56 * valueNoise(p);
    n += 0.29 * valueNoise(p * 2.07 + vec2(17.3, 9.1));
    n += 0.15 * valueNoise(p * 4.19 + vec2(3.7, 28.4));
    return n;
  }

  void main(void) {
    vec3 dir = normalize(vDir);
    // 本场景中 -Z 为天空向上，+Z 为海面以下
    float up = -dir.z;

    vec3 horizonSky = vec3(0.76, 0.89, 0.97);
    vec3 midSky = vec3(0.36, 0.66, 0.91);
    vec3 zenithSky = vec3(0.18, 0.47, 0.78);

    // 地平线以下：衔接地图边缘外侧的深海色，避免俯视/斜视时露白或穿帮
    if (up <= 0.0) {
      float seaMix = smoothstep(0.0, -0.055, up);
      vec3 below = mix(horizonSky * 0.82, uSeaColor, seaMix);
      gl_FragColor = vec4(below, 1.0);
      return;
    }

    // 天空渐变
    vec3 sky = mix(horizonSky, midSky, smoothstep(0.0, 0.28, up));
    sky = mix(sky, zenithSky, smoothstep(0.22, 0.92, up));

    // 太阳本体与柔和大气辉光
    vec3 sunDir = normalize(uSunDir);
    float sunCos = max(dot(dir, sunDir), 0.0);
    float sunGlow = pow(sunCos, 8.0) * 0.22;
    float sunCorona = pow(sunCos, 96.0) * 0.65;
    float sunDisc = smoothstep(0.9984, 0.9995, sunCos);

    sky += vec3(1.0, 0.87, 0.68) * sunGlow;
    sky += vec3(1.0, 0.93, 0.76) * sunCorona;
    sky = mix(sky, vec3(1.0, 0.98, 0.90), sunDisc);

    // 轻量平面投影云层：近地平线处平滑淡出，无锯齿、无光线步进开销
    if (up > 0.015) {
      vec2 cloudUv = dir.xy / (up + 0.16) * 1.15 + vec2(uTime * 0.007, uTime * 0.0025);
      float density = cloudFbm(cloudUv);
      float cloud = smoothstep(0.50, 0.79, density);
      float horizonFade = smoothstep(0.015, 0.22, up);
      cloud *= horizonFade * 0.82;

      vec3 cloudShade = vec3(0.83, 0.90, 0.96);
      vec3 cloudLit = vec3(1.0, 0.98, 0.94);
      vec3 cloudColor = mix(cloudShade, cloudLit, 0.48 + 0.52 * pow(sunCos, 3.0));
      sky = mix(sky, cloudColor, cloud);
    }

    // 地平线薄雾，柔化海天交界
    float haze = exp(-up * 16.0) * 0.35;
    sky = mix(sky, horizonSky, haze);

    gl_FragColor = vec4(sky, 1.0);
  }
`;

export interface SkyDome {
  mesh: Mesh;
  material: ShaderMaterial;
  setEnabled(enabled: boolean): void;
  setSun(azimuthDeg: number, elevationDeg: number): void;
  setSeaKind(kind: OceanKind): void;
  refresh(time: number, cameraPosition: Vector3): void;
  dispose(): void;
}

export interface SkyDomeOptions {
  scene: Scene;
  kind?: OceanKind;
  azimuthDeg?: number;
  elevationDeg?: number;
  renderingGroupId?: number;
}

export function createSkyDome(options: SkyDomeOptions): SkyDome {
  const { scene } = options;
  const mesh = MeshBuilder.CreateSphere("skyDome", { diameter: 200, segments: 12 }, scene);
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  if (typeof options.renderingGroupId === "number") {
    mesh.renderingGroupId = options.renderingGroupId;
  }

  const material = new ShaderMaterial(
    "skyDomeMaterial",
    scene,
    { vertexSource: SKY_VERTEX_SHADER, fragmentSource: SKY_FRAGMENT_SHADER },
    {
      attributes: ["position"],
      uniforms: ["worldViewProjection", "uTime", "uSunDir", "uSeaColor"],
      needAlphaBlending: false,
    },
  );
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  mesh.material = material;

  const setSun = (azimuthDeg: number, elevationDeg: number) => {
    material.setVector3("uSunDir", lightDirection(azimuthDeg, elevationDeg));
  };

  const setSeaKind = (kind: OceanKind) => {
    material.setColor3("uSeaColor", OCEAN_PRESETS[kind].colorEdge);
  };

  setSun(options.azimuthDeg ?? DEFAULT_SUN_AZIMUTH, options.elevationDeg ?? DEFAULT_SUN_ELEVATION);
  setSeaKind(options.kind ?? "shallow");
  material.setFloat("uTime", 0);
  // 默认正交俯视下关闭，切换到透视视角时再开启
  mesh.setEnabled(false);

  return {
    mesh,
    material,
    setEnabled(enabled: boolean) {
      if (mesh.isEnabled() !== enabled) mesh.setEnabled(enabled);
    },
    setSun,
    setSeaKind,
    refresh(time: number, cameraPosition: Vector3) {
      mesh.position.copyFrom(cameraPosition);
      material.setFloat("uTime", time);
    },
    dispose() {
      mesh.dispose();
      material.dispose();
    },
  };
}
