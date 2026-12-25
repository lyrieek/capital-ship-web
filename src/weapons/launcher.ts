// 武器发射平台/炮塔绘制（游戏与调试页共用）
import { getWeaponSpec, type WeaponId } from "./spec";

const TAU = Math.PI * 2;

// 炮管固定使用炮钢色，不再跟随阵营颜色
const BARREL_EDGE = "#3f464d";
const BARREL_SHADE = "#565e66";
const BARREL_MID = "#7c858d";
const BARREL_LIGHT = "#aeb7bf";
const BARREL_HI = "#c8d0d7";
const BORE = "#1c2126";

/** 炮塔型号：heavy=102mm炮，twin=114mm双联炮，light=76mm炮，single127=127mm单装炮，twin127=127mm双联炮，triple152=152mm三联炮，triple203=203mm三联炮 */
export type TurretVariant = "heavy" | "twin" | "light" | "single127" | "twin127" | "triple152" | "triple203";

// 一门炮管的几何参数（炮塔局部坐标，x 朝炮口方向）
interface BarrelGeometry {
  start: number;
  tip: number;
  breechHalf: number;
  barrelHalf: number;
  muzzleLen: number;
  line: number;
}

// 描绘重型装甲炮塔多边形轮廓（前斜甲 + 宽侧甲 + 尾舱配重）
function traceHeavyHouse(ctx: CanvasRenderingContext2D, r: number, twin: boolean): void {
  const w = twin ? 1.12 : 1;
  ctx.beginPath();
  ctx.moveTo(r * 0.88, -r * 0.46 * w);
  ctx.lineTo(r * 0.36, -r * 0.8 * w);
  ctx.lineTo(-r * 0.72, -r * 0.76 * w);
  ctx.lineTo(-r * 0.94, -r * 0.48 * w);
  ctx.lineTo(-r * 0.94, r * 0.48 * w);
  ctx.lineTo(-r * 0.72, r * 0.76 * w);
  ctx.lineTo(r * 0.36, r * 0.8 * w);
  ctx.lineTo(r * 0.88, r * 0.46 * w);
  ctx.closePath();
}

