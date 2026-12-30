// Bottom-right tactical minimap: full map, terrain, team restrict areas, ships, and camera viewport.
// Press and drag on the minimap to move the viewport; releasing or leaving the canvas stops.
import { useEffect, useRef, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { getGameInstance, getRestrictAreas } from "../game/Game";
import { recordMinimapSample } from "../game/perf";
import { getShipSelection } from "../game/render";
import { focusCameraAt, getCameraFocus } from "../game/camera-focus";
import { getTeamRestrictColor } from "../map";
import { WORLD_H, WORLD_W } from "../game/world";
import { getCameraHeading, getViewHeight, getViewWidth } from "../babylon";
import { getIslandContour, getTerrainField, getTerrainSpec, SHIPYARD_LAND_BOXES, shipyardBoxLocal, shipyardZoneLocal } from "../terrain";

// Internal resolution is 2x the displayed size for crisp lines.
const MM_W = 440;
const MM_H = 248;
const SCALE_X = MM_W / WORLD_W;
const SCALE_Y = MM_H / WORLD_H;
// 非拖拽状态下小地图按 ~30fps 刷新即可，降低主线程 2D 绘制频率；拖拽视口时实时重绘保证跟手
const MINIMAP_INTERVAL_MS = 33;

const OCEAN_CENTER = "#177d96";
const OCEAN_EDGE = "#0b4254";
const GRID = "rgba(190, 235, 255, 0.10)";
const VIEWPORT_COLOR = "rgba(240, 250, 255, 0.9)";
// 船坞检测区描边：和 shipyard.ts 里的框同色
const SHIPYARD_ZONE = "#7fe3ff";

function drawStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, outerR: number, innerR: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outerR : innerR;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawGrid(ctx: CanvasRenderingContext2D): void {
  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < 8; i++) {
    const x = (MM_W * i) / 8;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, MM_H);
  }
  for (let i = 1; i < 5; i++) {
    const y = (MM_H * i) / 5;
    ctx.moveTo(0, y);
    ctx.lineTo(MM_W, y);
  }
  ctx.stroke();
}

// 地形：岛屿按真实岸线画，船厂按「码头 + 船坞检测框」画，礁石用简化圆点。
// 岸线直接复用 3D 网格的 islandRadiusAt()，船厂检测框复用 shipyardZoneLocal()，
// 所以小地图上的形状和主场景完全一致，不会出现「小地图一个样、主场景另一个样」。
function drawTerrain(ctx: CanvasRenderingContext2D): void {
  const field = getTerrainField();
  if (!field) return;

  for (const item of field.items) {
    const spec = getTerrainSpec(item.kind);
    const scale = item.scale ?? 1;

    if (item.kind === "island") {
      const seed = item.seed ?? 0;
      const contour = getIslandContour(seed, 48, item.lobes);
      const radiusScaled = spec.radius * scale;
      ctx.beginPath();
      for (let i = 0; i < contour.length; i++) {
        const pt = contour[i];
        const r = pt.rNorm * radiusScaled;
        const x = (item.x + pt.cos * r) * SCALE_X;
        // 岸线角度定义在场景坐标（Y 向上），转回世界/小地图坐标（Y 向下）需对 sin 取反，与 3D 网格及船厂方向完全对齐
        const y = (item.y - pt.sin * r) * SCALE_Y;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = field.style.palette.minimapLand;
      ctx.fill();
      // 沙滩/砾滩描边：与当前地图的 TerrainStyle 保持一致
      ctx.strokeStyle = field.style.palette.minimapShore;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      continue;
    }

    if (item.kind === "shipyard") {
      // 船厂：跟着 rotation 一起转，陆域设施画实心块，船坞（靠海）画检测框。
      // 占地与主场景共用 SHIPYARD_LAND_BOXES，不会出现小地图和大地图不一致。
      const zone = shipyardZoneLocal(spec.radius, scale);
      ctx.save();
      ctx.translate(item.x * SCALE_X, item.y * SCALE_Y);
      ctx.rotate(item.rotation ?? 0);
      ctx.fillStyle = spec.color;
      for (const box of SHIPYARD_LAND_BOXES) {
        const rect = shipyardBoxLocal(box, spec.radius, scale);
        ctx.fillRect(rect.minX * SCALE_X, rect.minY * SCALE_Y, (rect.maxX - rect.minX) * SCALE_X, (rect.maxY - rect.minY) * SCALE_Y);
      }
      ctx.strokeStyle = SHIPYARD_ZONE;
      ctx.lineWidth = 1;
      ctx.strokeRect(zone.minX * SCALE_X, zone.minY * SCALE_Y, (zone.maxX - zone.minX) * SCALE_X, (zone.maxY - zone.minY) * SCALE_Y);
      ctx.restore();

      const teamColor = (item.team ?? (item.x < WORLD_W / 2 ? "red" : "blue")) === "red" ? "#ff7b6b" : "#7cc4ff";
      drawStar(ctx, item.x * SCALE_X, item.y * SCALE_Y, 5.2, 2.3);
      ctx.fillStyle = teamColor;
      ctx.fill();
      ctx.strokeStyle = "rgba(3, 12, 20, 0.85)";
      ctx.lineWidth = 1;
      ctx.stroke();
      continue;
    }

    // 礁石：小地图上用简化圆点表示，尺寸按 spec.radius 缩放
    const radius = Math.max(1.4, spec.radius * scale * SCALE_X);
    ctx.beginPath();
    ctx.arc(item.x * SCALE_X, item.y * SCALE_Y, radius, 0, Math.PI * 2);
    ctx.fillStyle = spec.color;
    ctx.fill();
  }
}

function drawRestrictAreas(ctx: CanvasRenderingContext2D): void {
  const areas = getRestrictAreas();
  for (const area of areas) {
    if (!area.enabled) continue;
    const x = area.minX * SCALE_X;
    const y = area.minY * SCALE_Y;
    const w = (area.maxX - area.minX) * SCALE_X;
    const h = (area.maxY - area.minY) * SCALE_Y;
    const color = getTeamRestrictColor(area.team);

    ctx.globalAlpha = 0.1;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);

    ctx.globalAlpha = 0.8;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.setLineDash([]);
  }
  ctx.globalAlpha = 1;
}

