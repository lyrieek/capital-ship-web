// 粒子表现层：用一个 SolidParticleSystem 承载全部爆炸 / 烟雾 / 水花。
// 所有粒子共享一份材质和一个 Mesh，只更新顶点数据，不再给每个粒子建 Plane + Material。
import {
  Color3,
  Color4,
  DynamicTexture,
  Matrix,
  MeshBuilder,
  Quaternion,
  ShaderMaterial,
  SolidParticleSystem,
  StandardMaterial,
  Vector3,
  type Mesh,
  type Scene,
  type SolidParticle,
} from "@babylonjs/core";
import { drainFxEvents, type FxEvent } from "./fx";
import { H, W } from "./utils";

// 粒子池容量：混战时多船齐射/冒烟/落水并发，2048 可避免水花被挤掉
const CAPACITY = 2048;
// 与旧版手写粒子一致的阻尼系数
const DRAG = 2.5;
const TAU = Math.PI * 2;

// 烟雾颜色表：与旧版 createSmoke 保持一致
const SMOKE_COLORS = ["#475569", "#64748b", "#94a3b8"];
// 沉船浓黑烟颜色表：更深更暗的焦黑/深灰烟雾
const DARK_SMOKE_COLORS = ["#0f172a", "#1e293b", "#1f2937", "#334155"];
// 沉船前期的橙色火焰颜色表
const FLAME_COLORS = ["#ff6b00", "#ff8c42", "#fb923c", "#ffb703"];

// 水花颜色表：从白色到浅蓝，模拟浪花与飞沫
const SPLASH_COLORS = ["#ffffff", "#e6f8ff", "#bde9ff"];
// 炮口白烟与火光颜色表
const MUZZLE_SMOKE_COLORS = ["#f1f5f9", "#e2e8f0", "#cbd5e1"];
const MUZZLE_FLASH_COLORS = ["#fffbeb", "#fde68a", "#fb923c"];
// 分层爆炸颜色表：中心闪光 / 烈焰 / 火花 / 烟团
const EXPLOSION_CORE_COLORS = ["#fffdf0", "#fef08a"];
const EXPLOSION_FIRE_COLORS = ["#fb923c", "#f97316", "#ef4444"];
const EXPLOSION_SPARK_COLORS = ["#fef3c7", "#fbbf24"];
const EXPLOSION_SMOKE_COLORS = ["#475569", "#64748b", "#334155"];

// 逐粒子自定义状态：世界坐标、速度、生命。位置换算到场景坐标在 updateParticle 里做。
interface FxParticleProps {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  /** 重力加速度（世界像素/秒²，正值向下）；爆炸 / 烟雾为 0 */
  gravity: number;
  /** 阻尼系数（每秒）：水花用较小的阻尼，让飞沫能自然回落 */
  drag: number;
  /** 透明度倍率：水花外围的涟漪使用较低透明度 */
  alpha: number;
}

// 不受光照影响的自发光精灵：贴图负责形状，顶点色负责颜色和淡出。
// 用 ShaderMaterial 而不是 StandardMaterial，是因为 StandardMaterial 的 emissive 不乘顶点色，
// 逐粒子颜色会被吃掉；这里直接 tex.rgb * vColor.rgb。
const FX_VERTEX_SHADER = `
precision highp float;

attribute vec3 position;
attribute vec2 uv;
attribute vec4 color;

uniform mat4 worldViewProjection;

varying vec2 vUV;
varying vec4 vColor;

void main(void) {
  vUV = uv;
  vColor = color;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

const FX_FRAGMENT_SHADER = `
precision highp float;

varying vec2 vUV;
varying vec4 vColor;