// 大炮底座：炮钢座圈 + 装甲多边形炮塔 + 边缘阵营识别线 + 测距仪/舱盖细节
function paintHeavyTurretBase(ctx: CanvasRenderingContext2D, radius: number, light: string, dark: string, twin: boolean): void {
  const w = twin ? 1.12 : 1;
  // 投影
  ctx.beginPath();
  ctx.ellipse(radius * 0.12, radius * 0.16, radius * 1.04, radius * 0.98 * w, 0, 0, TAU);
  ctx.fillStyle = "rgba(0,0,0,.42)";
  ctx.fill();

  // 底座炮圈（Barbette）
  const ringGrad = ctx.createLinearGradient(-radius, -radius, radius, radius);
  ringGrad.addColorStop(0, BARREL_MID);
  ringGrad.addColorStop(0.5, BARREL_SHADE);
  ringGrad.addColorStop(1, BARREL_EDGE);
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.fillStyle = ringGrad;
  ctx.fill();
  ctx.strokeStyle = "rgba(10,14,18,.75)";
  ctx.lineWidth = Math.max(1, radius * 0.065);
  ctx.stroke();

  // 两侧测距仪凸耳
  const earW = radius * 0.28;
  const earH = radius * 0.2;
  for (const dir of [-1, 1]) {
    ctx.fillStyle = BARREL_SHADE;
    ctx.fillRect(-radius * 0.16, dir * radius * 0.76 * w - (dir > 0 ? 0 : earH), earW, earH);
    ctx.strokeStyle = "rgba(10,14,18,.65)";
    ctx.lineWidth = Math.max(0.5, radius * 0.04);
    ctx.strokeRect(-radius * 0.16, dir * radius * 0.76 * w - (dir > 0 ? 0 : earH), earW, earH);
  }

  // 装甲炮塔本体（炮钢质感，与炮管统一）
  const houseGrad = ctx.createLinearGradient(-radius * 0.4, -radius * 0.8 * w, radius * 0.5, radius * 0.8 * w);
  houseGrad.addColorStop(0, BARREL_HI);
  houseGrad.addColorStop(0.28, BARREL_LIGHT);
  houseGrad.addColorStop(0.62, BARREL_MID);
  houseGrad.addColorStop(1, BARREL_EDGE);

  traceHeavyHouse(ctx, radius, twin);
  ctx.fillStyle = houseGrad;
  ctx.fill();

  // 装甲外缘：保留一圈阵营识别色边线，再压一道细暗描边
  const trimGrad = ctx.createLinearGradient(-radius, -radius, radius, radius);
  trimGrad.addColorStop(0, light);
  trimGrad.addColorStop(1, dark);
  ctx.strokeStyle = trimGrad;
  ctx.lineWidth = Math.max(1.2, radius * 0.11);
  ctx.stroke();

  traceHeavyHouse(ctx, radius, twin);
  ctx.strokeStyle = "rgba(10,14,18,.75)";
  ctx.lineWidth = Math.max(0.6, radius * 0.05);
  ctx.stroke();

  // 顶面装甲接缝线
  ctx.beginPath();
  ctx.moveTo(-radius * 0.46, -radius * 0.7 * w);
  ctx.lineTo(-radius * 0.46, radius * 0.7 * w);
  ctx.moveTo(radius * 0.3, -radius * 0.74 * w);
  ctx.lineTo(radius * 0.3, radius * 0.74 * w);
  if (twin) {
    ctx.moveTo(-radius * 0.88, 0);
    ctx.lineTo(radius * 0.82, 0);
  }
  ctx.strokeStyle = "rgba(18,22,26,.35)";
  ctx.lineWidth = Math.max(0.5, radius * 0.035);
  ctx.stroke();

  // 顶部指挥/观瞄舱盖
  ctx.beginPath();
  ctx.arc(-radius * 0.22, twin ? -radius * 0.32 : -radius * 0.24, radius * 0.2, 0, TAU);
  ctx.fillStyle = BARREL_MID;
  ctx.fill();
  ctx.strokeStyle = "rgba(12,16,20,.6)";
  ctx.lineWidth = Math.max(0.5, radius * 0.04);
  ctx.stroke();

  // 炮盾开口暗槽（炮管从槽中伸出）
  ctx.fillStyle = BORE;
  if (twin) {
    const slotH = radius * 0.44;
    ctx.fillRect(radius * 0.54, -radius * 0.3 - slotH * 0.5, radius * 0.36, slotH);
    ctx.fillRect(radius * 0.54, radius * 0.3 - slotH * 0.5, radius * 0.36, slotH);
  } else {
    ctx.fillRect(radius * 0.56, -radius * 0.34, radius * 0.34, radius * 0.68);
  }
}

