// E 模式（舰船视角）左下角状态面板：纯 Babylon GUI Rectangle，
// 集中展示当前跟随舰船的名称、状态气泡文本、血量、航速与主炮冷却时间。
import { Control, Rectangle, TextBlock } from "@babylonjs/gui";
import i18n from "i18next";
import "../i18n";
import { getShipDisplayStateInfo, hpColor } from "./hud";
import type { Ship } from "./ship";

const FONT_FAMILY = "system-ui, -apple-system, 'Segoe UI', sans-serif";
const PANEL_WIDTH = 276;
const PANEL_HEIGHT = 118;
const INNER_WIDTH = 248;
const PAD_X = 14;
const READY_EPSILON = 0.05;

function resolveMainGunCooldown(ship: Ship): number {
  const cds = ship.turretCDs;
  if (!cds || cds.length === 0) return 0;
  const activeIdx = ship.gunMode === "aftOnly" ? cds.length - 1 : 0;
  const primary = Math.max(0, cds[activeIdx] ?? 0);
  if (primary > READY_EPSILON) return primary;
  let maxCd = 0;
  for (const cd of cds) {
    if (cd > maxCd) maxCd = cd;
  }
  return maxCd;
}

export interface ShipViewHud {
  root: Rectangle;
  sync(ship: Ship | null): void;
  refreshLabels(): void;
}

function makeText(name: string, fontSize: number, fontWeight: string, color: string): TextBlock {
  const block = new TextBlock(name, "");
  block.fontFamily = FONT_FAMILY;
  block.fontSize = fontSize;
  block.fontWeight = fontWeight;
  block.color = color;
  block.isHitTestVisible = false;
  block.isPointerBlocker = false;
  return block;
}

function placeTopLeft(control: Control, left: number, top: number, width: number | string, height: number): void {
  control.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  control.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  control.left = `${left}px`;
  control.top = `${top}px`;
  control.width = typeof width === "number" ? `${width}px` : width;
  control.height = `${height}px`;
}

function createHeader(panel: Rectangle): {
  teamDot: Rectangle;
  nameText: TextBlock;
  stateBadge: Rectangle;
  stateText: TextBlock;
} {
  const teamDot = new Rectangle("shipViewHudDot");
  placeTopLeft(teamDot, PAD_X, 15, 8, 8);
  teamDot.cornerRadius = 4;
  teamDot.thickness = 0;
  teamDot.background = "#7cc4ff";
  teamDot.isHitTestVisible = false;
  panel.addControl(teamDot);

  const nameText = makeText("shipViewHudName", 14, "600", "#f2f8ff");
  placeTopLeft(nameText, PAD_X + 14, 9, 160, 20);
  nameText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  nameText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  panel.addControl(nameText);

  const stateBadge = new Rectangle("shipViewHudStateBadge");
  stateBadge.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  stateBadge.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  stateBadge.left = `-${PAD_X}px`;
  stateBadge.top = "9px";
  stateBadge.height = "20px";
  stateBadge.adaptWidthToChildren = true;
  stateBadge.cornerRadius = 6;
  stateBadge.thickness = 1;
  stateBadge.background = "rgba(5, 16, 28, 0.85)";
  stateBadge.color = "#38bdf8";
  stateBadge.isHitTestVisible = false;
  panel.addControl(stateBadge);

  const stateText = makeText("shipViewHudStateText", 11, "600", "#38bdf8");
  stateText.resizeToFit = true;
  stateText.paddingLeft = "7px";
  stateText.paddingRight = "7px";
  stateText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  stateBadge.addControl(stateText);

  return { teamDot, nameText, stateBadge, stateText };
}

