// 海面着色器源码（GLSL）
// 全部程序化生成，不再依赖 Canvas 2D 绘制的动态贴图：
// - 主体涌浪：多列方向波叠加，顶点做位移、片元做解析法线
// - 细浪：只扰动法线，制造细碎的高光闪烁
// - 焦散 / 白沫 / 浮游闪烁：片元里按海域参数生成
// - 动态高光：Blinn-Phong 半程向量，坡度变化直接反映到高光上

// 波形场公共代码：顶点、片元与动态礁石着色器共用（保证礁石拍浪与海面波峰严格同相）
export const OCEAN_WAVE_CHUNK = `
  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  // 叠加一列方向波，返回 vec3(高度, dh/dx, dh/dy)
  vec3 addWave(vec3 acc, vec2 p, vec2 dir, float freq, float amp, float speed, float t, float warp) {
    float phase = dot(p, dir) * freq + t * speed + warp;
    float s = sin(phase);
    float c = cos(phase);
    return vec3(acc.x + amp * s, acc.y + amp * freq * c * dir.x, acc.z + amp * freq * c * dir.y);
  }

  // 主浪方向与参数（斜向涌浪，避免与屏幕边缘平行形成机械条纹）
  const vec2 WAVE_MAIN_DIR = vec2(0.415, 0.910);
  const float WAVE_MAIN_FREQ = 0.016;
  const float WAVE_MAIN_SPEED = 1.02;

  // 低频相位扰动 + 波距随机偏移（uWaveJitter 控制随机偏移幅度）
  float waveWarp(vec2 p, float t, float jitter) {
    float base = 0.90 * sin(dot(p, vec2(0.210, 0.980)) * 0.0035 + t * 0.15)
               + 0.60 * sin(dot(p, vec2(-0.630, 0.780)) * 0.0024 - t * 0.11);
    if (jitter <= 0.001) return base;
    float n1 = valueNoise(p * 0.0028 + vec2(t * 0.035, t * 0.055)) * 2.0 - 1.0;
    float n2 = valueNoise(p * 0.0062 + vec2(-t * 0.045, t * 0.025) + vec2(17.3, 31.7)) * 2.0 - 1.0;
    return base + (n1 * 2.1 + n2 * 0.95) * jitter;
  }

  // 次浪独立的波距随机偏移，打破斜向次浪的等距条纹感
  float waveWarpSecondary(vec2 p, float t, float jitter) {
    if (jitter <= 0.001) return 0.0;
    float n = valueNoise(p * 0.0036 + vec2(t * 0.05, -t * 0.03) + vec2(43.1, 11.9)) * 2.0 - 1.0;
    return n * 2.4 * jitter;
  }

  // 主体涌浪：不同方向/波长/速度的四列行波（接收外部已算好的 warp，避免片元重复计算）
  vec3 waveSwellWithWarp(vec2 p, float t, float warp, float warp2) {
    vec3 acc = vec3(0.0);
    acc = addWave(acc, p, WAVE_MAIN_DIR, WAVE_MAIN_FREQ, 7.00, WAVE_MAIN_SPEED, t, warp);
    acc = addWave(acc, p, vec2(0.851, 0.525), 0.029, 3.20, 1.55, t, warp * 0.6 + warp2);
    acc = addWave(acc, p, vec2(-0.548, 0.836), 0.047, 1.50, 2.10, t, warp * 0.4 - warp2 * 0.5);
    acc = addWave(acc, p, vec2(0.955, -0.297), 0.081, 0.70, 2.90, t, warp2 * 0.35);
    return acc;
  }

  vec3 waveSwell(vec2 p, float t, float jitter) {
    return waveSwellWithWarp(p, t, waveWarp(p, t, jitter), waveWarpSecondary(p, t, jitter));
  }

  // 地图外围过渡系数：地图内为 0，向外平滑渐变为 1（margin <= 0 时关闭）
  float outerEdgeFade(vec2 p, vec2 halfSize, float margin) {
    if (margin <= 0.001) return 0.0;
    vec2 innerHalf = max(halfSize - vec2(margin * 0.08), vec2(1.0));
    vec2 over = max(abs(p) - innerHalf, vec2(0.0));
    float dist = length(over);
    return smoothstep(0.0, margin * 1.05, dist);
  }

  // 细浪：只用来扰动法线，让高光碎成细密的光点
  vec3 waveRipple(vec2 p, float t) {
    vec3 acc = vec3(0.0);
    acc = addWave(acc, p, vec2(0.310, 0.950), 0.090, 0.045, 4.20, t, 0.0);
    acc = addWave(acc, p, vec2(-0.870, 0.490), 0.140, 0.020, 5.60, t, 0.0);
    return acc;
  }
`;