// 小炮底座：紧凑圆盘 + 敞开式弧形防盾（后部露出炮尾）+ 防盾外缘阵营色边线
function paintLightTurretBase(ctx: CanvasRenderingContext2D, radius: number, light: string, dark: string): void {
  const baseR = radius * 0.88;

  // 投影
  ctx.beginPath();
  ctx.ellipse(radius * 0.1, radius * 0.14, baseR, baseR * 0.94, 0, 0, TAU);
  ctx.fillStyle = "rgba(0,0,0,.38)";
  ctx.fill();

  // 旋转底盘
  const ringGrad = ctx.createRadialGradient(-baseR * 0.25, -baseR * 0.25, baseR * 0.1, 0, 0, baseR);
  ringGrad.addColorStop(0, BARREL_MID);
  ringGrad.addColorStop(0.7, BARREL_SHADE);
  ringGrad.addColorStop(1, BARREL_EDGE);
  ctx.beginPath();
  ctx.arc(0, 0, baseR, 0, TAU);
  ctx.fillStyle = ringGrad;
  ctx.fill();
  ctx.strokeStyle = "rgba(10,14,18,.75)";
  ctx.lineWidth = Math.max(0.8, radius * 0.06);
  ctx.stroke();

  // 敞开式耳轴支架与炮尾块（后半部可见）
  ctx.fillStyle = BORE;
  ctx.fillRect(-baseR * 0.58, -baseR * 0.34, baseR * 0.65, baseR * 0.68);
  ctx.fillStyle = BARREL_SHADE;
  ctx.fillRect(-baseR * 0.52, -baseR * 0.22, baseR * 0.55, baseR * 0.44);

  // 前方弧形防盾（-110° ~ +110°）
  const shieldR = radius * 0.92;
  const shieldStart = -Math.PI * 0.62;
  const shieldEnd = Math.PI * 0.62;
  const shieldGrad = ctx.createLinearGradient(0, -shieldR, shieldR, shieldR);
  shieldGrad.addColorStop(0, BARREL_HI);
  shieldGrad.addColorStop(0.45, BARREL_LIGHT);
  shieldGrad.addColorStop(1, BARREL_SHADE);

  ctx.beginPath();
  ctx.arc(0, 0, shieldR, shieldStart, shieldEnd);
  ctx.lineTo(Math.cos(shieldEnd) * baseR * 0.32, Math.sin(shieldEnd) * baseR * 0.32);
  ctx.arc(0, 0, baseR * 0.32, shieldEnd, shieldStart, true);
  ctx.closePath();
  ctx.fillStyle = shieldGrad;
  ctx.fill();

  // 仅在防盾外弧保留阵营色识别边线
  const trimGrad = ctx.createLinearGradient(0, -shieldR, 0, shieldR);
  trimGrad.addColorStop(0, light);
  trimGrad.addColorStop(1, dark);
  ctx.beginPath();
  ctx.arc(0, 0, shieldR, shieldStart, shieldEnd);
  ctx.strokeStyle = trimGrad;
  ctx.lineWidth = Math.max(1.1, radius * 0.11);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, shieldR + radius * 0.03, shieldStart, shieldEnd);
  ctx.strokeStyle = "rgba(10,14,18,.7)";
  ctx.lineWidth = Math.max(0.5, radius * 0.045);
  ctx.stroke();
}

// 锥形炮管轮廓（供填充与裁剪共用）
function traceBarrel(ctx: CanvasRenderingContext2D, geo: BarrelGeometry): void {
  ctx.beginPath();
  ctx.moveTo(geo.start, -geo.breechHalf);
  ctx.lineTo(geo.tip - geo.muzzleLen, -geo.barrelHalf);
  ctx.lineTo(geo.tip - geo.muzzleLen, geo.barrelHalf);
  ctx.lineTo(geo.start, geo.breechHalf);
  ctx.closePath();
}

// 炮管细纹：纵向锻压痕与炮尾磨损
function paintBarrelStreaks(ctx: CanvasRenderingContext2D, geo: BarrelGeometry, radius: number): void {
  ctx.save();
  traceBarrel(ctx, geo);
  ctx.clip();

  const streakOffset = radius * 0.012;
  const length = geo.tip - geo.start;

  for (const [t, color, widthScale] of [
    [-0.55, "rgba(255,255,255,.13)", 0.7],
    [-0.16, "rgba(255,255,255,.08)", 0.5],
    [0.18, "rgba(0,0,0,.13)", 0.6],
    [0.52, "rgba(0,0,0,.1)", 0.5],
  ] as const) {
    const yy = t * geo.breechHalf;
    ctx.beginPath();
    ctx.moveTo(geo.start, yy - streakOffset);
    ctx.lineTo(geo.tip, yy * 0.8);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(0.35, geo.line * widthScale);
    ctx.stroke();
  }

  for (const [sx, sy, len] of [
    [0.16, -0.35, 0.18],
    [0.3, 0.28, 0.12],
    [0.12, 0.05, 0.22],
  ] as const) {
    const startX = geo.start + length * sx;
    ctx.beginPath();
    ctx.moveTo(startX, sy * geo.breechHalf);
    ctx.lineTo(startX + length * len, sy * geo.breechHalf + streakOffset);
    ctx.strokeStyle = "rgba(30,36,42,.18)";
    ctx.lineWidth = Math.max(0.3, geo.line * 0.45);
    ctx.stroke();
  }

  ctx.restore();
}

