import { Matrix, Vector3, type Mesh, type Scene } from "@babylonjs/core";
import { Control, Rectangle, TextBlock } from "@babylonjs/gui";
import i18n from "i18next";
import "../i18n";
import { acquireGuiLayer } from "../babylon/gui";
import type { ActionDisplayState } from "./action/ActionMode";
import type { Ship } from "./ship";

const HUD_WIDTH = 104;
const HUD_HEIGHT = 32;
const BAR_WIDTH = 68;
const BAR_HEIGHT = 4;
const BUBBLE_HEIGHT = 18;
const BUBBLE_ANCHOR_WIDTH = 160;
const FONT_FAMILY = "system-ui, -apple-system, 'Segoe UI', sans-serif";
// 密集编队 HUD 避让阈值（ADT 像素）与最大额外抬升量
const OVERLAP_MIN_X = 76;
const OVERLAP_MIN_Y = 24;
const OVERLAP_MAX_PUSH = 34;

type ShipDisplayState = "dodge" | ActionDisplayState;

const STATE_KEYS: Record<ShipDisplayState, string> = {
  dodge: "shipHud.state.dodge",
  retreat: "shipHud.state.retreat",
  wait: "shipHud.state.wait",
  hold: "shipHud.state.hold",
  engage: "shipHud.state.engage",
  approach: "shipHud.state.approach",
  loop: "shipHud.state.loop",
  search: "shipHud.state.search",
  shore: "shipHud.state.shore",
};

const STATE_COLORS: Record<ShipDisplayState, string> = {
  dodge: "#fcd34d",
  retreat: "#fda4af",
  wait: "#cbd5e1",
  hold: "#5eead4",
  engage: "#7dd3fc",
  approach: "#bae6fd",
  loop: "#c7d2fe",
  search: "#f1f5f9",
  shore: "#fdba74",
};

function resolveDisplayState(ship: Ship): ShipDisplayState | null {
  // 手动航行指令不显示状态气泡
  if (ship.order !== null) return null;
  if (ship.state === "dodge") return "dodge";
  return ship.actionMode.getDisplayState();
}

export interface ShipDisplayStateInfo {
  text: string;
  color: string;
}

export function getShipDisplayStateInfo(ship: Ship): ShipDisplayStateInfo | null {
  const state = resolveDisplayState(ship);
  if (!state) return null;
  return {
    text: i18n.t(STATE_KEYS[state]),
    color: STATE_COLORS[state],
  };
}

const STATE_DISPLAY_SECONDS = 3;
const STATE_FADE_SECONDS = 0.6;
const BUBBLE_ALPHA = 0.9;

// TODO(调试HUD): 显示行动模式阶段（search/approach/engage/loop）、环绕圈、
// 期望航向、当前速度倍率、转向疲劳、卡位计时、鱼雷齐射队列，
// 以及贴边状态（平行航向 / 到边界距离 / 索敌权重），方便调参与观察 AI 决策。

export interface ShipHud {
  setVisible(visible: boolean): void;
  sync(ship: Ship, pinStateBubble?: boolean): void;
  dispose(): void;
}

export interface ShipHudLayer {
  create(ship: Ship, mesh: Mesh, shipSize: number): ShipHud;
  /** 视口宽度变化后更新设计宽度，保持 HUD 的屏幕像素尺寸稳定 */
  setViewportWidth(width: number): void;
  dispose(): void;
}

interface ShipHudImpl extends ShipHud {
  refreshLabels(): void;
  mesh: Mesh;
  panel: Rectangle;
  stateAnchor: Rectangle;
  basePanelOffsetY: number;
  baseBubbleOffsetY: number;
  overlapOffsetY: number;
}

interface HudControls {
  panel: Rectangle;
  nameLabel: TextBlock;
  bar: Rectangle;
  ghost: Rectangle;
  fill: Rectangle;
  stateAnchor: Rectangle;
  stateBubble: Rectangle;
  stateText: TextBlock;
}