void main(void) {
  float d = length(vUV - 0.5) * 2.0;
  float alpha = d <= 0.6 ? mix(1.0, 0.85, d / 0.6) : mix(0.85, 0.0, clamp((d - 0.6) / 0.4, 0.0, 1.0));
  gl_FragColor = vec4(vColor.rgb, alpha * vColor.a);
}
`;

export interface ParticleFxOptions {
  /** 自定义战场宽度（默认使用主游戏 W） */
  worldWidth?: number;
  /** 自定义战场高度（默认使用主游戏 H） */
  worldHeight?: number;
}

export interface ParticleFx {
  /** 推进一帧：先把本帧事件转成粒子，再让 SPS 更新几何 */
  sync(dt: number): void;
  /** 清空全部粒子（重开一局时用，行为对齐旧版 reset） */
  clear(): void;
  dispose(): void;
}

// SPS 的 particle.color 在初始化前为 null，这里统一兜底
function ensureColor(particle: SolidParticle): Color4 {
  if (!particle.color) particle.color = new Color4(1, 1, 1, 0);
  return particle.color;
}

// 可选运动参数：爆炸 / 烟雾保持旧默认值，水花按需覆盖
interface ParticleMotion {
  gravity?: number;
  drag?: number;
  alpha?: number;
  halfW?: number;
  halfH?: number;
}

// 激活一个池内粒子：写入世界坐标状态，并换算到场景坐标
function activate(
  particle: SolidParticle,
  x: number,
  y: number,
  vx: number,
  vy: number,
  life: number,
  size: number,
  tint: Color4,
  motion: ParticleMotion = {},
): void {
  const { gravity = 0, drag = DRAG, alpha = 1, halfW = W / 2, halfH = H / 2 } = motion;
  particle.props = { x, y, vx, vy, life, maxLife: life, size, gravity, drag, alpha } satisfies FxParticleProps;
  const color = ensureColor(particle);
  color.r = tint.r;
  color.g = tint.g;
  color.b = tint.b;
  color.a = alpha;
  particle.position.x = x - halfW;
  particle.position.y = halfH - y;
  particle.position.z = 0;
  particle.scaling.setAll(size * 2);
  particle.isVisible = true;
}

function updatePhysicsParticle(particle: SolidParticle, dt: number, halfW: number, halfH: number): SolidParticle {
  if (!particle.isVisible) return particle;

  const props = particle.props as FxParticleProps | null;
  if (!props) return particle;
  // 先施加重力，再按各自阻尼衰减；爆炸 / 烟雾的 gravity 为 0，行为与旧版一致
  props.vy += props.gravity * dt;
  props.x += props.vx * dt;
  props.y += props.vy * dt;
  const damping = Math.max(0, 1 - props.drag * dt);
  props.vx *= damping;
  props.vy *= damping;
  props.life -= dt;

  if (props.life <= 0) {
    particle.isVisible = false;
    ensureColor(particle).a = 0;
    particle.scaling.setAll(0);
    return particle;
  }

  const ratio = Math.max(0, props.life / props.maxLife);
  particle.position.x = props.x - halfW;
  particle.position.y = halfH - props.y;
  particle.position.z = 0;
  particle.scaling.setAll(props.size * 2 * ratio);
  ensureColor(particle).a = props.alpha * ratio;
  return particle;
}

function createFxMaterial(scene: Scene): ShaderMaterial {
  const material = new ShaderMaterial(
    "particleFxMaterial",
    scene,
    { vertexSource: FX_VERTEX_SHADER, fragmentSource: FX_FRAGMENT_SHADER },
    {
      attributes: ["position", "uv", "color"],
      uniforms: ["worldViewProjection"],
      needAlphaBlending: true,
    },
  );
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  return material;
}

// 炮口开火：沿炮口方向喷出轻微火焰闪光与淡白硝烟
function createMuzzleSpawner(
  acquire: () => SolidParticle | null,
  tintOf: (hex: string) => Color4,
  halfW: number,
  halfH: number,
): (event: FxEvent) => void {
  return (event: FxEvent): void => {
    const baseAngle = event.angle ?? 0;
    // 1) 轻微火焰闪光：沿炮口方向短促喷射
    for (let i = 0; i < 4; i++) {
      const particle = acquire();
      if (!particle) return;
      const spread = baseAngle + (Math.random() - 0.5) * 0.7;
      const speed = 70 + Math.random() * 80;
      const color = MUZZLE_FLASH_COLORS[Math.floor(Math.random() * MUZZLE_FLASH_COLORS.length)];
      activate(
        particle,
        event.x + Math.cos(baseAngle) * 2,
        event.y + Math.sin(baseAngle) * 2,
        Math.cos(spread) * speed,
        Math.sin(spread) * speed,
        0.11 + Math.random() * 0.08,
        2.5 + Math.random() * 2.2,
        tintOf(color),
        { drag: 6.5, alpha: 0.92, halfW, halfH },
      );
    }

    // 2) 轻微白烟：低速向炮口前方与上方飘散
    for (let i = 0; i < 5; i++) {
      const particle = acquire();
      if (!particle) return;
      const spread = baseAngle + (Math.random() - 0.5) * 1.1;
      const speed = 18 + Math.random() * 32;
      const color = MUZZLE_SMOKE_COLORS[Math.floor(Math.random() * MUZZLE_SMOKE_COLORS.length)];
      activate(
        particle,
        event.x + (Math.random() - 0.5) * 6,
        event.y + (Math.random() - 0.5) * 6,
        Math.cos(spread) * speed,
        Math.sin(spread) * speed - 8,
        0.42 + Math.random() * 0.3,
        4.5 + Math.random() * 3.5,
        tintOf(color),
        { drag: 2.2, alpha: 0.45, halfW, halfH },
      );
    }
  };
}

// 分层爆炸：中心闪光 + 烈焰火球 + 飞溅火花 + 淡出烟团
function createExplosionSpawner(
  acquire: () => SolidParticle | null,
  tintOf: (hex: string) => Color4,
  halfW: number,
  halfH: number,
): (event: FxEvent) => void {
  return (event: FxEvent): void => {
    const scale = Math.max(0.6, Math.min(2, event.count));
    // 1) 中心闪光
    for (let i = 0; i < 3; i++) {
      const particle = acquire();
      if (!particle) return;
      const angle = Math.random() * TAU;
      const speed = Math.random() * 26;
      const color = EXPLOSION_CORE_COLORS[Math.floor(Math.random() * EXPLOSION_CORE_COLORS.length)];
      activate(
        particle,
        event.x + (Math.random() - 0.5) * 5,
        event.y + (Math.random() - 0.5) * 5,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        0.12 + Math.random() * 0.08,
        (6.5 + Math.random() * 3.5) * scale,
        tintOf(color),
        { drag: 5.0, alpha: 0.98, halfW, halfH },
      );
    }

    // 2) 橙红烈焰火球
    for (let i = 0; i < 7; i++) {
      const particle = acquire();
      if (!particle) return;
      const angle = Math.random() * TAU;
      const speed = (35 + Math.random() * 75) * scale;
      const color = EXPLOSION_FIRE_COLORS[Math.floor(Math.random() * EXPLOSION_FIRE_COLORS.length)];
      activate(
        particle,
        event.x + (Math.random() - 0.5) * 8,
        event.y + (Math.random() - 0.5) * 8,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed - 10,
        0.24 + Math.random() * 0.18,
        (4.0 + Math.random() * 3.0) * scale,
        tintOf(color),
        { drag: 3.2, alpha: 0.92, halfW, halfH },
      );
    }

    // 3) 飞溅火花
    for (let i = 0; i < 7; i++) {
      const particle = acquire();
      if (!particle) return;
      const angle = Math.random() * TAU;
      const speed = (130 + Math.random() * 115) * scale;
      const color = EXPLOSION_SPARK_COLORS[Math.floor(Math.random() * EXPLOSION_SPARK_COLORS.length)];
      activate(
        particle,
        event.x,
        event.y,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        0.22 + Math.random() * 0.18,
        (1.6 + Math.random() * 1.4) * scale,
        tintOf(color),
        { gravity: 160, drag: 1.8, alpha: 0.95, halfW, halfH },
      );
    }

    // 4) 爆炸烟团
    for (let i = 0; i < 5; i++) {
      const particle = acquire();
      if (!particle) return;
      const angle = Math.random() * TAU;
      const speed = (14 + Math.random() * 34) * scale;
      const color = EXPLOSION_SMOKE_COLORS[Math.floor(Math.random() * EXPLOSION_SMOKE_COLORS.length)];
      activate(
        particle,
        event.x + (Math.random() - 0.5) * 10,
        event.y + (Math.random() - 0.5) * 10,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed - 18,
        0.55 + Math.random() * 0.35,
        (6.0 + Math.random() * 4.5) * scale,
        tintOf(color),
        { drag: 1.8, alpha: 0.65, halfW, halfH },
      );
    }
  };
}

// 落海水花：中间一束水柱 + 外围飞沫 + 贴水面的扩散涟漪，
// 与陆地爆炸的径向迸发区分开。
function createSplashSpawner(
  acquire: () => SolidParticle | null,
  tintOf: (hex: string) => Color4,
  halfW: number,
  halfH: number,
): (event: FxEvent) => void {
  return (event: FxEvent): void => {
    // 1) 中央水柱：少量较大的水团垂直向上喷起，再由重力拉回
    for (let i = 0; i < 4; i++) {
      const particle = acquire();
      if (!particle) return;
      activate(
        particle,
        event.x + Math.random() * 6 - 3,
        event.y + Math.random() * 3 - 1.5,
        Math.random() * 24 - 12,
        -(240 + Math.random() * 160),
        Math.random() * 0.4 + 0.6,
        Math.random() * 2.5 + 4.0,
        tintOf(event.color),
        { gravity: 520, drag: 0.6, halfW, halfH },
      );
    }

    // 2) 外围飞沫：向斜上方散开，颜色在白色和浅蓝之间随机
    for (let i = 0; i < event.count; i++) {
      const particle = acquire();
      if (!particle) return;
      const angle = Math.random() * TAU;
      const outward = 42 + Math.random() * 105;
      const color = SPLASH_COLORS[Math.floor(Math.random() * SPLASH_COLORS.length)];
      activate(
        particle,
        event.x + Math.cos(angle) * 3,
        event.y + Math.sin(angle) * 2,
        Math.cos(angle) * outward,
        -(70 + Math.random() * 150),
        Math.random() * 0.48 + 0.45,
        Math.random() * 2.2 + 1.8,
        tintOf(color),
        { gravity: 480, drag: 0.9, halfW, halfH },
      );
    }

    // 3) 水面涟漪：沿水面快速向外扩散、低透明度淡出
    const ripples = 10;
    for (let i = 0; i < ripples; i++) {
      const particle = acquire();
      if (!particle) return;
      const angle = (i / ripples) * TAU + Math.random() * 0.2;
      const speed = 55 + Math.random() * 35;
      activate(
        particle,
        event.x + Math.cos(angle) * 6,
        event.y + Math.sin(angle) * 4,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed * 0.55,
        Math.random() * 0.2 + 0.45,
        2.4,
        tintOf("#9fdcff"),
        { drag: 3.2, alpha: 0.45, halfW, halfH },
      );
    }
  };
}

interface SplashFx {
  spawn(event: FxEvent): void;
  setParticles(): void;
  clear(): void;
  dispose(): void;
}

// 落海水花独立粒子池：与舰船同渲染分组（RG_SHIP=1）、z=0、alphaIndex=0，
// 压在海面之上但接受舰船与岛屿的深度遮挡，避免水花浮在舰船甲板之上。
function createSplashFx(
  scene: Scene,
  material: ShaderMaterial,
  surfaceRenderingGroupId: number,
  getDt: () => number,
  halfW: number,
  halfH: number,
  tintOf: (hex: string) => Color4,
): SplashFx {
  const SPLASH_CAPACITY = 1024;

  const splashModel = MeshBuilder.CreatePlane("splashModel", { size: 1 }, scene);
  const splashSps = new SolidParticleSystem("splashFx", scene, { updatable: true });
  splashSps.addShape(splashModel, SPLASH_CAPACITY);
  splashModel.dispose();

  let splashCursor = 0;
  const acquire = (): SolidParticle | null => {
    const particles = splashSps.particles;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[(splashCursor + i) % particles.length];
      if (!p.isVisible) {
        splashCursor = (splashCursor + i + 1) % particles.length;
        return p;
      }
    }
    return null;
  };

  const spawn = createSplashSpawner(acquire, tintOf, halfW, halfH);

  splashSps.initParticles = () => {
    for (const particle of splashSps.particles) {
      particle.props = { x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1, size: 1, gravity: 0, drag: DRAG, alpha: 1 } satisfies FxParticleProps;
      particle.color = new Color4(0, 0, 0, 0);
      particle.scaling.setAll(0);
      particle.isVisible = false;
    }
  };

  splashSps.updateParticle = (particle) => updatePhysicsParticle(particle, getDt(), halfW, halfH);

  const splashMesh = splashSps.buildMesh();
  splashMesh.material = material;
  splashMesh.renderingGroupId = surfaceRenderingGroupId;
  splashMesh.isPickable = false;
  splashMesh.alphaIndex = 0;
  splashMesh.hasVertexAlpha = true;
  splashMesh.alwaysSelectAsActiveMesh = true;

  splashSps.initParticles();
  splashSps.setParticles();

  return {
    spawn,
    setParticles: () => splashSps.setParticles(),
    clear() {
      for (const particle of splashSps.particles) {
        particle.isVisible = false;
        ensureColor(particle).a = 0;
        particle.scaling.setAll(0);
      }
      splashSps.setParticles();
    },
    dispose() {
      splashMesh.dispose();
    },
  };
}

// 船尾迹独立粒子池：不挤爆炸 / 水花粒子，共用主粒子材质与纹理。
// 每个 wake 粒子自带生命，每帧按 life/maxLife 线性衰减 alpha 与 scale，
// life <= 0 时置不可见并归零 alpha/scale，稳定消失、无闪断、无残留。
interface WakeFx {
  mesh: Mesh;
  sps: SolidParticleSystem;
  initParticles(): void;
  setParticles(): void;
  spawnWake(event: FxEvent): void;
  clear(): void;
  dispose(): void;
}

// 渲染分组与舰船同组（RG_SHIP=1）、alphaIndex=0：
// 压在海面之上、排在舰体之前，船不被尾流遮挡；共用主粒子 ShaderMaterial，
// needAlphaBlending=true、disableDepthWrite=true、backFaceCulling=false，
// 与海面融合、不写深度、不遮挡其他物体。
function createWakeFx(
  scene: Scene,
  material: ShaderMaterial,
  surfaceRenderingGroupId: number,
  getDt: () => number,
  halfW: number,
  halfH: number,
): WakeFx {
  // 粒子池容量：独立于爆炸/水花。提高到 768 避免多船混战时新发射的船尾粒子被挤掉
  const WAKE_CAPACITY = 768;
  // 单粒子生命范围（秒）：收窄随机区间，保证更早发射的尾端粒子先消失、晚发射的船尾粒子后消失，
  // 停船或沉船时整条尾迹会从后往前逐步缩短直至消失，而不是整条同时淡没
  const WAKE_LIFE_MIN = 1.7;
  const WAKE_LIFE_MAX = 1.9;
  // 单粒子基础透明度范围：越低越透明，与海面融合；整体偏淡，末尾随 life 归零更淡
  const WAKE_ALPHA_MIN = 0.12;
  const WAKE_ALPHA_MAX = 0.22;
  // 单粒子尺寸范围（世界单位）：随 life 线性缩小至 0，尾巴末端更细更淡
  const WAKE_SIZE_MIN = 12;
  const WAKE_SIZE_MAX = 22;
  // 阻尼系数：让尾迹粒子很快稳定在经过的水面上，停船时不会整段继续往后飘散
  const WAKE_DRAG = 0.9;
  // 船尾反方向两侧的微分散角度：避免死板直线，呈抽象淡带
  const WAKE_SPREAD = (22 * Math.PI) / 180;
  // 尾迹相对船的向后初速比例：轻微向后推开即可，主要由船体航迹自然拉出长度
  const WAKE_BACK_RATIO = 0.14;
  // 发射点沿船宽方向的随机偏移（世界单位）：让尾迹呈一条有宽度的泡沫带
  const WAKE_SIDE_SPREAD = 6;

  const wakeModel = MeshBuilder.CreatePlane("wakeModel", { size: 1 }, scene);
  const wakeSps = new SolidParticleSystem("wakeFx", scene, { updatable: true });
  wakeSps.addShape(wakeModel, WAKE_CAPACITY);
  wakeModel.dispose();

  const wakeMesh = wakeSps.buildMesh();
  wakeMesh.material = material;
  wakeMesh.renderingGroupId = surfaceRenderingGroupId;
  wakeMesh.isPickable = false;
  wakeMesh.alphaIndex = 0;
  wakeMesh.hasVertexAlpha = true;
  wakeMesh.alwaysSelectAsActiveMesh = true;

  let wakeCursor = 0;
  // 循环复用池内不可见粒子，全部可见时返回 null（丢弃新粒子，不影响已淡出粒子）
  const wakeAcquire = (): SolidParticle | null => {
    const particles = wakeSps.particles;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[(wakeCursor + i) % particles.length];
      if (!p.isVisible) {
        wakeCursor = (wakeCursor + i + 1) % particles.length;
        return p;
      }
    }
    return null;
  };

  // 激活一个 wake 粒子：写入世界坐标状态、换算到场景坐标，设置颜色/缩放/可见
  const activateWake = (p: SolidParticle, x: number, y: number, vx: number, vy: number, life: number, size: number, alpha: number): void => {
    p.props = { x, y, vx, vy, life, maxLife: life, size, gravity: 0, drag: WAKE_DRAG, alpha } satisfies FxParticleProps;
    const color = ensureColor(p);
    color.r = 1;
    color.g = 1;
    color.b = 1;
    color.a = alpha;
    p.position.x = x - halfW;
    p.position.y = halfH - y;
    p.position.z = 0;
    p.scaling.setAll(size * 2);
    p.isVisible = true;
  };

  // 按事件生成 wake 粒子：沿船尾反方向 + 微分散发射，漂移距离与航速成正比
  const spawnWake = (event: FxEvent): void => {
    const angle = event.angle ?? 0;
    const speed = event.speed ?? 0;
    const baseBack = speed * WAKE_BACK_RATIO;
    // 船宽方向的单位向量（垂直于航向）
    const sideX = Math.cos(angle + Math.PI / 2);
    const sideY = Math.sin(angle + Math.PI / 2);
    for (let i = 0; i < event.count; i++) {
      const p = wakeAcquire();
      if (!p) return;
      const spread = (Math.random() - 0.5) * 2 * WAKE_SPREAD;
      const dir = angle + Math.PI + spread;
      const back = baseBack * (0.7 + Math.random() * 0.6);
      const side = (Math.random() - 0.5) * 2 * WAKE_SIDE_SPREAD;
      const life = Math.random() * (WAKE_LIFE_MAX - WAKE_LIFE_MIN) + WAKE_LIFE_MIN;
      const size = Math.random() * (WAKE_SIZE_MAX - WAKE_SIZE_MIN) + WAKE_SIZE_MIN;
      const alpha = Math.random() * (WAKE_ALPHA_MAX - WAKE_ALPHA_MIN) + WAKE_ALPHA_MIN;
      activateWake(p, event.x + sideX * side, event.y + sideY * side, Math.cos(dir) * back, Math.sin(dir) * back, life, size, alpha);
    }
  };

  // 初始化全部 wake 粒子为不可见、alpha=0、scale=0
  wakeSps.initParticles = () => {
    for (const particle of wakeSps.particles) {
      particle.props = { x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1, size: 1, gravity: 0, drag: WAKE_DRAG, alpha: 1 } satisfies FxParticleProps;
      particle.color = new Color4(0, 0, 0, 0);
      particle.scaling.setAll(0);
      particle.isVisible = false;
    }
  };

  // 逐帧更新 wake 粒子：无重力、轻阻尼、随 life 线性衰减 alpha 与 scale，归零后隐藏
  wakeSps.updateParticle = (particle) => {
    if (!particle.isVisible) return particle;
    const props = particle.props as FxParticleProps | null;
    if (!props) return particle;
    const dt = getDt();
    const damping = Math.max(0, 1 - props.drag * dt);
    props.vx *= damping;
    props.vy *= damping;
    props.x += props.vx * dt;
    props.y += props.vy * dt;
    props.life -= dt;
    if (props.life <= 0) {
      particle.isVisible = false;
      ensureColor(particle).a = 0;
      particle.scaling.setAll(0);
      return particle;
    }
    const ratio = Math.max(0, props.life / props.maxLife);
    particle.position.x = props.x - halfW;
    particle.position.y = halfH - props.y;
    particle.position.z = 0;
    particle.scaling.setAll(props.size * 2 * ratio);
    ensureColor(particle).a = props.alpha * ratio;
    return particle;
  };

  wakeSps.initParticles();
  wakeSps.setParticles();

  return {
    mesh: wakeMesh,
    sps: wakeSps,
    // 注意：必须用闭包包住，直接传 wakeSps.setParticles 会丢失 this，
    // 方法内部 this._updatable 为 undefined 会直接 no-op，尾迹永远不会被写进顶点。
    initParticles: () => wakeSps.initParticles(),
    setParticles: () => wakeSps.setParticles(),
    spawnWake,
    clear() {
      for (const particle of wakeSps.particles) {
        particle.isVisible = false;
        ensureColor(particle).a = 0;
        particle.scaling.setAll(0);
      }
      wakeSps.setParticles();
    },
    dispose() {
      wakeMesh.dispose();
    },
  };
}

interface RippleItem {
  x: number;
  y: number;
  life: number;
}

interface RippleFx {
  spawn(x: number, y: number): void;
  sync(dt: number): void;
  clear(): void;
  dispose(): void;
}

/** 落水同心扩散波纹（thin instances 合批，与舰船同组，位于水面不被船遮挡误盖） */
function createRippleFx(scene: Scene, surfaceRenderingGroupId: number, halfW: number, halfH: number): RippleFx {
  const RIPPLE_CAPACITY = 96;
  const RIPPLE_LIFE = 1.4;
  const RIPPLE_BASE_SIZE = 28;

  const texture = new DynamicTexture("splashRippleTex", { width: 64, height: 64 }, scene, true);
  const ctx = texture.getContext();
  ctx.clearRect(0, 0, 64, 64);
  ctx.save();
  ctx.translate(32, 32);
  ctx.scale(1, 0.62);
  for (const [radius, alpha, lineWidth] of [
    [0.16, 0.95, 3],
    [0.3, 0.6, 2],
    [0.42, 0.3, 1.4],
  ] as const) {
    ctx.globalAlpha = alpha;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    ctx.arc(0, 0, 64 * radius, 0, TAU);
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
  texture.hasAlpha = true;
  texture.update();

  const material = new StandardMaterial("splashRippleMat", scene);
  material.diffuseTexture = texture;
  material.emissiveTexture = texture;
  material.diffuseColor = Color3.Black();
  material.emissiveColor = Color3.White();
  material.specularColor = Color3.Black();
  material.useAlphaFromDiffuseTexture = true;
  material.disableDepthWrite = true;
  material.backFaceCulling = false;

  const mesh = MeshBuilder.CreatePlane("splashRippleMesh", { size: 1 }, scene);
  mesh.material = material;
  mesh.renderingGroupId = surfaceRenderingGroupId;
  mesh.alphaIndex = 0;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;

  const matrixBuf = new Float32Array(RIPPLE_CAPACITY * 16);
  const colorBuf = new Float32Array(RIPPLE_CAPACITY * 4);
  mesh.thinInstanceSetBuffer("matrix", matrixBuf, 16, false);
  mesh.thinInstanceSetBuffer("color", colorBuf, 4, false);
  mesh.thinInstanceCount = 0;

  const items: RippleItem[] = [];
  const tmpPos = new Vector3();
  const tmpScale = new Vector3();
  const tmpRot = Quaternion.Identity();
  const tmpMat = new Matrix();

  return {
    spawn(x: number, y: number) {
      if (items.length >= RIPPLE_CAPACITY) items.shift();
      items.push({ x, y, life: RIPPLE_LIFE });
    },
    sync(dt: number) {
      let writeIdx = 0;
      for (const item of items) {
        item.life -= dt;
        if (item.life <= 0) continue;
        items[writeIdx] = item;

        const ageRatio = 1 - item.life / RIPPLE_LIFE;
        const size = RIPPLE_BASE_SIZE * (0.6 + ageRatio * 1.8);
        const alpha = 0.78 * (item.life / RIPPLE_LIFE);

        tmpPos.set(item.x - halfW, halfH - item.y, 0);
        tmpScale.set(size, size, 1);
        Matrix.ComposeToRef(tmpScale, tmpRot, tmpPos, tmpMat);
        tmpMat.copyToArray(matrixBuf, writeIdx * 16);

        const cOff = writeIdx * 4;
        colorBuf[cOff] = 1;
        colorBuf[cOff + 1] = 1;
        colorBuf[cOff + 2] = 1;
        colorBuf[cOff + 3] = alpha;
        writeIdx += 1;
      }
      items.length = writeIdx;
      mesh.thinInstanceCount = writeIdx;
      if (writeIdx > 0) {
        mesh.thinInstanceBufferUpdated("matrix");
        mesh.thinInstanceBufferUpdated("color");
      }
    },
    clear() {
      items.length = 0;
      mesh.thinInstanceCount = 0;
    },
    dispose() {
      mesh.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}

/**
 * 创建粒子系统
 * @param scene Babylon 场景
 * @param renderingGroupId 渲染分组（与弹药同组，压在海面和舰船之上）
 */
export function createParticleFx(scene: Scene, renderingGroupId: number, options?: ParticleFxOptions): ParticleFx {
  const halfW = (options?.worldWidth ?? W) / 2;
  const halfH = (options?.worldHeight ?? H) / 2;
  const material = createFxMaterial(scene);

  const model = MeshBuilder.CreatePlane("particleModel", { size: 1 }, scene);
  model.material = material;
  model.isPickable = false;

  // updatable 必须为 true：setParticles() 每帧要直接更新顶点缓冲
  const sps = new SolidParticleSystem("particleFx", scene, { updatable: true });
  sps.addShape(model, CAPACITY);
  model.dispose();

  // updateParticle 只收 particle，dt 通过闭包由 sync() 写入（与 gameSpeed 同一份时间）
  let dt = 0;
  // 水面特效（尾流 / 落海水花 / 落水波纹）与舰船同组，压在海面之上并受舰船与岛屿深度遮挡
  const surfaceRenderingGroupId = Math.max(0, renderingGroupId - 1);
  let cursor = 0;
  const colorCache = new Map<string, Color4>();

  const tintOf = (hex: string): Color4 => {
    const cached = colorCache.get(hex);
    if (cached) return cached;
    const tint = Color4.FromHexString(hex);
    colorCache.set(hex, tint);
    return tint;
  };

  const wake = createWakeFx(scene, material, surfaceRenderingGroupId, () => dt, halfW, halfH);
  const splash = createSplashFx(scene, material, surfaceRenderingGroupId, () => dt, halfW, halfH, tintOf);
  const ripples = createRippleFx(scene, surfaceRenderingGroupId, halfW, halfH);

  const acquire = (): SolidParticle | null => {
    const particles = sps.particles;
    for (let i = 0; i < particles.length; i++) {
      const particle = particles[(cursor + i) % particles.length];
      if (!particle.isVisible) {
        cursor = (cursor + i + 1) % particles.length;
        return particle;
      }
    }
    return null;
  };

  const spawnBurst = (event: FxEvent): void => {
    const tint = tintOf(event.color);
    for (let i = 0; i < event.count; i++) {
      const particle = acquire();
      if (!particle) return;
      const angle = Math.random() * TAU;
      const speed = Math.random() * 190 + 30;
      const life = Math.random() * 0.55 + 0.25;
      activate(particle, event.x, event.y, Math.cos(angle) * speed, Math.sin(angle) * speed, life, Math.random() * 3 + 1.5, tint, {
        halfW,
        halfH,
      });
    }
  };

  const spawnSmoke = (event: FxEvent): void => {
    for (let i = 0; i < event.count; i++) {
      const particle = acquire();
      if (!particle) return;
      const life = Math.random() * 0.6 + 1;
      const color = SMOKE_COLORS[Math.floor(Math.random() * SMOKE_COLORS.length)];
      activate(
        particle,
        event.x + Math.random() * 18 - 9,
        event.y + Math.random() * 12 - 6,
        Math.random() * 20 - 10,
        -(Math.random() * 22 + 12),
        life,
        Math.random() * 5 + 7,
        tintOf(color),
        { halfW, halfH },
      );
    }
  };

  const spawnDarkSmoke = (event: FxEvent): void => {
    for (let i = 0; i < event.count; i++) {
      const particle = acquire();
      if (!particle) return;
      const life = Math.random() * 0.9 + 1.4;
      const color = DARK_SMOKE_COLORS[Math.floor(Math.random() * DARK_SMOKE_COLORS.length)];
      activate(
        particle,
        event.x + Math.random() * 22 - 11,
        event.y + Math.random() * 16 - 8,
        Math.random() * 26 - 13,
        -(Math.random() * 28 + 16),
        life,
        Math.random() * 6 + 9,
        tintOf(color),
        { drag: 1.8, alpha: 0.92, halfW, halfH },
      );
    }
  };

  const spawnFlame = (event: FxEvent): void => {
    for (let i = 0; i < event.count; i++) {
      const particle = acquire();
      if (!particle) return;
      const life = Math.random() * 0.25 + 0.3;
      const color = FLAME_COLORS[Math.floor(Math.random() * FLAME_COLORS.length)];
      activate(
        particle,
        event.x + Math.random() * 14 - 7,
        event.y + Math.random() * 10 - 5,
        Math.random() * 22 - 11,
        -(Math.random() * 34 + 18),
        life,
        Math.random() * 3.5 + 3.5,
        tintOf(color),
        { drag: 2.0, alpha: 0.95, halfW, halfH },
      );
    }
  };

  const spawnMuzzle = createMuzzleSpawner(acquire, tintOf, halfW, halfH);
  const spawnExplosion = createExplosionSpawner(acquire, tintOf, halfW, halfH);

  sps.initParticles = () => {
    for (const particle of sps.particles) {
      particle.props = { x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1, size: 1, gravity: 0, drag: DRAG, alpha: 1 } satisfies FxParticleProps;
      particle.color = new Color4(0, 0, 0, 0);
      particle.scaling.setAll(0);
      particle.isVisible = false;
    }
  };

  sps.updateParticle = (particle) => updatePhysicsParticle(particle, dt, halfW, halfH);

  const mesh = sps.buildMesh();
  mesh.material = material;
  mesh.renderingGroupId = renderingGroupId;
  mesh.isPickable = false;
  // 同组内排在弹药下面（弹药 alphaIndex = 1）
  mesh.alphaIndex = 0;
  mesh.hasVertexAlpha = true;
  // 粒子位置每帧变化，关闭视锥裁剪，避免包围盒判断把整批粒子剔掉
  mesh.alwaysSelectAsActiveMesh = true;
  // 注意：SPS 的 buildMesh() 不会调用 initParticles()（只有 start() 会），这里必须手动调一次，
  // 否则 particle.props 还是 null，setParticles() 里的 updateParticle 会直接空指针。
  sps.initParticles();
  sps.setParticles();
  wake.initParticles();
  wake.setParticles();

  return {
    sync(frameDt: number) {
      dt = frameDt;
      for (const event of drainFxEvents()) {
        if (event.kind === "burst") spawnBurst(event);
        else if (event.kind === "explosion") spawnExplosion(event);
        else if (event.kind === "muzzle") spawnMuzzle(event);
        else if (event.kind === "splash") {
          splash.spawn(event);
          ripples.spawn(event.x, event.y);
        } else if (event.kind === "wake") wake.spawnWake(event);
        else if (event.kind === "darkSmoke") spawnDarkSmoke(event);
        else if (event.kind === "flame") spawnFlame(event);
        else spawnSmoke(event);
      }
      sps.setParticles();
      wake.setParticles();
      splash.setParticles();
      ripples.sync(frameDt);
    },
    clear() {
      drainFxEvents();
      for (const particle of sps.particles) {
        particle.isVisible = false;
        ensureColor(particle).a = 0;
        particle.scaling.setAll(0);
      }
      wake.clear();
      splash.clear();
      ripples.clear();
      sps.setParticles();
    },
    dispose() {
      mesh.dispose();
      wake.dispose();
      splash.dispose();
      ripples.dispose();
      material.dispose();
      colorCache.clear();
    },
  };
}
