import { Control, Image as GuiImage, Rectangle, StackPanel, TextBlock } from "@babylonjs/gui";
import type { HpKillEvent, HpSample, HpTimelineSnapshot } from "../game/BattleRecord";
import { formatDuration, makeText, RESULT_FONT_FAMILY, type Translate } from "./battle-result-table";

export const HP_CHART_HEIGHT = 138;
const CHART_PLOT_WIDTH = 1018;
const CHART_PLOT_HEIGHT = 94;
const DPR = 2;

const PAD_LEFT = 54;
const PAD_RIGHT = 54;
const PAD_TOP = 8;
const PAD_BOTTOM = 20;
const PLOT_W = CHART_PLOT_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_H = CHART_PLOT_HEIGHT - PAD_TOP - PAD_BOTTOM;

const RED_COLOR = "#ff7b6b";
const BLUE_COLOR = "#7cc4ff";

export interface HpChartController {
  host: Rectangle;
  update(timeline: HpTimelineSnapshot | null, t: Translate): void;
  hideTooltip(): void;
}

function sampleHpAt(samples: readonly HpSample[], time: number): { redHp: number; blueHp: number } {
  if (samples.length === 0) return { redHp: 0, blueHp: 0 };
  if (time <= samples[0].time) return { redHp: samples[0].redHp, blueHp: samples[0].blueHp };
  const last = samples.at(-1)!;
  if (time >= last.time) return { redHp: last.redHp, blueHp: last.blueHp };

  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const next = samples[i];
    if (time <= next.time) {
      const span = next.time - prev.time;
      const ratio = span > 1e-5 ? (time - prev.time) / span : 0;
      return {
        redHp: prev.redHp + (next.redHp - prev.redHp) * ratio,
        blueHp: prev.blueHp + (next.blueHp - prev.blueHp) * ratio,
      };
    }
  }
  return { redHp: last.redHp, blueHp: last.blueHp };
}

interface ChartWindow {
  startTime: number;
  endTime: number;
  span: number;
  samples: HpSample[];
  killEvents: HpKillEvent[];
}

function computeChartWindow(timeline: HpTimelineSnapshot): ChartWindow {
  const firstDamage = timeline.samples.find((s) => s.redHp < timeline.initialRedHp - 1e-3 || s.blueHp < timeline.initialBlueHp - 1e-3);
  const startTime = firstDamage ? Math.max(0, firstDamage.time - 1) : 0;
  const endTime = Math.max(startTime + 1, timeline.duration);
  const span = endTime - startTime;

  const startHp = sampleHpAt(timeline.samples, startTime);
  const samples: HpSample[] = [{ time: startTime, redHp: startHp.redHp, blueHp: startHp.blueHp }];
  for (const s of timeline.samples) {
    if (s.time > startTime) samples.push(s);
  }
  const killEvents = timeline.killEvents.filter((event) => event.time >= startTime);

  return { startTime, endTime, span, samples, killEvents };
}

function chooseTimeStep(span: number): number {
  if (span <= 30) return 5;
  if (span <= 75) return 15;
  if (span <= 180) return 30;
  return 60;
}