export function hpColor(ratio: number): string {
  if (ratio > 0.55) return "#34d399";
  if (ratio > 0.25) return "#fbbf24";
  return "#f87171";
}

/** 战场舰船血条阵营配色：红方朱红系、蓝方天青系，一眼区分敌我且保留残血警示 */
export function teamHpColor(team: "red" | "blue", ratio: number): string {
  if (team === "red") {
    if (ratio > 0.4) return "#f05a5a";
    if (ratio > 0.2) return "#fb923c";
    return "#ff3b3b";
  }
  if (ratio > 0.4) return "#38bdf8";
  if (ratio > 0.2) return "#fbbf24";
  return "#f87171";
}

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function makeText(name: string, fontSize: number, fontWeight: string, color: string): TextBlock {
  const block = new TextBlock(name, "");
  block.fontFamily = FONT_FAMILY;
  block.fontSize = fontSize;
  block.fontWeight = fontWeight;
  block.color = color;
  return block;
}

function createPanel(ship: Ship): Rectangle {
  const panel = new Rectangle(`shipHud_${ship.name}`);
  panel.width = `${HUD_WIDTH}px`;
  panel.height = `${HUD_HEIGHT}px`;
  panel.thickness = 0;
  panel.isHitTestVisible = false;
  return panel;
}

function createNameLabel(ship: Ship): TextBlock {
  const color = ship.team === "red" ? "#fff4f2" : "#eef8ff";
  const label = makeText(`shipHudName_${ship.name}`, 12.5, "600", color);
  label.width = `${HUD_WIDTH}px`;
  label.height = "15px";
  label.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  label.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  label.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  label.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  label.outlineWidth = 2;
  label.outlineColor = "rgba(3,10,18,0.82)";
  return label;
}

function createBar(ship: Ship): { bar: Rectangle; ghost: Rectangle; fill: Rectangle } {
  const bar = new Rectangle(`shipHudBar_${ship.name}`);
  bar.width = `${BAR_WIDTH}px`;
  bar.height = `${BAR_HEIGHT}px`;
  bar.cornerRadius = 2;
  bar.thickness = 1;
  bar.color = "rgba(2,8,14,0.68)";
  bar.background = "rgba(2,8,14,0.52)";
  bar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  bar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  bar.top = "17px";

  const ghost = new Rectangle(`shipHudGhost_${ship.name}`);
  ghost.width = "100%";
  ghost.height = "100%";
  ghost.cornerRadius = 1.5;
  ghost.thickness = 0;
  ghost.background = "rgba(255,255,255,0.65)";
  ghost.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  ghost.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  ghost.isVisible = false;
  bar.addControl(ghost);

  const fill = new Rectangle(`shipHudFill_${ship.name}`);
  fill.width = "100%";
  fill.height = "100%";
  fill.cornerRadius = 1.5;
  fill.thickness = 0;
  fill.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  fill.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  bar.addControl(fill);

  return { bar, ghost, fill };
}

function estimateNameHalfWidth(name: string): number {
  let width = 0;
  for (const ch of name) {
    width += (ch.codePointAt(0) ?? 0) > 127 ? 13 : 7.5;
  }
  return width / 2;
}