function createHpSection(panel: Rectangle): {
  hpLabel: TextBlock;
  hpValue: TextBlock;
  hpFill: Rectangle;
} {
  const hpLabel = makeText("shipViewHudHpLabel", 11, "500", "rgba(180,215,245,0.75)");
  placeTopLeft(hpLabel, PAD_X, 37, 80, 16);
  hpLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  panel.addControl(hpLabel);

  const hpValue = makeText("shipViewHudHpValue", 12, "600", "#f2f8ff");
  hpValue.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  hpValue.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  hpValue.left = `-${PAD_X}px`;
  hpValue.top = "36px";
  hpValue.width = "120px";
  hpValue.height = "16px";
  hpValue.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  panel.addControl(hpValue);

  const bar = new Rectangle("shipViewHudHpBar");
  placeTopLeft(bar, PAD_X, 56, INNER_WIDTH, 7);
  bar.cornerRadius = 3.5;
  bar.thickness = 0;
  bar.background = "rgba(2, 8, 14, 0.58)";
  bar.isHitTestVisible = false;
  panel.addControl(bar);

  const hpFill = new Rectangle("shipViewHudHpFill");
  hpFill.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpFill.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  hpFill.width = "100%";
  hpFill.height = "100%";
  hpFill.cornerRadius = 3.5;
  hpFill.thickness = 0;
  hpFill.background = "#34d399";
  hpFill.isHitTestVisible = false;
  bar.addControl(hpFill);

  return { hpLabel, hpValue, hpFill };
}

function createStatsSection(panel: Rectangle): {
  speedLabel: TextBlock;
  speedValue: TextBlock;
  torpCdLabel: TextBlock;
  torpCdValue: TextBlock;
  gunCdLabel: TextBlock;
  gunCdValue: TextBlock;
} {
  const divider = new Rectangle("shipViewHudDivider");
  placeTopLeft(divider, PAD_X, 71, INNER_WIDTH, 1);
  divider.thickness = 0;
  divider.background = "rgba(124, 196, 255, 0.16)";
  divider.isHitTestVisible = false;
  panel.addControl(divider);

  const speedLabel = makeText("shipViewHudSpeedLabel", 11, "500", "rgba(180,215,245,0.72)");
  placeTopLeft(speedLabel, PAD_X, 77, 68, 15);
  speedLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  panel.addControl(speedLabel);

  const speedValue = makeText("shipViewHudSpeedValue", 13, "600", "#e2f1ff");
  placeTopLeft(speedValue, PAD_X, 94, 68, 18);
  speedValue.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  panel.addControl(speedValue);

  const torpCdLabel = makeText("shipViewHudTorpCdLabel", 11, "500", "rgba(180,215,245,0.72)");
  placeTopLeft(torpCdLabel, PAD_X + 78, 77, 82, 15);
  torpCdLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  panel.addControl(torpCdLabel);

  const torpCdValue = makeText("shipViewHudTorpCdValue", 13, "600", "#34d399");
  placeTopLeft(torpCdValue, PAD_X + 78, 94, 82, 18);
  torpCdValue.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  panel.addControl(torpCdValue);

  const gunCdLabel = makeText("shipViewHudGunCdLabel", 11, "500", "rgba(180,215,245,0.72)");
  placeTopLeft(gunCdLabel, PAD_X + 166, 77, 82, 15);
  gunCdLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  panel.addControl(gunCdLabel);

  const gunCdValue = makeText("shipViewHudGunCdValue", 13, "600", "#34d399");
  placeTopLeft(gunCdValue, PAD_X + 166, 94, 82, 18);
  gunCdValue.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  panel.addControl(gunCdValue);

  return { speedLabel, speedValue, torpCdLabel, torpCdValue, gunCdLabel, gunCdValue };
}