// 炮管本体 + 炮盾 + 两道加强箍
function paintBarrel(ctx: CanvasRenderingContext2D, geo: BarrelGeometry, radius: number): void {
  const length = geo.tip - geo.start;

  // 炮管在甲板上的投影
  ctx.save();
  ctx.translate(0, Math.max(0.6, radius * 0.08));
  traceBarrel(ctx, geo);
  ctx.fillStyle = "rgba(0,0,0,.2)";
  ctx.fill();
  ctx.restore();

  const barrelGrad = ctx.createLinearGradient(0, -geo.breechHalf, 0, geo.breechHalf);
  barrelGrad.addColorStop(0, BARREL_EDGE);
  barrelGrad.addColorStop(0.2, BARREL_LIGHT);
  barrelGrad.addColorStop(0.42, BARREL_HI);
  barrelGrad.addColorStop(0.62, BARREL_MID);
  barrelGrad.addColorStop(0.84, BARREL_SHADE);
  barrelGrad.addColorStop(1, BARREL_EDGE);

  traceBarrel(ctx, geo);
  ctx.fillStyle = barrelGrad;
  ctx.fill();
  ctx.strokeStyle = "rgba(12,16,20,.6)";
  ctx.lineWidth = geo.line;
  ctx.stroke();

  paintBarrelStreaks(ctx, geo, radius);

  // 炮盾：炮管根部略外扩的一小段
  const mantletEnd = geo.start + length * 0.16;
  const mantletGrad = ctx.createLinearGradient(0, -geo.breechHalf * 1.2, 0, geo.breechHalf * 1.2);
  mantletGrad.addColorStop(0, BARREL_EDGE);
  mantletGrad.addColorStop(0.3, BARREL_LIGHT);
  mantletGrad.addColorStop(0.62, BARREL_MID);
  mantletGrad.addColorStop(1, BARREL_SHADE);
  ctx.beginPath();
  ctx.moveTo(geo.start, -geo.breechHalf * 1.16);
  ctx.lineTo(mantletEnd, -geo.breechHalf * 1.02);
  ctx.lineTo(mantletEnd, geo.breechHalf * 1.02);
  ctx.lineTo(geo.start, geo.breechHalf * 1.16);
  ctx.closePath();
  ctx.fillStyle = mantletGrad;
  ctx.fill();
  ctx.strokeStyle = "rgba(12,16,20,.5)";
  ctx.lineWidth = Math.max(0.5, geo.line * 0.8);
  ctx.stroke();

  for (const t of [0.32, 0.68]) {
    const bx = geo.start + length * t;
    const half = geo.breechHalf + (geo.barrelHalf - geo.breechHalf) * t;
    const bandW = Math.max(1.2, radius * 0.11);
    const bandGrad = ctx.createLinearGradient(0, -half, 0, half);
    bandGrad.addColorStop(0, BARREL_EDGE);
    bandGrad.addColorStop(0.35, BARREL_HI);
    bandGrad.addColorStop(1, BARREL_SHADE);
    ctx.beginPath();
    ctx.rect(bx - bandW * 0.5, -half * 1.06, bandW, half * 2.12);
    ctx.fillStyle = bandGrad;
    ctx.fill();
    ctx.strokeStyle = "rgba(12,16,20,.45)";
    ctx.lineWidth = Math.max(0.5, geo.line * 0.7);
    ctx.stroke();
  }
}

// 炮口制退器 + 深色膛口
function paintMuzzle(ctx: CanvasRenderingContext2D, geo: BarrelGeometry): void {
  const { tip, muzzleLen, barrelHalf, line } = geo;

  const muzzleGrad = ctx.createLinearGradient(0, -barrelHalf * 1.35, 0, barrelHalf * 1.35);
  muzzleGrad.addColorStop(0, BARREL_SHADE);
  muzzleGrad.addColorStop(0.32, BARREL_HI);
  muzzleGrad.addColorStop(1, BARREL_EDGE);
  ctx.beginPath();
  ctx.moveTo(tip - muzzleLen, -barrelHalf * 1.32);
  ctx.lineTo(tip, -barrelHalf * 1.06);
  ctx.lineTo(tip, barrelHalf * 1.06);
  ctx.lineTo(tip - muzzleLen, barrelHalf * 1.32);
  ctx.closePath();
  ctx.fillStyle = muzzleGrad;
  ctx.fill();
  ctx.strokeStyle = "rgba(12,16,20,.55)";
  ctx.lineWidth = line;
  ctx.stroke();

  // 膛口：俯视角度只看到炮口端面的一道暗槽
  ctx.beginPath();
  ctx.ellipse(tip - muzzleLen * 0.35, 0, Math.max(0.5, barrelHalf * 0.16), barrelHalf * 0.6, 0, 0, TAU);
  ctx.fillStyle = BORE;
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,.55)";
  ctx.lineWidth = Math.max(0.35, line * 0.5);
  ctx.stroke();
}