function createStateBubble(ship: Ship): { anchor: Rectangle; bubble: Rectangle; text: TextBlock } {
  // 外层透明锚点：固定宽度并 linkWithMesh，气泡在其内部左对齐；
  // 这样状态文本在 2 字 / 3 字 / 英文之间切换变宽时，气泡左边缘保持不动、只向右伸展，不会压住左侧舰船名。
  const anchor = new Rectangle(`shipStateBubbleAnchor_${ship.name}`);
  anchor.width = `${BUBBLE_ANCHOR_WIDTH}px`;
  anchor.height = `${BUBBLE_HEIGHT}px`;
  anchor.thickness = 0;
  anchor.isVisible = false;
  anchor.isHitTestVisible = false;
  anchor.clipChildren = false;

  const bubble = new Rectangle(`shipStateBubble_${ship.name}`);
  // 宽度交给子文字测量（adaptWidthToChildren），左右留白设在子文字上才能真正撑开气泡背景；
  // 若设在 bubble 上，Babylon GUI 会将其当作外边距扣减，导致文字贴边甚至被圆角裁切。
  bubble.height = `${BUBBLE_HEIGHT}px`;
  bubble.adaptWidthToChildren = true;
  bubble.cornerRadius = BUBBLE_HEIGHT / 2;
  bubble.thickness = 1;
  bubble.color = "rgba(148,197,235,0.38)";
  bubble.background = "rgba(6,16,28,0.78)";
  bubble.alpha = 0;
  bubble.isHitTestVisible = false;
  bubble.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  bubble.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  anchor.addControl(bubble);

  const text = new TextBlock(`shipStateText_${ship.name}`, "");
  text.fontFamily = FONT_FAMILY;
  text.fontSize = "11px";
  text.fontWeight = "600";
  text.color = "#f2f8ff";
  text.outlineWidth = 1.5;
  text.outlineColor = "rgba(2,8,16,0.75)";
  text.paddingLeft = "7px";
  text.paddingRight = "7px";
  // 不换行：resizeToFit 才能量出准确的文字宽度，气泡再由 adaptWidthToChildren 按文字+留白自动撑开
  text.textWrapping = false;
  text.resizeToFit = true;
  text.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  text.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  text.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  text.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  bubble.addControl(text);

  return { anchor, bubble, text };
}

function resolveShipDisplayName(ship: Ship): string {
  const key = ship.nameKey;
  if (!key) return ship.name;
  const label = i18n.t(key);
  return label && label !== key ? label : ship.name;
}

function createHudControls(ship: Ship): HudControls {
  const panel = createPanel(ship);

  const nameLabel = createNameLabel(ship);
  panel.addControl(nameLabel);

  const { bar, ghost, fill } = createBar(ship);
  panel.addControl(bar);

  const { anchor: stateAnchor, bubble: stateBubble, text: stateText } = createStateBubble(ship);
  // stateAnchor 不作为 panel 子控件，改为独立 linkWithMesh，避免和面板顶部的 nameLabel 重叠
  return { panel, nameLabel, bar, ghost, fill, stateAnchor, stateBubble, stateText };
}