// 焦散 / 闪烁：仅片元使用
const DETAIL_CHUNK = `
  // 焦散：旋转双族有机波纹，避免与世界 XY 轴平行的网格感
  float caustic(vec2 p, float t) {
    vec2 q = vec2(p.x * 0.82 - p.y * 0.57, p.x * 0.57 + p.y * 0.82);
    float a = abs(sin(q.x * 0.062 + t * 0.58 + sin(q.y * 0.044 - t * 0.34) * 2.1));
    float b = abs(sin(q.y * 0.056 - t * 0.44 + sin(q.x * 0.039 + t * 0.27) * 2.1));
    float v = min(a, b);
    return pow(1.0 - v, 7.0);
  }

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  // 浮游闪烁：单元内随机偏移的柔边微光点 + 低频疏密调制，避免规整网格感
  float sparkle(vec2 p, float t) {
    vec2 g = p * 0.11;
    vec2 cell = floor(g);
    vec2 f = fract(g);
    vec2 rnd = hash22(cell);
    float h = hash21(cell + rnd * 19.7);
    float present = smoothstep(0.80, 0.99, h);
    vec2 center = 0.25 + 0.50 * rnd;
    float radius = 0.15 + 0.09 * rnd.x;
    float dotMask = smoothstep(radius, 0.0, length(f - center));
    dotMask *= dotMask;
    float tw = 0.5 + 0.5 * sin(t * (1.4 + rnd.y * 2.1) + h * 62.83);
    tw = tw * tw * tw;
    float patchMask = smoothstep(0.35, 0.85, valueNoise(p * 0.014 + vec2(t * 0.03, -t * 0.02)));
    return present * dotMask * tw * patchMask;
  }
`;

/** 顶点着色器：沿视线方向（-Z）做波浪位移 */
export const OCEAN_VERTEX_SHADER = `
  precision highp float;

  attribute vec3 position;

  uniform mat4 worldViewProjection;
  uniform float uTime;
  uniform float uAmplitude;
  uniform float uWaveJitter;
  uniform vec2 uMapHalfSize;
  uniform float uOuterMargin;

  varying vec3 vPosition;

  ${OCEAN_WAVE_CHUNK}

  void main(void) {
    vec3 w = waveSwell(position.xy, uTime, uWaveJitter);
    float edgeFade = outerEdgeFade(position.xy, uMapHalfSize, uOuterMargin);
    // 波峰朝相机方向（-Z）隆起；地图外围裙边随距离平滑衰减至水平
    vPosition = vec3(position.xy, -w.x * uAmplitude * (1.0 - edgeFade));
    gl_Position = worldViewProjection * vec4(vPosition, 1.0);
  }
`;

