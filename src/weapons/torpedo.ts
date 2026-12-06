// 鱼雷的绘制
// 贴图用 Canvas 2D 矢量笔触画好，再交给 Babylon 的 DynamicTexture 使用。
import { DynamicTexture, type Scene } from "@babylonjs/core";
import { getWeaponSpec } from "./spec";
import { toCanvas2D } from "./texture";

const TAU = Math.PI * 2;
const WAKE_TEXTURE_WIDTH = 256;
const WAKE_TEXTURE_HEIGHT = 32;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * 绘制鱼雷尾迹贴图：右侧（u=1）贴近鱼雷尾部，左侧（u=0）为远端消散尾梢。
 * 整体细长、很淡，略微向后散开并带轻微泡沫纹理，融入海面不抢眼。
 */
export function paintTorpedoWake(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const image = ctx.createImageData(width, height);
  const data = image.data;
  const maxX = Math.max(1, width - 1);
  const halfY = (height - 1) / 2;

  for (let py = 0; py < height; py++) {
    const v = halfY > 0 ? (py - halfY) / halfY : 0;
    const absV = Math.abs(v);
    // 上下边缘柔和收零，避免贴图边界出现硬切线
    const edgeFade = clamp01((1 - absV) / 0.16);

    for (let px = 0; px < width; px++) {
      const u = px / maxX;
      // 紧贴雷尾处做极短软过渡，避免矩形切口；向后用高次幂拉出很长很淡的消散拖尾
      const headFade = smoothstep(1, 0.96, u);
      const tailFade = u ** 1.85;

      // 外层泡沫带：从雷尾向远端缓慢散宽
      const outerHalfW = 0.22 + (1 - u) * 0.56;
      const outerRatio = v / outerHalfW;
      const outer = Math.exp(-(outerRatio * outerRatio) * 2.6);

      // 中轴细亮芯：靠近推进器的细长空泡轨迹，中后段很快变淡
      const coreHalfW = 0.1 + (1 - u) * 0.14;
      const coreRatio = v / coreHalfW;
      const core = Math.exp(-(coreRatio * coreRatio) * 3.4) * u ** 2.3;

      // 轻微确定性泡沫起伏，避免像激光一样生硬
      const foam = 0.84 + 0.16 * Math.sin(u * 47 + v * 5) * Math.cos(u * 23 - v * 7);

      const alpha = clamp01(headFade * tailFade * edgeFade * (outer * 0.15 + core * 0.13) * foam);
      const whiten = clamp01(core * 1.4);
      const offset = (py * width + px) * 4;
      data[offset] = Math.round(212 + whiten * 30);
      data[offset + 1] = Math.round(240 + whiten * 12);
      data[offset + 2] = 255;
      data[offset + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(image, 0, 0);
}

/**
 * 创建鱼雷尾迹贴图
 * @param scene Babylon 场景
 */
export function createTorpedoWakeTexture(scene: Scene): DynamicTexture {
  const texture = new DynamicTexture("torpedoWakeTexture", { width: WAKE_TEXTURE_WIDTH, height: WAKE_TEXTURE_HEIGHT }, scene, true);
  paintTorpedoWake(toCanvas2D(texture), WAKE_TEXTURE_WIDTH, WAKE_TEXTURE_HEIGHT);
  texture.update();
  return texture;
}

/**
 * 绘制鱼雷贴图
 * @param ctx 2D 上下文
 * @param width 贴图宽度
 * @param height 贴图高度
 */
export function paintTorpedo(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width / 2, height / 2);

  // 尾翼
  ctx.fillStyle = "rgba(74,154,184,.5)";
  ctx.beginPath();
  ctx.moveTo(-width * 0.32, 0);
  ctx.lineTo(-width * 0.45, -height * 0.32);
  ctx.lineTo(-width * 0.45, height * 0.32);
  ctx.closePath();
  ctx.fill();

  // 弹体（略深一点的钢青色，长度更修长）
  ctx.fillStyle = "#4a9ab8";
  ctx.beginPath();
  ctx.ellipse(0, 0, width * 0.38, height * 0.28, 0, 0, TAU);
  ctx.fill();

  // 弹头高光
  ctx.fillStyle = "#9ad8eb";
  ctx.beginPath();
  ctx.arc(width * 0.25, 0, height * 0.14, 0, TAU);
  ctx.fill();

  ctx.restore();
}

/**
 * 创建鱼雷贴图
 * @param scene Babylon 场景
 */
export function createTorpedoTexture(scene: Scene): DynamicTexture {
  const spec = getWeaponSpec("torp");
  const texture = new DynamicTexture("torpedoTexture", { width: spec.textureWidth, height: spec.textureHeight }, scene, true);
  paintTorpedo(toCanvas2D(texture), spec.textureWidth, spec.textureHeight);
  texture.update();
  return texture;
}