export function createShipViewHud(): ShipViewHud {
  const panel = new Rectangle("shipViewHudPanel");
  panel.width = `${PANEL_WIDTH}px`;
  panel.height = `${PANEL_HEIGHT}px`;
  panel.cornerRadius = 10;
  panel.thickness = 1;
  panel.background = "rgba(8, 22, 36, 0.78)";
  panel.color = "rgba(124, 196, 255, 0.36)";
  panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  panel.left = "22px";
  panel.top = "-44px";
  panel.isHitTestVisible = false;
  panel.isPointerBlocker = false;
  panel.isVisible = false;

  const { teamDot, nameText, stateBadge, stateText } = createHeader(panel);
  const { hpLabel, hpValue, hpFill } = createHpSection(panel);
  const { speedLabel, speedValue, torpCdLabel, torpCdValue, gunCdLabel, gunCdValue } = createStatsSection(panel);

  const refreshLabels = () => {
    hpLabel.text = i18n.t("shipHud.panel.hp");
    speedLabel.text = i18n.t("shipHud.panel.speed");
    torpCdLabel.text = i18n.t("shipHud.panel.torpCd");
    gunCdLabel.text = i18n.t("shipHud.panel.gunCd");
  };
  refreshLabels();

  let lastName = "";
  let lastTeam = "";
  let lastStateText = "";
  let lastStateColor = "";
  let lastHpText = "";
  let lastHpPct = -1;
  let lastHpColor = "";
  let lastSpeedText = "";
  let lastTorpCdText = "";
  let lastTorpCdColor = "";
  let lastGunCdText = "";
  let lastGunCdColor = "";

  return {
    root: panel,
    refreshLabels,
    sync(ship: Ship | null) {
      if (!ship || !ship.alive) {
        if (panel.isVisible) panel.isVisible = false;
        return;
      }
      if (!panel.isVisible) panel.isVisible = true;

      const name = ship.nameKey ? i18n.t(ship.nameKey) : ship.name;
      if (name !== lastName) {
        lastName = name;
        nameText.text = name;
      }
      if (ship.team !== lastTeam) {
        lastTeam = ship.team;
        teamDot.background = ship.team === "red" ? "#ff7b6b" : "#7cc4ff";
      }

      const stateInfo = getShipDisplayStateInfo(ship) ?? {
        text: i18n.t("shipHud.state.manual"),
        color: "#4ade80",
      };
      if (stateInfo.text !== lastStateText) {
        lastStateText = stateInfo.text;
        stateText.text = stateInfo.text;
      }
      if (stateInfo.color !== lastStateColor) {
        lastStateColor = stateInfo.color;
        stateText.color = stateInfo.color;
        stateBadge.color = stateInfo.color;
      }

      const curHp = Math.max(0, Math.ceil(ship.hp));
      const maxHp = Math.max(1, Math.round(ship.maxHp));
      const hpText = `${curHp} / ${maxHp}`;
      if (hpText !== lastHpText) {
        lastHpText = hpText;
        hpValue.text = hpText;
      }
      const ratio = Math.min(1, Math.max(0, ship.hp / maxHp));
      const hpPct = Math.round(ratio * 100);
      if (hpPct !== lastHpPct) {
        lastHpPct = hpPct;
        hpFill.width = `${hpPct}%`;
      }
      const color = hpColor(ratio);
      if (color !== lastHpColor) {
        lastHpColor = color;
        hpFill.background = color;
      }

      const speedText = Math.hypot(ship.vx, ship.vy).toFixed(1);
      if (speedText !== lastSpeedText) {
        lastSpeedText = speedText;
        speedValue.text = speedText;
      }

      const hasTorpedo = ship.torpedoSalvoMax > 0;
      const torpCd = Math.max(0, ship.torpCD);
      const torpReady = torpCd <= READY_EPSILON;
      const torpCdText = hasTorpedo ? (torpReady ? i18n.t("shipHud.panel.ready") : `${torpCd.toFixed(1)}s`) : "—";
      const torpCdColor = hasTorpedo ? (torpReady ? "#34d399" : "#fbbf24") : "#94a3b8";
      if (torpCdText !== lastTorpCdText) {
        lastTorpCdText = torpCdText;
        torpCdValue.text = torpCdText;
      }
      if (torpCdColor !== lastTorpCdColor) {
        lastTorpCdColor = torpCdColor;
        torpCdValue.color = torpCdColor;
      }

      const gunCd = resolveMainGunCooldown(ship);
      const ready = gunCd <= READY_EPSILON;
      const gunCdText = ready ? i18n.t("shipHud.panel.ready") : `${gunCd.toFixed(1)}s`;
      const gunCdColor = ready ? "#34d399" : "#fbbf24";
      if (gunCdText !== lastGunCdText) {
        lastGunCdText = gunCdText;
        gunCdValue.text = gunCdText;
      }
      if (gunCdColor !== lastGunCdColor) {
        lastGunCdColor = gunCdColor;
        gunCdValue.color = gunCdColor;
      }
    },
  };
}