// oxlint-disable-next-line max-lines-per-function
export function createShipHudLayer(scene: Scene, designWidth: number): ShipHudLayer {
  const layer = acquireGuiLayer(scene, "shipHud");
  // linkWithMesh 要求控件直接挂在 AdvancedDynamicTexture 根容器下；层级通过 zIndex 与其他层区分
  const root = layer.adt;
  root.idealWidth = designWidth;

  const huds: ShipHudImpl[] = [];
  const identityMatrix = Matrix.Identity();

  // 每帧轻量级屏幕空间 HUD 防遮挡：密集编队时将重叠的上方标签平滑上推，减少压船体/叠字
  const overlapObserver = scene.onBeforeRenderObservable.add(() => {
    if (huds.length < 2) return;
    const camera = scene.activeCamera;
    if (!camera) return;
    const engine = scene.getEngine();
    const renderW = engine.getRenderWidth();
    const renderH = engine.getRenderHeight();
    if (renderW <= 0 || renderH <= 0) return;

    const viewport = camera.viewport.toGlobal(renderW, renderH);
    const transform = scene.getTransformMatrix();
    const scale = root.idealWidth > 0 ? root.idealWidth / renderW : 1;

    const projected: { hud: ShipHudImpl; x: number; y: number }[] = [];
    for (const hud of huds) {
      if (!hud.panel.isVisible) continue;
      const p = Vector3.Project(hud.mesh.getAbsolutePosition(), identityMatrix, transform, viewport);
      projected.push({
        hud,
        x: p.x * scale,
        y: p.y * scale + hud.basePanelOffsetY,
      });
    }
    if (projected.length < 2) return;

    // 按屏幕从下到上排序（y 越大越靠下）：靠下的保持贴近船体，靠上的在重叠时向上避让
    projected.sort((a, b) => b.y - a.y);
    const placedY: number[] = [];
    for (let i = 0; i < projected.length; i++) {
      const cur = projected[i];
      let targetY = cur.y;
      for (let j = 0; j < i; j++) {
        const other = projected[j];
        if (Math.abs(cur.x - other.x) < OVERLAP_MIN_X) {
          const otherY = placedY[j];
          if (otherY - targetY < OVERLAP_MIN_Y && targetY <= otherY + 6) {
            targetY = otherY - OVERLAP_MIN_Y;
          }
        }
      }
      const desiredOffset = Math.max(-OVERLAP_MAX_PUSH, Math.min(0, targetY - cur.y));
      placedY.push(cur.y + desiredOffset);
      // 平滑逼近目标偏移，避免编队交叉时标签跳动
      cur.hud.overlapOffsetY += (desiredOffset - cur.hud.overlapOffsetY) * 0.22;
      if (Math.abs(cur.hud.overlapOffsetY) < 0.25) cur.hud.overlapOffsetY = 0;
      cur.hud.panel.linkOffsetYInPixels = cur.hud.basePanelOffsetY + cur.hud.overlapOffsetY;
      cur.hud.stateAnchor.linkOffsetYInPixels = cur.hud.baseBubbleOffsetY + cur.hud.overlapOffsetY;
    }
  });

  const refreshAll = () => {
    for (const hud of huds) hud.refreshLabels();
  };
  i18n.on("languageChanged", refreshAll);

  const create = (ship: Ship, mesh: Mesh, shipSize: number): ShipHud => {
    const { panel, nameLabel, bar, ghost, fill, stateAnchor, stateBubble, stateText } = createHudControls(ship);

    const basePanelOffsetY = -(ship.wid / 2 + 24) * shipSize;
    const baseBubbleOffsetY = -(ship.wid / 2 + 34) * shipSize;

    panel.zIndex = layer.zIndex;
    panel.scaleX = shipSize;
    panel.scaleY = shipSize;
    root.addControl(panel);
    panel.linkWithMesh(mesh);
    panel.linkOffsetYInPixels = basePanelOffsetY;

    stateAnchor.zIndex = layer.zIndex;
    stateAnchor.scaleX = shipSize;
    stateAnchor.scaleY = shipSize;
    root.addControl(stateAnchor);
    stateAnchor.linkWithMesh(mesh);
    // 定位到舰船名右侧并与其垂直居中对齐，随舰船名长度留出间距，避免重叠
    stateAnchor.linkOffsetYInPixels = baseBubbleOffsetY;

    let lastState: ShipDisplayState | null = resolveDisplayState(ship);

    const refreshLabels = () => {
      const name = resolveShipDisplayName(ship);
      nameLabel.text = name;
      const anchorLeft = Math.max(ship.wid / 2 + 6, estimateNameHalfWidth(name) + 6);
      stateAnchor.linkOffsetXInPixels = (anchorLeft + BUBBLE_ANCHOR_WIDTH / 2) * shipSize;

      const state = lastState;
      if (state === null) {
        stateText.text = "";
        stateAnchor.isVisible = false;
        return;
      }
      stateText.text = i18n.t(STATE_KEYS[state]);
      stateText.color = STATE_COLORS[state];
      stateBubble.color = STATE_COLORS[state];
      stateAnchor.isVisible = true;
    };

    let stateShowTimer = 0;
    let stateFading = false;

    const applyRatio = (value: number) => {
      fill.width = `${value * 100}%`;
      fill.background = teamHpColor(ship.team, value);
      fill.isVisible = value > 0;
    };

    let ratio = clampRatio(ship.hp / ship.maxHp);
    let ghostRatio = ratio;
    let ghostShown = ratio;
    let lastPulse = 1;
    let lastBarAlpha = 1;
    let lastFrame = performance.now();
    let lastHp = ship.hp;

    applyRatio(ratio);
    refreshLabels();

    const setVisible = (visible: boolean) => {
      panel.isVisible = visible;
      if (!visible) {
        stateAnchor.isVisible = false;
      }
    };

    const sync = (current: Ship, pinStateBubble = false) => {
      const now = performance.now();
      const dt = Math.min((now - lastFrame) / 1000, 0.05);
      lastFrame = now;

      if (current.hp !== lastHp) {
        lastHp = current.hp;
        ratio = clampRatio(current.hp / current.maxHp);
        if (ghostRatio < ratio) ghostRatio = ratio;
        applyRatio(ratio);
      }

      // 满血且非选中/悬停时略微淡化血条，避免满屏满血条抢过船体本身的视觉焦点
      const targetBarAlpha = ratio >= 0.999 && !pinStateBubble ? 0.72 : 1;
      if (Math.abs(targetBarAlpha - lastBarAlpha) > 0.01) {
        lastBarAlpha = targetBarAlpha;
        bar.alpha = targetBarAlpha;
      }

      const nextState = resolveDisplayState(current);
      if (nextState !== lastState) {
        lastState = nextState;
        refreshLabels();
        stateShowTimer = 0;
        stateFading = false;
      }

      if (nextState === null) {
        stateAnchor.isVisible = false;
        stateBubble.alpha = 0;
        stateText.alpha = 0;
      } else if (pinStateBubble) {
        // 单选或悬停时持续显示；取消选中/离开悬停后再开始 3 秒计时并淡出
        stateShowTimer = 0;
        stateFading = false;
        stateAnchor.isVisible = true;
        stateBubble.alpha = BUBBLE_ALPHA;
        stateText.alpha = BUBBLE_ALPHA;
      } else {
        stateShowTimer += dt;

        if (!stateFading && stateShowTimer >= STATE_DISPLAY_SECONDS) {
          stateFading = true;
        }

        if (stateFading) {
          const fadeProgress = (stateShowTimer - STATE_DISPLAY_SECONDS) / STATE_FADE_SECONDS;
          const newAlpha = Math.max(0, BUBBLE_ALPHA * (1 - fadeProgress));
          stateBubble.alpha = newAlpha;
          stateText.alpha = newAlpha;

          if (newAlpha <= 0) {
            stateAnchor.isVisible = false;
          }
        } else {
          stateAnchor.isVisible = true;
          stateBubble.alpha = BUBBLE_ALPHA;
          stateText.alpha = BUBBLE_ALPHA;
        }
      }

      ghostRatio = ghostRatio > ratio ? Math.max(ratio, ghostRatio - dt * 1.1) : ratio;
      if (Math.abs(ghostRatio - ghostShown) > 0.002) {
        ghostShown = ghostRatio;
        ghost.width = `${ghostShown * 100}%`;
        ghost.isVisible = ghostShown > ratio + 0.002;
      }

      if (ratio > 0 && ratio < 0.25) {
        const pulse = 0.72 + 0.28 * (0.5 + 0.5 * Math.sin(now / 125));
        if (Math.abs(pulse - lastPulse) > 0.03) {
          lastPulse = pulse;
          fill.alpha = pulse;
        }
      } else if (lastPulse !== 1) {
        lastPulse = 1;
        fill.alpha = 1;
      }

      if (!current.alive) {
        stateAnchor.isVisible = false;
      }

      panel.isVisible = current.alive;
    };

    const impl: ShipHudImpl = {
      setVisible,
      sync,
      refreshLabels,
      mesh,
      panel,
      stateAnchor,
      basePanelOffsetY,
      baseBubbleOffsetY,
      overlapOffsetY: 0,
      dispose: () => {
        const index = huds.indexOf(impl);
        if (index !== -1) huds.splice(index, 1);
        panel.dispose();
        stateAnchor.dispose();
      },
    };
    huds.push(impl);
    return impl;
  };

  return {
    create,
    setViewportWidth: (width: number) => {
      root.idealWidth = width;
    },
    dispose: () => {
      scene.onBeforeRenderObservable.remove(overlapObserver);
      i18n.off("languageChanged", refreshAll);
      for (let index = huds.length - 1; index >= 0; index -= 1) huds[index].dispose();
      layer.dispose();
    },
  };
}