// 开火余焰：只在后坐力存在时出现
function paintMuzzleFlash(ctx: CanvasRenderingContext2D, geo: BarrelGeometry, radius: number, recoil: number): void {
  if (recoil <= 0.02) return;
  const flashR = radius * 1.25;
  const flash = ctx.createRadialGradient(geo.tip, 0, 0, geo.tip, 0, flashR);
  flash.addColorStop(0, `rgba(255,226,150,${0.42 * recoil})`);
  flash.addColorStop(0.45, `rgba(255,190,90,${0.16 * recoil})`);
  flash.addColorStop(1, "rgba(255,190,90,0)");
  ctx.beginPath();
  ctx.arc(geo.tip, 0, flashR, 0, TAU);
  ctx.fillStyle = flash;
  ctx.fill();
}

function makeBarrelGeometry(radius: number, barrelLen: number, recoil: number, variant: TurretVariant): BarrelGeometry {
  const isLight = variant === "light";
  const isMulti = variant === "twin" || variant === "twin127" || variant === "triple152" || variant === "triple203";
  const kick = -recoil * Math.max(2, radius * 0.35);
  return {
    start: isLight ? kick - radius * 0.22 : kick + radius * 0.32,
    tip: isLight
      ? kick + barrelLen * 0.88
      : variant === "triple203"
        ? kick + barrelLen * 1.22
        : variant === "triple152"
          ? kick + barrelLen * 1.14
          : kick + barrelLen,
    breechHalf: isLight
      ? Math.max(1.8, radius * 0.25)
      : variant === "triple203"
        ? Math.max(2.3, radius * 0.27)
        : isMulti
          ? Math.max(2.0, radius * 0.24)
          : Math.max(2.4, radius * 0.35),
    barrelHalf: isLight
      ? Math.max(1.4, radius * 0.18)
      : variant === "triple203"
        ? Math.max(1.7, radius * 0.19)
        : isMulti
          ? Math.max(1.5, radius * 0.17)
          : Math.max(1.9, radius * 0.25),
    muzzleLen: isLight ? Math.max(1.8, radius * 0.38) : Math.max(2.5, Math.min(barrelLen * 0.17, radius * 0.72)),
    line: Math.max(0.6, radius * 0.06),
  };
}

/** 仅绘制旋转炮座（不含炮管），供炮座与后坐炮管分层渲染使用 */
export function paintTurretHouse(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  radius: number,
  light: string,
  dark: string,
  variant: TurretVariant = "heavy",
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  if (variant === "light") {
    paintLightTurretBase(ctx, radius, light, dark);
  } else {
    paintHeavyTurretBase(ctx, radius, light, dark, variant === "twin" || variant === "twin127" || variant === "triple152" || variant === "triple203");
  }
  ctx.restore();
}

/** 仅绘制炮管（单管、双联装或三联装），供独立后坐子网格使用 */
export function paintTurretBarrel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  radius: number,
  barrelLen: number,
  recoil: number,
  variant: TurretVariant = "heavy",
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  const geo = makeBarrelGeometry(radius, barrelLen, recoil, variant);
  const offsets =
    variant === "triple203"
      ? [-radius * 0.38, 0, radius * 0.38]
      : variant === "triple152"
        ? [-radius * 0.34, 0, radius * 0.34]
        : variant === "twin" || variant === "twin127"
          ? [-radius * 0.3, radius * 0.3]
          : [0];
  for (const oy of offsets) {
    ctx.save();
    ctx.translate(0, oy);
    paintBarrel(ctx, geo, radius);
    paintMuzzle(ctx, geo);
    paintMuzzleFlash(ctx, geo, radius, recoil);
    ctx.restore();
  }

  ctx.restore();
}

