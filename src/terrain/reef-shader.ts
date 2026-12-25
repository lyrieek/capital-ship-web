// 礁石实时海浪交互着色器：直接复用 expanse/ocean-shader.ts 的 OCEAN_WAVE_CHUNK，
// 在片元阶段逐像素解析该世界坐标此刻的精确海浪高度 waveZ，无需改动渲染分组即可实现：
// 1. 浪峰漫过低矮礁石时，礁石自动转入海水暗青吸收与柔和透海隐没，浪谷退去时重新浮现
// 2. 实时水线处激起随波游走的拍礁白沫环（迎浪面浪花更强、背浪面更克制）
// 3. 退浪后的湿润暗岩带与迎光水膜高光，以及与岛屿完全同源的暖阳 + 冷影光照
import { Color3, ShaderMaterial, type Scene } from "@babylonjs/core";
import { DEFAULT_OCEAN_KIND, OCEAN_PRESETS, OCEAN_WAVE_CHUNK, type OceanKind } from "../expanse";
import type { RgbColor, TerrainStyle } from "./style";

const REEF_VERTEX_SHADER = `
precision highp float;

attribute vec3 position;
attribute vec3 normal;
attribute vec4 color;

uniform mat4 world;
uniform mat4 worldViewProjection;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vColor;

void main(void) {
  vec4 wp = world * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize((world * vec4(normal, 0.0)).xyz);
  vColor = color.rgb;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

const REEF_FRAGMENT_SHADER = `
precision highp float;

uniform float uTime;
uniform float uAmplitude;
uniform float uWaveJitter;
uniform vec3 uShallowTint;
uniform vec3 uDeepTint;
uniform vec3 uFoamColor;
uniform vec3 uWetRockTint;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vColor;

${OCEAN_WAVE_CHUNK}

