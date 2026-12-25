// 舰船水线泡沫与船首 V 字破浪（Kelvin Wake）：
// 紧贴海面渲染（与舰船同组、alphaIndex=0、z 略低于船底且不写深度），
// 消除 3D 舰体「浮在海面贴图之上」的割裂感。全场景共享同一份 ShaderMaterial。
import { MeshBuilder, ShaderMaterial, type Mesh, type Scene } from "@babylonjs/core";

const WATERLINE_VERTEX_SHADER = `
precision highp float;

attribute vec3 position;
attribute vec2 uv;

uniform mat4 worldViewProjection;

varying vec2 vUV;

void main(void) {
  vUV = uv;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

const WATERLINE_FRAGMENT_SHADER = `
precision highp float;

uniform float uTime;
uniform float uSpeed;
uniform float uPhase;

varying vec2 vUV;

float hash12(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

void main(void) {
  // Plane 在局部 X 方向覆盖 [-0.95, +0.65] * len（宽 1.6 * len），
  // 船中心位于 u = 0.95 / 1.6 = 0.59375，船首在 u ≈ 0.906，船尾在 u ≈ 0.281。
  float hx = (vUV.x - 0.59375) / 0.3125; // 船体归一坐标：-1 船尾，+1 船首
  float hy = (vUV.y - 0.5) * 2.0;        // -1..1（对应 ±1.5 * wid）

  // 1) 贴舷水线呼吸白沫：沿尖首流线船体轮廓外缘柔和包裹
  float bowTaper = hx > 0.0 ? mix(1.0, 0.16, pow(clamp(hx, 0.0, 1.0), 1.45)) : mix(1.0, 0.58, pow(clamp(-hx, 0.0, 1.0), 1.8));
  float hullHalfY = 0.33 * bowTaper;
  float edgeY = abs(hy) - hullHalfY;
  float insideLen = smoothstep(-1.12, -0.92, hx) * (1.0 - smoothstep(0.92, 1.12, hx));
  float waveRipple = noise2(vec2(hx * 5.0 - uTime * (1.2 + uSpeed * 3.5), hy * 7.0 + uPhase));
  float waterlineBand = exp(-pow(max(edgeY, 0.0) / (0.11 + 0.05 * waveRipple), 2.0))
                      * smoothstep(-0.16, 0.02, edgeY)
                      * insideLen;
  float idleBreath = 0.72 + 0.28 * sin(uTime * 2.2 + uPhase + hx * 4.0);
  float waterlineAlpha = waterlineBand * (0.20 + 0.22 * uSpeed) * idleBreath * (0.65 + 0.55 * waveRipple);

  // 2) 船首 V 字开尔文破浪（Kelvin Wake）：从船首尖端向船尾两侧张开
  float fromBow = 1.02 - hx; // 船首处为 0，向船尾递增到 ~2.9
  float wakeAlpha = 0.0;
  if (fromBow > 0.0 && uSpeed > 0.02) {
    float absY = abs(hy);
    // 主 V 字破浪线 + 内侧一道较柔和的次级波纹
    float armY = 0.06 + fromBow * 0.34;
    float armWidth = 0.075 + fromBow * 0.055;
    float dArm = abs(absY - armY);
    float primaryArm = exp(-pow(dArm / armWidth, 2.0));

    float innerArmY = 0.03 + fromBow * 0.21;
    float innerArm = exp(-pow(abs(absY - innerArmY) / (armWidth * 0.85), 2.0)) * 0.45;

    // 船首正前方撞水白沫花
    float bowCrest = exp(-pow(fromBow / 0.22, 2.0)) * exp(-pow(absY / 0.16, 2.0)) * 0.7;

    float flowNoise = noise2(vec2(fromBow * 4.2 - uTime * (3.8 + uSpeed * 2.8), absY * 6.5 + uPhase));
    float backFade = smoothstep(0.0, 0.14, fromBow) * (1.0 - smoothstep(1.35, 2.75, fromBow));
    float sideFade = 1.0 - smoothstep(0.78, 0.98, absY);

    wakeAlpha = ((primaryArm + innerArm) * backFade * (0.55 + 0.65 * flowNoise) + bowCrest) * sideFade * uSpeed * 0.58;
  }

  float alpha = clamp(waterlineAlpha + wakeAlpha, 0.0, 0.72);
  if (alpha < 0.008) discard;

  // 泡沫偏冷白带微弱海青色，高强度波峰更白
  vec3 foamColor = mix(vec3(0.72, 0.91, 0.96), vec3(0.95, 0.99, 1.0), clamp(alpha * 1.6, 0.0, 1.0));
  gl_FragColor = vec4(foamColor, alpha);
}
`;

interface WaterlineCache {
  material: ShaderMaterial;
}

const waterlineCaches = new WeakMap<Scene, WaterlineCache>();

function getWaterlineMaterial(scene: Scene): ShaderMaterial {
  const existing = waterlineCaches.get(scene);
  if (existing) return existing.material;

  const material = new ShaderMaterial(
    "shipWaterlineShaderMat",
    scene,
    { vertexSource: WATERLINE_VERTEX_SHADER, fragmentSource: WATERLINE_FRAGMENT_SHADER },
    {
      attributes: ["position", "uv"],
      uniforms: ["worldViewProjection", "uTime", "uSpeed", "uPhase"],
      needAlphaBlending: true,
    },
  );
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  material.setFloat("uTime", 0);
  material.setFloat("uSpeed", 0);
  material.setFloat("uPhase", 0);

  // 每次绑定网格前从 mesh.metadata 写入该舰船的瞬时航速与相位，全场景零克隆共享同一材质
  material.onBindObservable.add((boundMesh) => {
    const meta = boundMesh.metadata as { speed?: number; phase?: number } | null;
    material.setFloat("uSpeed", meta?.speed ?? 0);
    material.setFloat("uPhase", meta?.phase ?? 0);
  });

  const timeObserver = scene.onBeforeRenderObservable.add(() => {
    material.setFloat("uTime", performance.now() * 0.001);
  });
  scene.onDisposeObservable.addOnce(() => {
    scene.onBeforeRenderObservable.remove(timeObserver);
    waterlineCaches.delete(scene);
  });

  waterlineCaches.set(scene, { material });
  return material;
}

export interface ShipWaterlineVisual {
  mesh: Mesh;
  sync(sceneX: number, sceneY: number, shipAngle: number, speedRatio: number, visible: boolean): void;
  dispose(): void;
}

/** 创建紧贴海面的船体水线泡沫与船首破浪网格 */
export function createShipWaterlineVisual(
  name: string,
  len: number,
  wid: number,
  scene: Scene,
  shipSize: number,
  renderingGroupId: number,
  phase: number,
): ShipWaterlineVisual {
  const planeLen = len * 1.6 * shipSize;
  const planeWid = wid * 3.0 * shipSize;
  // 局部 X 方向偏移使船体中心对齐到 u = 0.59375（向船尾延伸更多以容纳 V 字破浪）
  const localOffsetX = -0.15 * len * shipSize;

  const mesh = MeshBuilder.CreatePlane(`shipWaterline_${name}`, { width: planeLen, height: planeWid }, scene);
  mesh.material = getWaterlineMaterial(scene);
  mesh.renderingGroupId = renderingGroupId;
  mesh.alphaIndex = 0;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.metadata = { speed: 0, phase };

  let smoothedSpeed = 0;

  return {
    mesh,
    sync(sceneX: number, sceneY: number, shipAngle: number, speedRatio: number, visible: boolean) {
      mesh.setEnabled(visible);
      if (!visible) return;
      const clamped = Math.max(0, Math.min(1.25, speedRatio));
      smoothedSpeed += (clamped - smoothedSpeed) * 0.12;
      (mesh.metadata as { speed: number; phase: number }).speed = smoothedSpeed;

      const rotZ = -shipAngle;
      const cos = Math.cos(rotZ);
      const sin = Math.sin(rotZ);
      mesh.position.set(sceneX + localOffsetX * cos, sceneY + localOffsetX * sin, -0.03);
      mesh.rotation.z = rotZ;
    },
    dispose() {
      mesh.dispose();
    },
  };
}