function drawPorts(ctx: CanvasRenderingContext2D): void {
  const game = getGameInstance();
  if (!game || game.ports.length === 0) return;

  for (const port of game.ports) {
    const x = port.x * SCALE_X;
    const y = port.y * SCALE_Y;
    const teamColor = port.team === "red" ? "#ff7b6b" : "#7cc4ff";

    if (port.alive) {
      if (port.hitFlash > 0.05) {
        ctx.beginPath();
        ctx.arc(x, y, 9 + port.hitFlash * 3, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255, 220, 140, ${Math.min(1, port.hitFlash)})`;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      drawStar(ctx, x, y, 5.8, 2.5);
      ctx.fillStyle = teamColor;
      ctx.fill();
      ctx.strokeStyle = "rgba(3, 12, 20, 0.9)";
      ctx.lineWidth = 1.1;
      ctx.stroke();

      // 港口简易血条
      const ratio = Math.max(0, Math.min(1, port.hp / port.maxHp));
      const barW = 20;
      const barH = 3;
      const bx = x - barW / 2;
      const by = y - 10;
      ctx.fillStyle = "rgba(2, 8, 14, 0.75)";
      ctx.fillRect(bx, by, barW, barH);
      ctx.fillStyle = ratio > 0.55 ? "#34d399" : ratio > 0.25 ? "#fbbf24" : "#f87171";
      ctx.fillRect(bx, by, barW * ratio, barH);
    } else {
      drawStar(ctx, x, y, 5.2, 2.3);
      ctx.fillStyle = "#64748b";
      ctx.fill();
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x - 4.5, y - 4.5);
      ctx.lineTo(x + 4.5, y + 4.5);
      ctx.moveTo(x + 4.5, y - 4.5);
      ctx.lineTo(x - 4.5, y + 4.5);
      ctx.stroke();
    }
  }
}

function drawShips(ctx: CanvasRenderingContext2D): void {
  const game = getGameInstance();
  if (!game) return;
  const selection = getShipSelection();

  for (const ship of game.ships) {
    if (!ship.alive) continue;
    const x = ship.x * SCALE_X;
    const y = ship.y * SCALE_Y;
    const color = ship.team === "red" ? "#ff7b6b" : "#7cc4ff";
    const selected = selection?.has(ship) ?? false;

    if (selected) {
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }

    // Heading triangle: angle 0 points right (world +X).
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ship.angle);
    ctx.beginPath();
    ctx.moveTo(9.5, 0);
    ctx.lineTo(-6.5, 6.5);
    ctx.lineTo(-6.5, -6.5);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = "rgba(3, 12, 20, 0.7)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }
}

function drawViewport(ctx: CanvasRenderingContext2D): void {
  const focus = getCameraFocus();
  const halfW = (getViewWidth() / 2) * SCALE_X;
  const halfH = (getViewHeight() / 2) * SCALE_Y;
  const heading = getCameraHeading();
  const normalizedHeading = heading - Math.round(heading / (Math.PI * 2)) * Math.PI * 2;

  ctx.strokeStyle = VIEWPORT_COLOR;
  ctx.lineWidth = 1.4;

  if (Math.abs(normalizedHeading) < 0.002) {
    const x = Math.max(0, focus.x * SCALE_X - halfW);
    const y = Math.max(0, focus.y * SCALE_Y - halfH);
    const right = Math.min(MM_W, focus.x * SCALE_X + halfW);
    const bottom = Math.min(MM_H, focus.y * SCALE_Y + halfH);
    ctx.strokeRect(x + 0.5, y + 0.5, Math.max(1, right - x - 1), Math.max(1, bottom - y - 1));
    return;
  }

  ctx.save();
  ctx.translate(focus.x * SCALE_X, focus.y * SCALE_Y);
  ctx.rotate(normalizedHeading);
  ctx.strokeRect(-halfW, -halfH, halfW * 2, halfH * 2);
  // 旋转状态下在视口框顶边绘制朝向小箭头，直观指示当前屏幕正上方对应的地图方位
  ctx.beginPath();
  ctx.moveTo(-4, -halfH);
  ctx.lineTo(0, -halfH - 4.5);
  ctx.lineTo(4, -halfH);
  ctx.closePath();
  ctx.fillStyle = VIEWPORT_COLOR;
  ctx.fill();
  ctx.restore();
}

interface StaticBackdropCache {
  canvas: HTMLCanvasElement;
  field: ReturnType<typeof getTerrainField>;
}

let staticCache: StaticBackdropCache | null = null;

function getStaticBackdrop(): HTMLCanvasElement {
  const field = getTerrainField();
  if (staticCache && staticCache.field === field) return staticCache.canvas;

  const canvas = staticCache?.canvas ?? document.createElement("canvas");
  canvas.width = MM_W;
  canvas.height = MM_H;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const gradient = ctx.createLinearGradient(0, 0, 0, MM_H);
    gradient.addColorStop(0, OCEAN_EDGE);
    gradient.addColorStop(0.5, OCEAN_CENTER);
    gradient.addColorStop(1, OCEAN_EDGE);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, MM_W, MM_H);

    // 顺序：海面 → 地形 → 网格（地形压在网格下面，网格线才不会画在陆地上）
    drawTerrain(ctx);
    drawGrid(ctx);
  }

  staticCache = { canvas, field };
  return canvas;
}

function paintMinimap(ctx: CanvasRenderingContext2D): void {
  ctx.drawImage(getStaticBackdrop(), 0, 0);

  // 动态层：限制区 → 港口 → 舰船 → 视口框
  drawRestrictAreas(ctx);
  drawPorts(ctx);
  drawShips(ctx);
  drawViewport(ctx);
}

// Module-level drag flag: pointerdown starts dragging, leave/release stops it.
let dragging = false;

function focusFromPointer(event: PointerEvent<HTMLCanvasElement>): void {
  const rect = event.currentTarget.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const worldX = ((event.clientX - rect.left) / rect.width) * WORLD_W;
  const worldY = ((event.clientY - rect.top) / rect.height) * WORLD_H;
  focusCameraAt(worldX, worldY);
}

function handlePointerDown(event: PointerEvent<HTMLCanvasElement>): void {
  if (event.button !== 0) return;
  event.preventDefault();
  dragging = true;
  focusFromPointer(event);
}

function handlePointerMove(event: PointerEvent<HTMLCanvasElement>): void {
  if (!dragging) return;
  focusFromPointer(event);
}

function stopDragging(): void {
  dragging = false;
}

export interface MinimapProps {
  dimmed?: boolean;
}

export default function Minimap({ dimmed = false }: MinimapProps) {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    let raf = 0;
    let lastPaint = 0;
    const frame = (now: number) => {
      if (dragging || now - lastPaint >= MINIMAP_INTERVAL_MS) {
        const t0 = performance.now();
        paintMinimap(ctx);
        recordMinimapSample(performance.now() - t0);
        lastPaint = now;
      }
      raf = requestAnimationFrame(frame);
    };
    paintMinimap(ctx);
    raf = requestAnimationFrame(frame);

    return () => cancelAnimationFrame(raf);
  }, []);

  // Releasing the mouse outside the canvas must stop dragging too.
  useEffect(() => {
    globalThis.addEventListener("pointerup", stopDragging);
    globalThis.addEventListener("blur", stopDragging);
    return () => {
      dragging = false;
      globalThis.removeEventListener("pointerup", stopDragging);
      globalThis.removeEventListener("blur", stopDragging);
    };
  }, []);

  return (
    <div className={dimmed ? "minimap is-dimmed" : "minimap"}>
      <div className="minimap-title">{t("minimap.title")}</div>
      <canvas
        ref={canvasRef}
        width={MM_W}
        height={MM_H}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={stopDragging}
        onPointerLeave={stopDragging}
        onPointerCancel={stopDragging}
        onContextMenu={(event) => event.preventDefault()}
      />
    </div>
  );
}