export function paintCannonTurret(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  radius: number,
  barrelLen: number,
  light: string,
  dark: string,
  recoil: number,
  variant: TurretVariant = "heavy",
): void {
  paintTurretHouse(ctx, x, y, angle, radius, light, dark, variant);
  paintTurretBarrel(ctx, x, y, angle, radius, barrelLen, recoil, variant);
}

function drawTorpedoLauncher(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.fillStyle = "#7a8b99";
  ctx.beginPath();
  const roundRect = (ctx as CanvasRenderingContext2D & { roundRect: (x: number, y: number, w: number, h: number, r: number) => void }).roundRect;
  if (typeof roundRect === "function") {
    roundRect.call(ctx, width * 0.46, height * 0.42, width * 0.38, height * 0.16, 6);
  } else {
    ctx.rect(width * 0.46, height * 0.42, width * 0.38, height * 0.16);
  }
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,.5)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(width * 0.86, height * 0.5, height * 0.08, 0, Math.PI * 2);
  ctx.fillStyle = "#c9d6e3";
  ctx.fill();
  ctx.stroke();
}

function drawCannonLauncher(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const turretX = width * 0.58;
  const turretY = height * 0.5;
  const r = height * 0.16;
  const baseGrad = ctx.createRadialGradient(turretX, turretY, r * 0.25, turretX, turretY, r);
  baseGrad.addColorStop(0, "#b8c7d6");
  baseGrad.addColorStop(0.7, "#9fb6c9");
  baseGrad.addColorStop(1, "#6f8599");
  ctx.beginPath();
  ctx.arc(turretX, turretY, r, 0, Math.PI * 2);
  ctx.fillStyle = baseGrad;
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,.55)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(turretX - r * 0.36, turretY - r * 0.36, r * 0.26, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,.28)";
  ctx.fill();
  const barrelGrad = ctx.createLinearGradient(turretX, turretY - r * 0.42, turretX, turretY + r * 0.42);
  barrelGrad.addColorStop(0, "#c9d6e3");
  barrelGrad.addColorStop(0.5, "#7a8b99");
  barrelGrad.addColorStop(1, "#6f8599");
  ctx.beginPath();
  ctx.moveTo(turretX - r * 0.12, turretY - r * 0.38);
  ctx.lineTo(turretX + r * 0.9, turretY - r * 0.32);
  ctx.lineTo(turretX + r * 0.9, turretY + r * 0.32);
  ctx.lineTo(turretX - r * 0.12, turretY + r * 0.38);
  ctx.closePath();
  ctx.fillStyle = barrelGrad;
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,.5)";
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(turretX + r * 0.9, turretY, r * 0.38, 0, Math.PI * 2);
  ctx.fillStyle = "#d7e1ea";
  ctx.fill();
  ctx.stroke();
}

export function paintLauncherPlatform(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  weapon: WeaponId,
  skipCannonTurret = false,
): void {
  ctx.clearRect(0, 0, width, height);
  // 船体
  ctx.fillStyle = "#3d5a73";
  ctx.beginPath();
  ctx.moveTo(12, height * 0.35);
  ctx.lineTo(width * 0.62, height * 0.22);
  ctx.lineTo(width * 0.78, height * 0.5);
  ctx.lineTo(width * 0.62, height * 0.78);
  ctx.lineTo(12, height * 0.65);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,.45)";
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = "rgba(255,255,255,.16)";
  ctx.fillRect(width * 0.12, height * 0.42, width * 0.28, height * 0.16);

  // 按武器大类选择发射平台造型：鱼雷画发射管，主炮由外部预览炮塔自带炮座渲染
  if (getWeaponSpec(weapon).kind === "torpedo") {
    drawTorpedoLauncher(ctx, width, height);
  } else if (!skipCannonTurret) {
    drawCannonLauncher(ctx, width, height);
  }
}
