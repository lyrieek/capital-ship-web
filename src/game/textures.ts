// DynamicTexture 的矢量绘制：沿用原有 Canvas 2D 画法，只是绘制到贴图上下文上
import { DEFAULT_SHIP_BOW, DEFAULT_TURRET_RADIUS } from "../ship/hull-spec";
import { getShipClassSpec } from "../ship/ship-class";
import type { Ship } from "../ship/ship";

// 海水（海浪）的绘制已抽离到 src/expanse/ocean.ts
// 炮弹 / 鱼雷的绘制已抽离到 src/weapons/cannon.ts、src/weapons/torpedo.ts
// 炮塔的绘制已抽离到 src/weapons/launcher.ts，由 ship/render-visual.ts 单独作成子 Mesh

// 舰体船首段的长度与主炮尺寸常量已统一迁移到 src/ship/hull-spec.ts，这里保留导出以兼容旧 2D 贴图调用方
export {
  DEFAULT_SHIP_BOW as SHIP_BOW,
  DEFAULT_TURRET_BARREL as MAIN_TURRET_BARREL,
  DEFAULT_TURRET_RADIUS as MAIN_TURRET_RADIUS,
} from "../ship/hull-spec";

/**
 * 绘制舰体贴图（不含炮塔）。
 * 炮塔是可转动的零件，单独画在自己的贴图上并作为子 Mesh 跟随舰体，
 * 这样炮管转动只需要改 TransformNode 的旋转，不用每帧重绘整张舰体贴图。
 */
export function paintHull(ctx: CanvasRenderingContext2D, ship: Ship, scale: number): void {
  const length = ship.len * scale;
  const width = ship.wid * scale;
  const bow = DEFAULT_SHIP_BOW * scale;

  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);

  ctx.save();
  ctx.translate(length / 2, width / 2);

  const points: [number, number][] = [
    [-length / 2, -width / 2],
    [length / 2 - bow, -width / 2],
    [length / 2, 0],
    [length / 2 - bow, width / 2],
    [-length / 2, width / 2],
  ];
  ctx.beginPath();
  points.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
  ctx.closePath();

  const gradient = ctx.createLinearGradient(0, -width / 2, 0, width / 2);
  gradient.addColorStop(0, ship.light);
  gradient.addColorStop(1, ship.dark);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.lineWidth = 2 * scale;
  ctx.strokeStyle = "rgba(0,0,0,.45)";
  ctx.stroke();

  ctx.fillStyle = "rgba(255,255,255,.10)";
  ctx.fillRect(-length / 2 + 8 * scale, -width / 2 + 5 * scale, length - 42 * scale, width - 10 * scale);
  ctx.fillStyle = "rgba(255,255,255,.22)";
  ctx.fillRect(-8 * scale, -width / 2 + 3 * scale, 26 * scale, width - 6 * scale);
  ctx.fillStyle = "rgba(0,0,0,.28)";
  ctx.fillRect(-4 * scale, -width / 2 + 6 * scale, 18 * scale, width - 12 * scale);
  ctx.fillStyle = "#1b2733";
  ctx.fillRect(-24 * scale, -width / 2 + 2 * scale, 6 * scale, width - 4 * scale);

  // 甲板炮圈底座（Barbette）：固定在舰体上，承接可转动的炮塔
  for (const mount of getShipClassSpec(ship.shipClass).turrets) {
    const bx = mount.offsetRatio * length;
    const br = DEFAULT_TURRET_RADIUS * mount.scale * 1.12 * scale;
    ctx.beginPath();
    ctx.arc(bx, 0, br * 1.06, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,.35)";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(bx, 0, br, 0, Math.PI * 2);
    ctx.fillStyle = "#363e45";
    ctx.fill();
    ctx.lineWidth = Math.max(1, 1.1 * scale);
    ctx.strokeStyle = "rgba(12,16,20,.65)";
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(bx, 0, br * 0.84, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(200,210,220,.18)";
    ctx.lineWidth = Math.max(0.6, 0.7 * scale);
    ctx.stroke();
  }

  ctx.restore();
}