function drawTeamSeries(
  ctx: CanvasRenderingContext2D,
  window: ChartWindow,
  maxHp: number,
  pickHp: (sample: HpSample) => number,
  strokeColor: string,
  fillTop: string,
  fillBottom: string,
): void {
  const { samples, startTime, span } = window;
  if (samples.length === 0 || maxHp <= 0) return;

  const toX = (time: number) => PAD_LEFT + ((time - startTime) / span) * PLOT_W;
  const toY = (hp: number) => PAD_TOP + (1 - Math.max(0, Math.min(1, hp / maxHp))) * PLOT_H;

  // 面积渐变填充
  const grad = ctx.createLinearGradient(0, PAD_TOP, 0, PAD_TOP + PLOT_H);
  grad.addColorStop(0, fillTop);
  grad.addColorStop(1, fillBottom);

  ctx.beginPath();
  samples.forEach((sample, index) => {
    const x = toX(sample.time);
    const y = toY(pickHp(sample));
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  const lastX = toX(samples.at(-1)!.time);
  const firstX = toX(samples[0].time);
  ctx.lineTo(lastX, PAD_TOP + PLOT_H);
  ctx.lineTo(firstX, PAD_TOP + PLOT_H);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // 折线主体
  ctx.beginPath();
  samples.forEach((sample, index) => {
    const x = toX(sample.time);
    const y = toY(pickHp(sample));
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();
}

function drawKillMarkers(ctx: CanvasRenderingContext2D, timeline: HpTimelineSnapshot, window: ChartWindow): void {
  const { initialRedHp, initialBlueHp } = timeline;
  const { startTime, span, samples, killEvents } = window;

  for (const event of killEvents) {
    const x = PAD_LEFT + ((event.time - startTime) / span) * PLOT_W;
    const at = sampleHpAt(samples, event.time);
    const maxHp = event.team === "red" ? initialRedHp : initialBlueHp;
    const hp = event.team === "red" ? at.redHp : at.blueHp;
    if (maxHp <= 0) continue;
    const y = PAD_TOP + (1 - Math.max(0, Math.min(1, hp / maxHp))) * PLOT_H;
    const color = event.team === "red" ? RED_COLOR : BLUE_COLOR;

    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fillStyle = "#061423";
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
}

function renderChartDataUrl(timeline: HpTimelineSnapshot, window: ChartWindow): string {
  const canvas = document.createElement("canvas");
  canvas.width = CHART_PLOT_WIDTH * DPR;
  canvas.height = CHART_PLOT_HEIGHT * DPR;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  ctx.scale(DPR, DPR);
  ctx.clearRect(0, 0, CHART_PLOT_WIDTH, CHART_PLOT_HEIGHT);

  const { startTime, endTime, span } = window;
  const redMax = Math.max(1, timeline.initialRedHp);
  const blueMax = Math.max(1, timeline.initialBlueHp);

  // 水平网格线（0% / 50% / 100%）与左右 Y 轴刻度
  ctx.font = `600 10px ${RESULT_FONT_FAMILY}`;
  ctx.textBaseline = "middle";
  const levels = [1, 0.5, 0];
  for (const ratio of levels) {
    const y = PAD_TOP + (1 - ratio) * PLOT_H;
    ctx.save();
    ctx.strokeStyle = ratio === 0 ? "rgba(125,180,220,0.28)" : "rgba(125,180,220,0.13)";
    ctx.lineWidth = 1;
    if (ratio > 0) ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(PAD_LEFT, y);
    ctx.lineTo(PAD_LEFT + PLOT_W, y);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = "rgba(255,148,136,0.88)";
    ctx.textAlign = "right";
    ctx.fillText(String(Math.round(redMax * ratio)), PAD_LEFT - 8, y);

    ctx.fillStyle = "rgba(142,208,255,0.88)";
    ctx.textAlign = "left";
    ctx.fillText(String(Math.round(blueMax * ratio)), PAD_LEFT + PLOT_W + 8, y);
  }

  // X 轴时间刻度（从首次掉血前一秒开始）
  ctx.fillStyle = "rgba(170,206,232,0.75)";
  ctx.font = `500 10px ${RESULT_FONT_FAMILY}`;
  ctx.textBaseline = "top";
  const step = chooseTimeStep(span);
  ctx.textAlign = "left";
  ctx.fillText(formatDuration(startTime), PAD_LEFT, PAD_TOP + PLOT_H + 5);

  const firstTick = Math.ceil((startTime + step * 0.35) / step) * step;
  for (let sec = firstTick; sec <= endTime - step * 0.35; sec += step) {
    const x = PAD_LEFT + ((sec - startTime) / span) * PLOT_W;
    ctx.textAlign = "center";
    ctx.fillText(formatDuration(sec), x, PAD_TOP + PLOT_H + 5);
  }
  ctx.textAlign = "right";
  ctx.fillText(formatDuration(endTime), PAD_LEFT + PLOT_W, PAD_TOP + PLOT_H + 5);

  // 蓝方先画、红方后画，保证两条线交错时均清晰
  drawTeamSeries(ctx, window, blueMax, (s) => s.blueHp, BLUE_COLOR, "rgba(124,196,255,0.20)", "rgba(124,196,255,0.01)");
  drawTeamSeries(ctx, window, redMax, (s) => s.redHp, RED_COLOR, "rgba(255,123,107,0.22)", "rgba(255,123,107,0.01)");
  drawKillMarkers(ctx, timeline, window);

  return canvas.toDataURL();
}

function makeLegendItem(name: string, color: string, isMarker = false): { panel: StackPanel; label: TextBlock } {
  const panel = new StackPanel(name);
  panel.isVertical = false;
  panel.spacing = 5;
  panel.height = "100%";
  panel.adaptWidthToChildren = true;

  const dot = new Rectangle(`${name}_dot`);
  dot.width = isMarker ? "8px" : "10px";
  dot.height = isMarker ? "8px" : "3px";
  dot.cornerRadius = isMarker ? 4 : 1.5;
  dot.thickness = isMarker ? 1.5 : 0;
  dot.color = color;
  dot.background = isMarker ? "#061423" : color;
  dot.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  panel.addControl(dot);

  const label = new TextBlock(`${name}_txt`, "");
  label.fontFamily = RESULT_FONT_FAMILY;
  label.fontSize = 11;
  label.fontWeight = "500";
  label.color = "rgba(195,222,244,0.85)";
  label.resizeToFit = true;
  label.textVerticalAlignment = TextBlock.VERTICAL_ALIGNMENT_CENTER;
  panel.addControl(label);

  return { panel, label };
}

function shipDisplayName(event: HpKillEvent, t: Translate): string {
  if (!event.shipNameKey) return event.shipName;
  const label = t(event.shipNameKey);
  return label && label !== event.shipNameKey ? label : event.shipName;
}

interface ChartHoverBox {
  box: Rectangle;
  timeText: TextBlock;
  redText: TextBlock;
  blueText: TextBlock;
  killText: TextBlock;
}

function createChartHoverBox(root: Control & { addControl: (control: Control) => void }): ChartHoverBox {
  const box = new Rectangle("hpChartTooltip");
  box.width = "224px";
  box.cornerRadius = 8;
  box.thickness = 1;
  box.color = "rgba(125,196,245,0.46)";
  box.background = "rgba(5,16,30,0.95)";
  box.shadowBlur = 16;
  box.shadowColor = "rgba(0,0,0,0.55)";
  box.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  box.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  box.adaptHeightToChildren = true;
  box.isHitTestVisible = false;
  box.isVisible = false;
  root.addControl(box);

  const hoverContent = new Rectangle("hpChartTooltipContent");
  hoverContent.width = "100%";
  hoverContent.thickness = 0;
  hoverContent.background = "transparent";
  hoverContent.setPadding("9px", "12px", "9px", "12px");
  hoverContent.adaptHeightToChildren = true;
  box.addControl(hoverContent);

  const hoverStack = new StackPanel("hpChartTooltipStack");
  hoverStack.isVertical = true;
  hoverStack.width = "100%";
  hoverStack.spacing = 3;
  hoverContent.addControl(hoverStack);

  const timeText = makeText("hpTipTime", "", "#e2f1fc", 12, "700");
  timeText.height = "16px";
  timeText.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_LEFT;
  hoverStack.addControl(timeText);

  const redText = makeText("hpTipRed", "", RED_COLOR, 12, "600");
  redText.height = "16px";
  redText.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_LEFT;
  hoverStack.addControl(redText);

  const blueText = makeText("hpTipBlue", "", BLUE_COLOR, 12, "600");
  blueText.height = "16px";
  blueText.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_LEFT;
  hoverStack.addControl(blueText);

  const killText = makeText("hpTipKill", "", "#fbbf24", 11, "600");
  killText.height = "16px";
  killText.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_LEFT;
  killText.isVisible = false;
  hoverStack.addControl(killText);

  return { box, timeText, redText, blueText, killText };
}

/**
 * 双方总血量双 Y 轴折线图：
 * 使用 2× 高分屏离屏 Canvas 一次性渲染静态曲线与沉船标记，叠加轻量 Babylon GUI 准星与悬浮读数。
 */
export function createHpChart(root: Control & { addControl: (control: Control) => void }): HpChartController {
  const host = new Rectangle("battleResultHpChart");
  host.width = "100%";
  host.height = `${HP_CHART_HEIGHT}px`;
  host.cornerRadius = 12;
  host.thickness = 1;
  host.color = "rgba(125,180,220,0.22)";
  host.background = "rgba(3,12,22,0.68)";

  // 内边距设在透明内层容器，避免 Babylon GUI 把外框一起内缩
  const content = new Rectangle("hpChartContent");
  content.width = "100%";
  content.height = "100%";
  content.thickness = 0;
  content.background = "transparent";
  content.setPadding("10px", "16px", "10px", "16px");
  host.addControl(content);

  const stack = new StackPanel("hpChartStack");
  stack.isVertical = true;
  stack.width = "100%";
  stack.spacing = 4;
  content.addControl(stack);

  const header = new Rectangle("hpChartHeader");
  header.width = "100%";
  header.height = "20px";
  header.thickness = 0;
  header.background = "transparent";
  stack.addControl(header);

  const titleBlock = makeText("hpChartTitle", "", "rgba(195,225,246,0.92)", 13, "700");
  titleBlock.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  titleBlock.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_LEFT;
  titleBlock.resizeToFit = true;
  header.addControl(titleBlock);

  const legend = new StackPanel("hpChartLegend");
  legend.isVertical = false;
  legend.spacing = 14;
  legend.height = "100%";
  legend.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  legend.adaptWidthToChildren = true;
  header.addControl(legend);

  const redLegend = makeLegendItem("hpLegendRed", RED_COLOR);
  const blueLegend = makeLegendItem("hpLegendBlue", BLUE_COLOR);
  const sunkLegend = makeLegendItem("hpLegendSunk", "rgba(215,235,250,0.85)", true);
  legend.addControl(redLegend.panel);
  legend.addControl(blueLegend.panel);
  legend.addControl(sunkLegend.panel);

  const plotWrap = new Rectangle("hpChartPlotWrap");
  plotWrap.width = `${CHART_PLOT_WIDTH}px`;
  plotWrap.height = `${CHART_PLOT_HEIGHT}px`;
  plotWrap.thickness = 0;
  plotWrap.background = "transparent";
  plotWrap.isPointerBlocker = true;
  plotWrap.hoverCursor = "crosshair";
  stack.addControl(plotWrap);

  const chartImage = new GuiImage("hpChartImage", "");
  chartImage.width = "100%";
  chartImage.height = "100%";
  chartImage.stretch = GuiImage.STRETCH_FILL;
  chartImage.isHitTestVisible = false;
  plotWrap.addControl(chartImage);

  const crosshair = new Rectangle("hpChartCrosshair");
  crosshair.width = "1px";
  crosshair.height = `${PLOT_H}px`;
  crosshair.thickness = 0;
  crosshair.background = "rgba(218,240,255,0.48)";
  crosshair.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  crosshair.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  crosshair.top = `${PAD_TOP}px`;
  crosshair.isHitTestVisible = false;
  crosshair.isVisible = false;
  plotWrap.addControl(crosshair);

  // 悬浮读数浮层（挂在 modal 根容器避免被图表裁剪）
  const hover = createChartHoverBox(root);

  let activeTimeline: HpTimelineSnapshot | null = null;
  let activeWindow: ChartWindow | null = null;
  let activeTranslate: Translate | null = null;

  const hideTooltip = () => {
    crosshair.isVisible = false;
    hover.box.isVisible = false;
  };

  plotWrap.onPointerMoveObservable.add((coordinates) => {
    if (!activeTimeline || !activeWindow || !activeTranslate || activeWindow.samples.length === 0) return;
    const local = plotWrap.getLocalCoordinates(coordinates);
    if (local.x < PAD_LEFT || local.x > PAD_LEFT + PLOT_W) {
      hideTooltip();
      return;
    }

    const ratio = (local.x - PAD_LEFT) / PLOT_W;
    const time = activeWindow.startTime + ratio * activeWindow.span;
    const { redHp, blueHp } = sampleHpAt(activeWindow.samples, time);
    const redPct = activeTimeline.initialRedHp > 0 ? Math.round((redHp / activeTimeline.initialRedHp) * 100) : 0;
    const bluePct = activeTimeline.initialBlueHp > 0 ? Math.round((blueHp / activeTimeline.initialBlueHp) * 100) : 0;

    crosshair.left = `${Math.round(local.x)}px`;
    crosshair.isVisible = true;

    hover.timeText.text = formatDuration(time);
    hover.redText.text = `${activeTranslate("battleRecord.hpChartRed")}: ${Math.round(redHp)} / ${Math.round(activeTimeline.initialRedHp)} (${redPct}%)`;
    hover.blueText.text = `${activeTranslate("battleRecord.hpChartBlue")}: ${Math.round(blueHp)} / ${Math.round(activeTimeline.initialBlueHp)} (${bluePct}%)`;

    const nearWindow = Math.max(1.2, activeWindow.span * 0.025);
    const nearKill = activeWindow.killEvents.find((event) => Math.abs(event.time - time) <= nearWindow);
    if (nearKill) {
      hover.killText.text = activeTranslate("battleRecord.hpChartSunkEvent", { ship: shipDisplayName(nearKill, activeTranslate) });
      hover.killText.isVisible = true;
    } else {
      hover.killText.isVisible = false;
    }

    hover.box.left = `${Math.round(coordinates.x + 14)}px`;
    hover.box.top = `${Math.round(coordinates.y - 72)}px`;
    hover.box.isVisible = true;
  });

  plotWrap.onPointerOutObservable.add(hideTooltip);

  return {
    host,
    update(timeline, t) {
      activeTimeline = timeline;
      activeTranslate = t;
      hideTooltip();
      titleBlock.text = t("battleRecord.hpChartTitle");
      redLegend.label.text = t("battleRecord.hpChartRed");
      blueLegend.label.text = t("battleRecord.hpChartBlue");
      sunkLegend.label.text = t("battleRecord.hpChartSunk");

      if (!timeline || timeline.samples.length === 0) {
        activeWindow = null;
        host.isVisible = false;
        return;
      }
      activeWindow = computeChartWindow(timeline);
      host.isVisible = true;
      chartImage.source = renderChartDataUrl(timeline, activeWindow);
    },
    hideTooltip,
  };
}