/** 片元着色器：底色渐变 + 焦散 + 白沫 + 动态高光 + 闪烁 */
export const OCEAN_FRAGMENT_SHADER = `
  precision highp float;

  varying vec3 vPosition;

  uniform float uTime;
  uniform float uAmplitude;
  uniform float uWaveJitter;
  uniform vec2 uMapHalfSize;
  uniform float uOuterMargin;
  uniform float uHalfHeight;
  uniform float uFocusX;
  uniform float uFocusY;
  uniform float uForwardX;
  uniform float uForwardY;
  uniform vec3 uColorEdge;
  uniform vec3 uColorCenter;
  uniform vec3 uSkyColor;
  uniform vec3 uLightDir;
  uniform float uSpecPower;
  uniform float uSpecStrength;
  uniform float uFoamAmount;
  uniform float uCausticAmount;
  uniform float uSparkleAmount;

  ${OCEAN_WAVE_CHUNK}
  ${DETAIL_CHUNK}

  void main(void) {
    vec2 p = vPosition.xy;
    float edgeFade = outerEdgeFade(p, uMapHalfSize, uOuterMargin);
    float waveKeep = 1.0 - edgeFade;

    // 解析法线：涌浪 + 细浪一起算，并复用同一份 waveWarp 给后续波峰线使用
    float warp = waveWarp(p, uTime, uWaveJitter);
    float warp2 = waveWarpSecondary(p, uTime, uWaveJitter);
    vec3 swell = waveSwellWithWarp(p, uTime, warp, warp2);
    vec3 ripple = waveRipple(p, uTime);
    vec2 grad = (swell.yz + ripple.yz) * uAmplitude * waveKeep;
    float slope = length(grad);

    // 相机固定在 -Z 俯视，法线朝向相机
    vec3 N = normalize(vec3(-grad.x, -grad.y, -1.0));
    vec3 V = vec3(0.0, 0.0, -1.0);
    vec3 L = normalize(uLightDir);
    vec3 H = normalize(L + V);

    float ndl = max(dot(N, L), 0.0);
    float ndh = max(dot(N, H), 0.0);
    float spec = pow(ndh, uSpecPower) * uSpecStrength * waveKeep;
    float sheen = pow(ndh, 4.0) * 0.20 * uSpecStrength * waveKeep;

    // 底色：以当前相机焦点为中心、沿屏幕上下方向渐变（平移与 360° 旋转视角时均保持观感一致）
    float alongView = (p.x - uFocusX) * uForwardX + (p.y - uFocusY) * uForwardY;
    float vgrad = clamp(abs(alongView) / max(uHalfHeight, 1.0), 0.0, 1.0);
    vec3 base = mix(uColorCenter, uColorEdge, vgrad);

    // 波峰线：主次涌浪混合，弱化单一方向贯穿全屏的规则条纹感
    float crestPhase = dot(p, WAVE_MAIN_DIR) * WAVE_MAIN_FREQ + uTime * WAVE_MAIN_SPEED + warp;
    float crest = sin(crestPhase + 0.24 * sin(dot(p, vec2(-0.548, 0.836)) * 0.018 + uTime * 1.4));
    float main2 = sin(dot(p, vec2(0.851, 0.525)) * 0.029 + uTime * 1.55 + warp * 0.6 + warp2);
    float band = clamp(0.62 * crest + 0.38 * main2, -1.0, 1.0) * 0.5 + 0.5;
    base *= mix(0.93, 1.07, mix(0.5, band, waveKeep));

    // 坡面反光：坡度越大越偏天空色
    base = mix(base, uSkyColor, clamp(slope * 0.42, 0.0, 0.17));

    // 焦散（浅海）：用低频有机斑块与波峰透光调制，仅在浅水透光区若隐若现，不再铺满整片深水
    if (uCausticAmount > 0.001 && waveKeep > 0.001) {
      float causticPatch = smoothstep(0.32, 0.84, valueNoise(p * 0.0048 + vec2(-uTime * 0.025, uTime * 0.02)));
      float sunlitWave = mix(0.28, 1.0, smoothstep(0.30, 0.90, band));
      base += caustic(p, uTime) * uCausticAmount * waveKeep * causticPatch * sunlitWave * uColorCenter * 0.20;
    }

    // 白沫（浅海）：用低频噪声把长波峰打断成错落自然的碎浪冠，消除贯穿屏幕的灰白长条带
    if (uFoamAmount > 0.001 && waveKeep > 0.001 && crest > 0.86) {
      float crestBreak = smoothstep(0.36, 0.80, valueNoise(p * 0.0055 + vec2(uTime * 0.05, -uTime * 0.035)));
      float detailNoise = valueNoise(p * 0.055 + vec2(uTime * 0.28, uTime * 0.14));
      float foam = smoothstep(0.89, 1.0, crest) * crestBreak * smoothstep(0.24, 0.86, detailNoise) * uFoamAmount * waveKeep * 1.35;
      base = mix(base, vec3(0.86, 0.95, 0.99), clamp(foam, 0.0, 0.85));
    }

    // 漫反射 + 高光
    vec3 color = base * (0.62 + 0.38 * ndl);
    color += vec3(1.0, 0.97, 0.90) * (spec + sheen);

    // 浮游闪烁（深海，仅强度 > 0 时计算）
    if (uSparkleAmount > 0.001 && waveKeep > 0.001) {
      float glint = sparkle(p, uTime) * uSparkleAmount * waveKeep;
      color += vec3(0.75, 0.90, 1.0) * glint * (0.14 + spec * 1.2);
    }

    // 地图外围平滑融入远海色与天空地平线薄雾，消除矩形断层
    if (edgeFade > 0.001) {
      color = mix(color, uColorEdge, smoothstep(0.0, 0.85, edgeFade));
    }
    float alpha = uOuterMargin > 0.001 ? 1.0 - smoothstep(0.45, 1.0, edgeFade) : 1.0;

    gl_FragColor = vec4(color, alpha);
  }
`;
