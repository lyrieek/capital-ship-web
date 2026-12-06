import type { Observer, Scene } from "@babylonjs/core";
import type { Control, Rectangle } from "@babylonjs/gui";

const BACKDROP_DURATION_MS = 520;
const DROP_DELAY_MS = 110;
const DROP_DURATION_MS = 640;
const ROW_STAGGER_START_MS = DROP_DELAY_MS + 300;
const ROW_STAGGER_STEP_MS = 38;
const ROW_FADE_DURATION_MS = 220;
const CHART_DELAY_MS = DROP_DELAY_MS + 380;
const CHART_FADE_DURATION_MS = 260;
const FOOTER_DELAY_MS = DROP_DELAY_MS + 440;
const FOOTER_FADE_DURATION_MS = 240;

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function easeOutCubic(t: number): number {
  const inv = 1 - clamp01(t);
  return 1 - inv * inv * inv;
}

function smoothstep(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

/**
 * 面板从上方掉落的物理缓动曲线：
 * 重力感加速下落 -> 微微过冲 -> 轻阻尼回弹 -> 稳稳落定在中心。
 */
function easeDropSettle(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  if (t < 0.62) {
    const u = t / 0.62;
    const accel = u * u * (2.2 - 1.2 * u);
    return accel * 1.032;
  }
  if (t < 0.84) {
    const u = (t - 0.62) / 0.22;
    return 1.032 - 0.044 * smoothstep(u);
  }
  const u = (t - 0.84) / 0.16;
  return 0.988 + 0.012 * smoothstep(u);
}

export interface BattleResultAnimTargets {
  backdrop: Rectangle;
  panel: Rectangle;
  chart?: Control;
  footer: Control;
  getRows: () => readonly Control[];
}

export interface BattleResultAnimator {
  start(): void;
  stop(): void;
  finishImmediately(): void;
}

/**
 * 结算面板入场动画控制器：
 * - 背景遮罩逐渐变暗
 * - 结算面板从画布上方掉落并轻弹落定
 * - 表格行与底部按钮错峰淡入
 * 动画使用 performance.now() 真实时间驱动，不受 2x 游戏倍速影响。
 */
export function createBattleResultAnimator(scene: Scene, targets: BattleResultAnimTargets): BattleResultAnimator {
  let observer: Observer<Scene> | null = null;
  let startTime = 0;
  let startTop = -620;

  const detach = () => {
    if (observer) {
      scene.onBeforeRenderObservable.remove(observer);
      observer = null;
    }
  };

  const applyFinalState = () => {
    targets.backdrop.alpha = 1;
    targets.panel.alpha = 1;
    targets.panel.top = "0px";
    targets.panel.scaleX = 1;
    targets.panel.scaleY = 1;
    if (targets.chart) targets.chart.alpha = 1;
    targets.footer.alpha = 1;
    for (const row of targets.getRows()) row.alpha = 1;
  };

  const step = () => {
    const elapsed = performance.now() - startTime;

    // 1. 背景逐渐变暗
    const bgProgress = easeOutCubic(elapsed / BACKDROP_DURATION_MS);
    targets.backdrop.alpha = bgProgress;

    // 2. 面板从上方掉落 + 淡入 + 轻微展开
    const dropElapsed = Math.max(0, elapsed - DROP_DELAY_MS);
    const dropRatio = clamp01(dropElapsed / DROP_DURATION_MS);
    const settled = easeDropSettle(dropRatio);
    const currentTop = startTop * (1 - settled);
    targets.panel.top = `${currentTop.toFixed(1)}px`;
    targets.panel.alpha = easeOutCubic(dropRatio / 0.38);

    const scale = 0.95 + 0.05 * easeOutCubic(dropRatio / 0.72);
    targets.panel.scaleX = scale;
    targets.panel.scaleY = scale;

    // 3. 表格行错峰淡入
    const rows = targets.getRows();
    rows.forEach((row, index) => {
      const rowElapsed = elapsed - (ROW_STAGGER_START_MS + index * ROW_STAGGER_STEP_MS);
      row.alpha = easeOutCubic(rowElapsed / ROW_FADE_DURATION_MS);
    });

    // 4. 血量折线图与底部操作区淡入
    if (targets.chart) {
      const chartElapsed = elapsed - CHART_DELAY_MS;
      targets.chart.alpha = easeOutCubic(chartElapsed / CHART_FADE_DURATION_MS);
    }
    const footerElapsed = elapsed - FOOTER_DELAY_MS;
    targets.footer.alpha = easeOutCubic(footerElapsed / FOOTER_FADE_DURATION_MS);

    const lastRowEnd = rows.length > 0 ? ROW_STAGGER_START_MS + (rows.length - 1) * ROW_STAGGER_STEP_MS + ROW_FADE_DURATION_MS : 0;
    const totalDuration = Math.max(
      BACKDROP_DURATION_MS,
      DROP_DELAY_MS + DROP_DURATION_MS,
      CHART_DELAY_MS + CHART_FADE_DURATION_MS,
      FOOTER_DELAY_MS + FOOTER_FADE_DURATION_MS,
      lastRowEnd,
    );
    if (elapsed >= totalDuration) {
      applyFinalState();
      detach();
    }
  };

  return {
    start() {
      detach();
      const renderHeight = scene.getEngine().getRenderHeight(true);
      startTop = -Math.max(580, Math.round(renderHeight * 0.66));
      startTime = performance.now();

      targets.backdrop.alpha = 0;
      targets.panel.alpha = 0;
      targets.panel.top = `${startTop}px`;
      targets.panel.scaleX = 0.95;
      targets.panel.scaleY = 0.95;
      if (targets.chart) targets.chart.alpha = 0;
      targets.footer.alpha = 0;
      for (const row of targets.getRows()) row.alpha = 0;

      observer = scene.onBeforeRenderObservable.add(step);
    },
    stop() {
      detach();
    },
    finishImmediately() {
      detach();
      applyFinalState();
    },
  };
}
