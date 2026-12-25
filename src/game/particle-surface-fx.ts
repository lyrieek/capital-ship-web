import {
  Color3,
  Color4,
  DynamicTexture,
  Matrix,
  MeshBuilder,
  Quaternion,
  StandardMaterial,
  SolidParticleSystem,
  Vector3,
  type Mesh,
  type Scene,
  type ShaderMaterial,
  type SolidParticle,
} from "@babylonjs/core";
import type { FxEvent } from "./fx";
import { activate, DRAG, ensureColor, TAU, updatePhysicsParticle, type FxParticleProps } from "./particle-fx-core";

// 水花颜色表：从白色到浅蓝，模拟浪花与飞沫
const SPLASH_COLORS = ["#ffffff", "#e6f8ff", "#bde9ff"];

// 落海水花：中间一束水柱 + 外围飞沫 + 贴水面的扩散涟漪，
// 与陆地爆炸的径向迸发区分开。
function createSplashSpawner(
  acquire: () => SolidParticle | null,
  tintOf: (hex: string) => Color4,
  halfW: number,
  halfH: number,
): (event: FxEvent) => void {
  return (event: FxEvent): void => {
    // 1) 中央高耸水柱：集中洁白水团垂直喷起，拉开俯视角下的水柱高度立体感
    for (let i = 0; i < 7; i++) {
      const particle = acquire();
      if (!particle) return;
      const tier = i / 6;
      activate(
        particle,
        event.x + (Math.random() - 0.5) * 5,
        event.y + (Math.random() - 0.5) * 3,
        (Math.random() - 0.5) * 18,
        -(220 + tier * 240 + Math.random() * 90),
        0.48 + tier * 0.32 + Math.random() * 0.14,
        5.4 - tier * 1.6 + Math.random() * 1.6,
        tintOf(i < 4 ? "#ffffff" : event.color),
        { gravity: 560, drag: 0.55, alpha: 0.94, halfW, halfH },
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

export interface SplashFx {
  spawn(event: FxEvent): void;
  setParticles(): void;
  clear(): void;
  dispose(): void;
}

// 落海水花独立粒子池：与舰船同渲染分组（RG_SHIP=1）、z=0、alphaIndex=0，
// 压在海面之上但接受舰船与岛屿的深度遮挡，避免水花浮在舰船甲板之上。
export function createSplashFx(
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
export interface WakeFx {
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
export function createWakeFx(
  scene: Scene,
  material: ShaderMaterial,
  surfaceRenderingGroupId: number,
  getDt: () => number,
  halfW: number,
  halfH: number,
): WakeFx {
  // 粒子池容量：独立于爆炸/水花。提高到 1024 以容纳更密的连续船尾泡沫带
  const WAKE_CAPACITY = 1024;
  // 单粒子生命范围（秒）：收窄随机区间，保证更早发射的尾端粒子先消失、晚发射的船尾粒子后消失，
  // 停船或沉船时整条尾迹会从后往前逐步缩短直至消失，而不是整条同时淡没
  const WAKE_LIFE_MIN = 2.0;
  const WAKE_LIFE_MAX = 2.25;
  // 单粒子基础透明度范围：柔和冷白泡沫，避免成团发死白
  const WAKE_ALPHA_MIN = 0.09;
  const WAKE_ALPHA_MAX = 0.16;
  // 单粒子尺寸范围（世界单位）：随 life 平滑收细，连成流畅渐变尾流带
  const WAKE_SIZE_MIN = 9;
  const WAKE_SIZE_MAX = 15;
  // 阻尼系数：让尾迹粒子很快稳定在经过的水面上，停船时不会整段继续往后飘散
  const WAKE_DRAG = 1.1;
  // 船尾反方向两侧的微分散角度：收窄发散角让尾流保持连续带状
  const WAKE_SPREAD = (11 * Math.PI) / 180;
  // 尾迹相对船的向后初速比例：轻微向后推开即可，主要由船体航迹自然拉出长度
  const WAKE_BACK_RATIO = 0.1;
  // 发射点沿船宽方向的随机偏移（世界单位）：窄幅叠合形成连续螺旋桨白沫带
  const WAKE_SIDE_SPREAD = 3.2;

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
    color.r = 0.86;
    color.g = 0.96;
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
    // 随寿命温和扩张后柔和消散，避免尾端变成尖细串珠
    const sizeCurve = 0.55 + 0.65 * Math.sin(ratio * Math.PI * 0.5);
    particle.scaling.setAll(props.size * 2 * sizeCurve);
    ensureColor(particle).a = props.alpha * ratio * ratio;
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

export interface RippleFx {
  spawn(x: number, y: number): void;
  sync(dt: number): void;
  clear(): void;
  dispose(): void;
}

/** 落水同心扩散波纹（thin instances 合批，与舰船同组，位于水面不被船遮挡误盖） */
export function createRippleFx(scene: Scene, surfaceRenderingGroupId: number, halfW: number, halfH: number): RippleFx {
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