void main(void) {
  vec2 wp = vWorldPos.xy;
  vec3 N = normalize(vNormal);
  if (N.z > 0.0) N = -N;

  // 1) 与海面严格同相的实时波浪高度（乘 0.78 让高礁尖常露可辨识，中低礁随涌浪显著淹没/露出）
  vec3 swell = waveSwell(wp, uTime, uWaveJitter);
  float waveZ = -swell.x * uAmplitude * 0.78;
  // submerge > 0 表示该点此刻被海浪漫过没入水下；< 0 表示露出水面之上
  float submerge = vWorldPos.z - waveZ;

  // 2) 与岛屿/植被同源的暖阳 + 冷天光基础受光
  vec3 sunDir = normalize(vec3(0.515, 0.736, -0.438));
  float ndl = max(dot(N, sunDir), 0.0);
  float sunTerm = smoothstep(0.03, 0.88, ndl);
  float hemiT = clamp(-N.z * 0.5 + 0.5, 0.0, 1.0);
  vec3 skyLight = mix(vec3(0.14, 0.24, 0.32), vec3(0.84, 0.92, 0.98), hemiT) * 0.68;
  vec3 sunLightCol = vec3(1.0, 0.945, 0.82) * (0.58 * sunTerm);

  float grain = valueNoise(wp * 0.18) * 0.6 + valueNoise(wp * 0.45) * 0.4;
  vec3 rockAlbedo = vColor * (0.9 + 0.18 * grain);

  // 3) 潮汐湿岩带：露出水面 0..3.6 单位内呈深色湿润岩面，并带微弱迎光水膜反光
  float wetBand = 1.0 - smoothstep(-0.3, 3.8, -submerge);
  rockAlbedo = mix(rockAlbedo, rockAlbedo * 0.56 + uWetRockTint * 0.14, wetBand * 0.78);
  vec3 dryOrWetLit = rockAlbedo * (skyLight + sunLightCol);

  // 迎光湿岩水膜高光（退浪瞬间波光粼粼）
  vec3 viewDir = vec3(0.0, 0.0, -1.0);
  vec3 halfV = normalize(sunDir + viewDir);
  float wetSpec = pow(max(dot(N, halfV), 0.0), 22.0) * wetBand * (1.0 - smoothstep(0.0, 1.2, submerge));
  dryOrWetLit += vec3(0.32, 0.42, 0.48) * wetSpec;

  // 4) 被波峰漫过（submerge > 0）：按水深做 Beer-Lambert 红光吸收，沉入暗青水下礁影
  float depth = max(0.0, submerge);
  vec3 absorption = exp(-depth * vec3(0.34, 0.17, 0.11));
  vec3 waterTint = mix(uShallowTint, uDeepTint, smoothstep(0.0, 7.0, depth));
  vec3 submergedColor = mix(waterTint * 0.78, dryOrWetLit * absorption * 0.82, exp(-depth * 0.24));
  float underMask = smoothstep(-0.25, 0.65, submerge);
  vec3 finalColor = mix(dryOrWetLit, submergedColor, underMask);

  // 5) 实时拍礁白沫：紧贴动态水线 submerge ≈ 0，迎浪面（法线逆着主涌浪方向）浪花更盛
  float windward = clamp(dot(normalize(N.xy + vec2(0.0001)), -WAVE_MAIN_DIR) * 0.5 + 0.5, 0.0, 1.0);
  float foamNoise = valueNoise(wp * 0.16 - WAVE_MAIN_DIR * uTime * 0.55) * 0.65
                  + valueNoise(wp * 0.36 + vec2(uTime * 0.32, -uTime * 0.28)) * 0.35;
  float waveRise = smoothstep(-3.0, 5.0, swell.x);
  float foamLine = exp(-pow((submerge + 0.15) / (0.78 + 0.52 * windward), 2.0));
  // 浪头刚漫过低礁顶时在礁顶激起一层薄碎沫
  float crestWash = smoothstep(-0.4, 0.5, submerge) * (1.0 - smoothstep(0.8, 3.2, submerge)) * clamp(-N.z, 0.0, 1.0) * waveRise;
  float foam = (foamLine * (0.45 + 0.55 * windward) + crestWash * 0.55) * smoothstep(0.24, 0.8, foamNoise);
  finalColor = mix(finalColor, uFoamColor, clamp(foam * 0.88, 0.0, 0.86));

  // 6) 透明度：水上 1.0 完全不透明；没入波峰越深越柔和淡入下方真实海面，同时保留可见暗礁轮廓
  float submergeAlpha = mix(0.92, 0.24, smoothstep(0.3, 6.2, depth));
  float alpha = mix(1.0, submergeAlpha, underMask);
  alpha = max(alpha, clamp(foam * 0.9, 0.0, 0.92));

  gl_FragColor = vec4(finalColor, alpha);
}
`;

function toColor3(c: RgbColor): Color3 {
  return new Color3(c.r, c.g, c.b);
}

export interface ReefWaveMaterialHandle {
  material: ShaderMaterial;
  syncOcean(time: number, kind: OceanKind): void;
  dispose(): void;
}

/** 创建与海面同相起伏的动态礁石着色器材质（全图礁石合批 1 次 DrawCall） */
export function createReefWaveShaderMaterial(name: string, scene: Scene, style: TerrainStyle): ReefWaveMaterialHandle {
  const pal = style.palette;
  const material = new ShaderMaterial(
    name,
    scene,
    { vertexSource: REEF_VERTEX_SHADER, fragmentSource: REEF_FRAGMENT_SHADER },
    {
      attributes: ["position", "normal", "color"],
      uniforms: ["world", "worldViewProjection", "uTime", "uAmplitude", "uWaveJitter", "uShallowTint", "uDeepTint", "uFoamColor", "uWetRockTint"],
      needAlphaBlending: true,
    },
  );
  material.backFaceCulling = true;
  // 保持深度写入开启：水上不透明礁石彼此严格遮挡，水下淹没部分柔和透出下方组 0 海面
  material.disableDepthWrite = false;
  material.setColor3("uShallowTint", toColor3(pal.shoalMid));
  material.setColor3("uDeepTint", toColor3(pal.shoalEdge));
  material.setColor3("uFoamColor", toColor3(pal.shoalFoam));
  material.setColor3("uWetRockTint", toColor3(pal.boulderWet));

  let currentKind: OceanKind | null = null;
  const applyOceanKind = (kind: OceanKind) => {
    if (currentKind === kind) return;
    currentKind = kind;
    const preset = OCEAN_PRESETS[kind];
    material.setFloat("uAmplitude", preset.amplitude);
    material.setFloat("uWaveJitter", preset.waveJitter);
    // 让水下折射色随浅海/深海切换微调，融入不同海域底色
    material.setColor3("uShallowTint", Color3.Lerp(toColor3(pal.shoalMid), preset.colorCenter, 0.45));
    material.setColor3("uDeepTint", Color3.Lerp(toColor3(pal.shoalEdge), preset.colorEdge, 0.55));
  };

  applyOceanKind(DEFAULT_OCEAN_KIND);
  material.setFloat("uTime", 0);

  return {
    material,
    syncOcean(time: number, kind: OceanKind) {
      applyOceanKind(kind);
      material.setFloat("uTime", time);
    },
    dispose() {
      material.dispose();
    },
  };
}
