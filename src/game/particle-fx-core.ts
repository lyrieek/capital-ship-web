import { Color4, type SolidParticle } from "@babylonjs/core";
import { H, W } from "./utils";

// 与旧版手写粒子一致的阻尼系数
export const DRAG = 2.5;
export const TAU = Math.PI * 2;

// 逐粒子自定义状态：世界坐标、速度、生命。位置换算到场景坐标在 updateParticle 里做。
export interface FxParticleProps {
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

// 可选运动参数：爆炸 / 烟雾保持旧默认值，水花按需覆盖
export interface ParticleMotion {
  gravity?: number;
  drag?: number;
  alpha?: number;
  halfW?: number;
  halfH?: number;
}

// SPS 的 particle.color 在初始化前为 null，这里统一兜底
export function ensureColor(particle: SolidParticle): Color4 {
  if (!particle.color) particle.color = new Color4(1, 1, 1, 0);
  return particle.color;
}

// 激活一个池内粒子：写入世界坐标状态，并换算到场景坐标
export function activate(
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

export function updatePhysicsParticle(particle: SolidParticle, dt: number, halfW: number, halfH: number): SolidParticle {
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
