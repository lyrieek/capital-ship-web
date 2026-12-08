import { MeshBuilder, StandardMaterial, type Mesh, type Scene } from "@babylonjs/core";
import { Control, Rectangle, TextBlock } from "@babylonjs/gui";
import i18n from "i18next";
import "../i18n";
import { worldToScene } from "../babylon";
import { acquireGuiLayer } from "../babylon/gui";
import { hpColor } from "../ship/hud";
import type { Port } from "./port";

const PANEL_WIDTH = 118;
const PANEL_HEIGHT = 44;
const BAR_WIDTH = 98;
const HP_BAR_HEIGHT = 6;
const BUILD_BAR_HEIGHT = 5;
const FONT_FAMILY = "system-ui, -apple-system, 'Segoe UI', sans-serif";

export interface PortVisual {
  anchor: Mesh;
  sync(port: Port, hovered: boolean): void;
  dispose(): void;
}

export interface PortHudLayer {
  create(port: Port): PortVisual;
  setViewportWidth(width: number): void;
  dispose(): void;
}

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function createPortHudLayer(scene: Scene, designWidth: number): PortHudLayer {
  const layer = acquireGuiLayer(scene, "shipHud");
  const root = layer.adt;
  root.idealWidth = designWidth;

  const hitMaterial = new StandardMaterial("portHitboxMaterial", scene);
  hitMaterial.alpha = 0;
  hitMaterial.disableDepthWrite = true;

  const visuals: PortVisual[] = [];

  const create = (port: Port): PortVisual => {
    const anchor = MeshBuilder.CreateBox(`portHitbox_${port.id}`, { width: port.len, height: port.wid, depth: 46 }, scene);
    anchor.position.copyFrom(worldToScene(port.x, port.y, -20));
    anchor.rotation.z = -port.angle;
    anchor.material = hitMaterial;
    anchor.isPickable = true;
    anchor.metadata = { kind: "port", port };

    const panel = new Rectangle(`portHud_${port.id}`);
    panel.width = `${PANEL_WIDTH}px`;
    panel.height = `${PANEL_HEIGHT}px`;
    panel.cornerRadius = 6;
    panel.thickness = 1;
    panel.color = port.team === "red" ? "rgba(255,123,107,0.55)" : "rgba(124,196,255,0.55)";
    panel.background = "rgba(6, 16, 28, 0.84)";
    panel.isHitTestVisible = false;
    panel.isVisible = false;
    panel.zIndex = layer.zIndex;
    root.addControl(panel);
    panel.linkWithMesh(anchor);
    panel.linkOffsetYInPixels = -58;

    const label = new TextBlock(`portHudLabel_${port.id}`, "");
    label.fontFamily = FONT_FAMILY;
    label.fontSize = 11;
    label.fontWeight = "600";
    label.color = "#f2f8ff";
    label.width = `${PANEL_WIDTH - 8}px`;
    label.height = "15px";
    label.top = "4px";
    label.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    label.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    label.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    label.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    panel.addControl(label);

    const hpBar = new Rectangle(`portHudHpBar_${port.id}`);
    hpBar.width = `${BAR_WIDTH}px`;
    hpBar.height = `${HP_BAR_HEIGHT}px`;
    hpBar.cornerRadius = 2.5;
    hpBar.thickness = 0;
    hpBar.background = "rgba(2, 8, 14, 0.72)";
    hpBar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    hpBar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    hpBar.top = "21px";
    panel.addControl(hpBar);

    const hpFill = new Rectangle(`portHudHpFill_${port.id}`);
    hpFill.width = "100%";
    hpFill.height = "100%";
    hpFill.cornerRadius = 2.5;
    hpFill.thickness = 0;
    hpFill.background = hpColor(1);
    hpFill.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    hpFill.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    hpBar.addControl(hpFill);

    const buildBar = new Rectangle(`portHudBuildBar_${port.id}`);
    buildBar.width = `${BAR_WIDTH}px`;
    buildBar.height = `${BUILD_BAR_HEIGHT}px`;
    buildBar.cornerRadius = 2.5;
    buildBar.thickness = 0;
    buildBar.background = "rgba(2, 8, 14, 0.72)";
    buildBar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    buildBar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    buildBar.top = "31px";
    panel.addControl(buildBar);

    const buildFill = new Rectangle(`portHudBuildFill_${port.id}`);
    buildFill.width = "0%";
    buildFill.height = "100%";
    buildFill.cornerRadius = 2.5;
    buildFill.thickness = 0;
    buildFill.background = "#38bdf8";
    buildFill.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    buildFill.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    buildFill.isVisible = false;
    buildBar.addControl(buildFill);

    const sync = (current: Port, hovered: boolean) => {
      anchor.isPickable = current.alive;
      anchor.isVisible = current.alive;
      if (!hovered || !current.alive) {
        panel.isVisible = false;
        return;
      }

      const teamKey = current.team === "red" ? "portHud.red" : "portHud.blue";
      const teamName = i18n.t(teamKey);
      label.text = `${teamName} ${Math.ceil(current.hp)}/${current.maxHp}`;

      const hpRatio = clampRatio(current.hp / current.maxHp);
      hpFill.width = `${hpRatio * 100}%`;
      hpFill.background = hpColor(hpRatio);
      hpFill.isVisible = hpRatio > 0;

      const buildRatio = clampRatio(current.buildProgress);
      buildFill.width = `${buildRatio * 100}%`;
      buildFill.isVisible = buildRatio > 0;

      panel.isVisible = true;
    };

    const visual: PortVisual = {
      anchor,
      sync,
      dispose: () => {
        const idx = visuals.indexOf(visual);
        if (idx !== -1) visuals.splice(idx, 1);
        panel.dispose();
        anchor.dispose();
      },
    };
    visuals.push(visual);
    return visual;
  };

  return {
    create,
    setViewportWidth: (width: number) => {
      root.idealWidth = width;
    },
    dispose: () => {
      for (let i = visuals.length - 1; i >= 0; i -= 1) visuals[i].dispose();
      hitMaterial.dispose();
      layer.dispose();
    },
  };
}
