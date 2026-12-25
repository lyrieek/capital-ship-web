// 岛屿地表程序化逐像素着色器：彻底消除低密度顶点色插值的“橡皮泥/塑料感”。
// 基于世界坐标与地形高程/岸距/坡度，在片元阶段生成：
// 1. 潮湿水线暗边与沙滩冲刷细纹 + 细沙颗粒
// 2. 多尺度有机草甸/林地斑驳肌理与土壤过渡带
// 3. 陡坡裸岩层理裂隙与解析法线微凹凸（无需导数扩展，全平台无闪烁）
// 4. 与主场景太阳光一致的暖阳/冷影立体受光与轻微地形等高层次
import { Color3, ShaderMaterial, type Scene } from "@babylonjs/core";
import type { RgbColor, TerrainStyle } from "./style";

const ISLAND_VERTEX_SHADER = `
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

const ISLAND_FRAGMENT_SHADER = `
precision highp float;

uniform vec3 uWetSand;
uniform vec3 uSand;
uniform vec3 uSoil;
uniform vec3 uGrassLight;
uniform vec3 uGrassDark;
uniform vec3 uRock;
uniform vec3 uRockPeak;
uniform float uSoilBandWidth;
uniform float uRockSlopeBias;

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

float fbm3(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 3; i++) {
    v += a * valueNoise(p);
    p = rot * p * 2.07 + vec2(17.3, 31.7);
    a *= 0.48;
  }
  return v;
}

// 用于微法线凹凸采样的连续细节高度函数
float detailHeight(vec2 wp, float rockMask, float sandMask) {
  float med = valueNoise(wp * 0.095);
  float fine = valueNoise(wp * 0.28);
  float strata = sin(-vWorldPos.z * 0.55 + med * 4.2) * 0.5 + 0.5;
  float grassBump = med * 0.55 + fine * 0.45;
  float rockBump = strata * 0.52 + med * 0.28 + fine * 0.20;
  float sandBump = fine * 0.65 + valueNoise(wp * 0.52) * 0.35;
  return mix(mix(grassBump, rockBump, rockMask), sandBump, sandMask);
}

