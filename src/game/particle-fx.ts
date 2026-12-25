// 粒子表现层：用一个 SolidParticleSystem 承载全部爆炸 / 烟雾 / 水花。
// 所有粒子共享一份材质和一个 Mesh，只更新顶点数据，不再给每个粒子建 Plane + Material。
import { Color4, MeshBuilder, ShaderMaterial, SolidParticleSystem, type Scene, type SolidParticle } from "@babylonjs/core";
import { drainFxEvents, type FxEvent } from "./fx";
import { activate, DRAG, ensureColor, TAU, updatePhysicsParticle, type FxParticleProps } from "./particle-fx-core";
import { createRippleFx, createSplashFx, createWakeFx } from "./particle-surface-fx";
import { H, W } from "./utils";

// 粒子池容量：混战时多船齐射/冒烟/落水并发，2048 可避免水花被挤掉
const CAPACITY = 2048;

// 烟雾颜色表：与旧版 createSmoke 保持一致
const SMOKE_COLORS = ["#475569", "#64748b", "#94a3b8"];
// 沉船浓黑烟颜色表：更深更暗的焦黑/深灰烟雾
const DARK_SMOKE_COLORS = ["#0f172a", "#1e293b", "#1f2937", "#334155"];
// 沉船前期的橙色火焰颜色表
const FLAME_COLORS = ["#ff6b00", "#ff8c42", "#fb923c", "#ffb703"];
// 炮口白烟与火光颜色表
const MUZZLE_SMOKE_COLORS = ["#f1f5f9", "#e2e8f0", "#cbd5e1"];
const MUZZLE_FLASH_COLORS = ["#fffbeb", "#fde68a", "#fb923c"];
// 分层爆炸颜色表：中心闪光 / 烈焰 / 火花 / 烟团
const EXPLOSION_CORE_COLORS = ["#fffdf0", "#fef08a"];
const EXPLOSION_FIRE_COLORS = ["#fb923c", "#f97316", "#ef4444"];
const EXPLOSION_SPARK_COLORS = ["#fef3c7", "#fbbf24"];
const EXPLOSION_SMOKE_COLORS = ["#475569", "#64748b", "#334155"];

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
    // 1) 中心白热闪光：瞬间高对比度爆点，避免被烟雾糊住
    for (let i = 0; i < 4; i++) {
      const particle = acquire();
      if (!particle) return;
      const angle = Math.random() * TAU;
      const speed = Math.random() * 24;
      const color = EXPLOSION_CORE_COLORS[Math.floor(Math.random() * EXPLOSION_CORE_COLORS.length)];
      activate(
        particle,
        event.x + (Math.random() - 0.5) * 4,
        event.y + (Math.random() - 0.5) * 4,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        0.13 + Math.random() * 0.09,
        (7.8 + Math.random() * 4.2) * scale,
        tintOf(color),
        { drag: 5.2, alpha: 1, halfW, halfH },
      );
    }

    // 2) 橙红烈焰火球
    for (let i = 0; i < 8; i++) {
      const particle = acquire();
      if (!particle) return;
      const angle = Math.random() * TAU;
      const speed = (38 + Math.random() * 82) * scale;
      const color = EXPLOSION_FIRE_COLORS[Math.floor(Math.random() * EXPLOSION_FIRE_COLORS.length)];
      activate(
        particle,
        event.x + (Math.random() - 0.5) * 8,
        event.y + (Math.random() - 0.5) * 8,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed - 12,
        0.26 + Math.random() * 0.18,
        (4.5 + Math.random() * 3.2) * scale,
        tintOf(color),
        { drag: 3.0, alpha: 0.95, halfW, halfH },
      );
    }

    // 3) 高速飞溅亮火星：拉开打击感与层次
    for (let i = 0; i < 11; i++) {
      const particle = acquire();
      if (!particle) return;
      const angle = Math.random() * TAU;
      const speed = (155 + Math.random() * 145) * scale;
      const color = EXPLOSION_SPARK_COLORS[Math.floor(Math.random() * EXPLOSION_SPARK_COLORS.length)];
      activate(
        particle,
        event.x,
        event.y,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed - 18,
        0.24 + Math.random() * 0.2,
        (1.8 + Math.random() * 1.5) * scale,
        tintOf(color),
        { gravity: 185, drag: 1.6, alpha: 1, halfW, halfH },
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

function createAirSpawners(acquire: () => SolidParticle | null, tintOf: (hex: string) => Color4, halfW: number, halfH: number) {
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

  return {
    spawnBurst,
    spawnSmoke,
    spawnDarkSmoke,
    spawnFlame,
    spawnMuzzle: createMuzzleSpawner(acquire, tintOf, halfW, halfH),
    spawnExplosion: createExplosionSpawner(acquire, tintOf, halfW, halfH),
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

  const { spawnBurst, spawnSmoke, spawnDarkSmoke, spawnFlame, spawnMuzzle, spawnExplosion } = createAirSpawners(acquire, tintOf, halfW, halfH);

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