void main(void) {
  vec2 wp = vWorldPos.xy;
  float elev = max(0.0, -vWorldPos.z);
  float profile = vUV.x;
  float inland = vUV.y;

  vec3 baseN = normalize(vNormal);
  if (baseN.z > 0.0) baseN = -baseN;
  float slope = 1.0 - clamp(-baseN.z, 0.0, 1.0);

  // 1) 多尺度世界空间噪声：彻底打破大三角面线性渐变
  float macroN = fbm3(wp * 0.016);
  float medN = fbm3(wp * 0.058 + vec2(11.4, -7.2));
  float fineN = valueNoise(wp * 0.22);
  float microN = valueNoise(wp * 0.58);

  // 用噪声打碎色带边界，形成自然的沙舌、草坡与裸岩露头
  float pBroken = profile + (macroN - 0.5) * 0.085 + (medN - 0.5) * 0.035;
  float inlandBroken = inland + (medN - 0.5) * 0.032;

  // 2) 沙滩带：湿沙潮汐线 + 岸线冲刷细纹 + 细沙颗粒
  float wetMask = 1.0 - smoothstep(0.025, 0.095, inlandBroken);
  float waveRipple = sin(inland * 78.0 + macroN * 5.2 + medN * 2.4) * 0.5 + 0.5;
  vec3 sandCol = mix(uSand, uWetSand * 0.84, wetMask);
  // 紧贴潮线的湿润暗痕
  float tideRim = exp(-pow((inlandBroken - 0.068) / 0.022, 2.0));
  sandCol = mix(sandCol, uWetSand * 0.72, tideRim * 0.45);
  sandCol *= 0.91 + 0.12 * fineN + 0.06 * microN - 0.045 * waveRipple * (1.0 - wetMask * 0.4);

  // 3) 土壤与植被带：大块林荫暗斑 + 暖亮草甸 + 细碎草丛肌理
  float grassClump = clamp(macroN * 0.62 + medN * 0.38, 0.0, 1.0);
  vec3 grassCol = mix(uGrassDark, uGrassLight, smoothstep(0.24, 0.78, grassClump));
  // 细微草丛颗粒与阳光斑驳
  grassCol *= 0.86 + 0.22 * fineN + 0.08 * microN;

  // 内陆偶现的裸土/红土斑块
  float soilPatch = smoothstep(0.64, 0.84, medN * 0.7 + macroN * 0.3);
  vec3 soilCol = uSoil * (0.84 + 0.26 * fineN + 0.1 * microN);
  grassCol = mix(grassCol, soilCol, soilPatch * 0.42);

  // 沙滩 → 土壤过渡带 → 草地混合
  float soilStart = 0.095;
  float soilEnd = soilStart + max(0.08, uSoilBandWidth);
  float landT = smoothstep(soilStart, soilEnd, pBroken);
  float soilBand = sin(clamp((pBroken - soilStart) / max(0.01, soilEnd - soilStart), 0.0, 1.0) * 3.14159);
  vec3 albedo = mix(sandCol, grassCol, landT);
  albedo = mix(albedo, soilCol, clamp(soilBand * (0.48 + 0.38 * medN), 0.0, 0.78));

  // 4) 陡坡与高脊裸岩：层理节理纹 + 裂隙压暗
  float rockRaw = (slope - 0.16 + uRockSlopeBias) * 3.1 + max(0.0, pBroken - 0.64) * 1.9 + (medN - 0.5) * 0.38;
  float rockMask = clamp(smoothstep(0.12, 0.78, rockRaw), 0.0, 0.94);
  if (rockMask > 0.005) {
    float strata = sin(elev * 0.55 + macroN * 4.5 + medN * 2.0) * 0.5 + 0.5;
    float crack = smoothstep(0.22, 0.42, valueNoise(wp * 0.14 + vec2(macroN * 2.2)));
    vec3 rockTone = mix(uRock, uRockPeak, clamp(profile * 0.85 + strata * 0.35, 0.0, 1.0));
    rockTone *= (0.76 + 0.28 * crack) * (0.88 + 0.18 * fineN);
    albedo = mix(albedo, rockTone, rockMask);
  }

  // 与烘焙顶点色轻微融合，保留岛心/山谷的大尺度色彩基调
  albedo = mix(albedo, vColor.rgb, 0.14);

  // 5) 解析法线微凹凸：按地貌赋予不同粗糙度（岩石最粗粝，草地中等，沙滩细腻）
  float sandMask = 1.0 - landT;
  float eps = 1.6;
  float hL = detailHeight(wp - vec2(eps, 0.0), rockMask, sandMask);
  float hR = detailHeight(wp + vec2(eps, 0.0), rockMask, sandMask);
  float hD = detailHeight(wp - vec2(0.0, eps), rockMask, sandMask);
  float hU = detailHeight(wp + vec2(0.0, eps), rockMask, sandMask);
  float bumpStrength = mix(mix(0.26, 0.58, rockMask), 0.14, sandMask);
  vec3 N = normalize(baseN + vec3((hL - hR) * bumpStrength, (hD - hU) * bumpStrength, 0.0));

  // 6) 场景级暖阳 + 冷影光照（与 babylon/scene.ts 保持一致，拉大迎光脊与背光坡立体感）
  vec3 sunDir = normalize(vec3(0.515, 0.736, -0.438));
  float ndl = max(dot(N, sunDir), 0.0);
  // 柔和半兰伯特避免背光面死黑，同时保留明显明暗交界线
  float sunTerm = smoothstep(0.04, 0.88, ndl);
  float hemiT = clamp(-N.z * 0.5 + 0.5, 0.0, 1.0);

  vec3 skyLight = mix(vec3(0.14, 0.24, 0.31), vec3(0.84, 0.91, 0.97), hemiT) * 0.66;
  vec3 sunLightCol = vec3(1.0, 0.945, 0.82) * (0.56 * sunTerm);

  // 7) 极克制的地形等高层次 + 谷地环境遮蔽（俯视下山峰高低一目了然）
  float ridgeAO = 0.88 + 0.14 * clamp(profile, 0.0, 1.0);
  float contourWave = abs(fract(elev * 0.115) - 0.5);
  float contourLine = (1.0 - smoothstep(0.0, 0.075, contourWave)) * smoothstep(0.12, 0.32, profile);
  vec3 litColor = albedo * (skyLight + sunLightCol) * ridgeAO;
  litColor *= 1.0 - contourLine * 0.055;

  gl_FragColor = vec4(litColor, 1.0);
}
`;

function toColor3(c: RgbColor): Color3 {
  return new Color3(c.r, c.g, c.b);
}

/** 创建岛屿程序化地表着色器材质（与 TerrainStyle 绑定，全图岛屿合批 1 次 DrawCall） */
export function createIslandShaderMaterial(name: string, scene: Scene, style: TerrainStyle): ShaderMaterial {
  const pal = style.palette;
  const prof = style.profile;
  const material = new ShaderMaterial(
    name,
    scene,
    { vertexSource: ISLAND_VERTEX_SHADER, fragmentSource: ISLAND_FRAGMENT_SHADER },
    {
      attributes: ["position", "normal", "uv", "color"],
      uniforms: [
        "world",
        "worldViewProjection",
        "uWetSand",
        "uSand",
        "uSoil",
        "uGrassLight",
        "uGrassDark",
        "uRock",
        "uRockPeak",
        "uSoilBandWidth",
        "uRockSlopeBias",
      ],
    },
  );
  material.backFaceCulling = false;
  material.setColor3("uWetSand", toColor3(pal.wetSand));
  material.setColor3("uSand", toColor3(pal.sand));
  material.setColor3("uSoil", toColor3(pal.soil));
  material.setColor3("uGrassLight", toColor3(pal.grassLight));
  material.setColor3("uGrassDark", toColor3(pal.grassDark));
  material.setColor3("uRock", toColor3(pal.rock));
  material.setColor3("uRockPeak", toColor3(pal.rockPeak));
  material.setFloat("uSoilBandWidth", prof.soilBandWidth);
  material.setFloat("uRockSlopeBias", prof.rockSlopeBias);
  return material;
}
