// E 模式瞄准镜：跟随鼠标的 Babylon GUI 准星。
// 外圈随炮塔收敛度从大变小；颜色表示状态：射界外 / 转向中 / 装填中 / 可开火。
import type { Scene } from "@babylonjs/core";
import { Container, Control, Ellipse, Rectangle } from "@babylonjs/gui";
import { getManualAimState } from "../game/manual-aim";

const SIZE = 84;
const COLOR_OUT_OF_ARC = "#f87171";
const COLOR_TURNING = "#bfe6ff";
const COLOR_RELOADING = "#fbbf24";
const COLOR_READY = "#34d399";

export interface AimReticle {
  root: Container;
  update(scene: Scene): void;
}

function makeTick(name: string, w: number, h: number, hAlign: number, vAlign: number): Rectangle {
  const tick = new Rectangle(name);
  tick.width = `${w}px`;
  tick.height = `${h}px`;
  tick.thickness = 0;
  tick.horizontalAlignment = hAlign;
  tick.verticalAlignment = vAlign;
  tick.isHitTestVisible = false;
  return tick;
}

export function createAimReticle(): AimReticle {
  const root = new Container("aimReticle");
  root.width = `${SIZE}px`;
  root.height = `${SIZE}px`;
  root.isHitTestVisible = false;
  root.isPointerBlocker = false;
  root.isVisible = false;

  const ring = new Ellipse("aimReticleRing");
  ring.width = "100%";
  ring.height = "100%";
  ring.thickness = 2;
  ring.background = "transparent";
  ring.isHitTestVisible = false;
  root.addControl(ring);

  const ticks = [
    makeTick("aimTickTop", 2, 13, Control.HORIZONTAL_ALIGNMENT_CENTER, Control.VERTICAL_ALIGNMENT_TOP),
    makeTick("aimTickBottom", 2, 13, Control.HORIZONTAL_ALIGNMENT_CENTER, Control.VERTICAL_ALIGNMENT_BOTTOM),
    makeTick("aimTickLeft", 13, 2, Control.HORIZONTAL_ALIGNMENT_LEFT, Control.VERTICAL_ALIGNMENT_CENTER),
    makeTick("aimTickRight", 13, 2, Control.HORIZONTAL_ALIGNMENT_RIGHT, Control.VERTICAL_ALIGNMENT_CENTER),
  ];
  for (const tick of ticks) root.addControl(tick);

  const dot = new Ellipse("aimReticleDot");
  dot.width = "5px";
  dot.height = "5px";
  dot.thickness = 0;
  dot.isHitTestVisible = false;
  root.addControl(dot);

  let lastColor = "";

  return {
    root,
    update(scene: Scene) {
      const aim = getManualAimState();
      if (!aim.valid) {
        if (root.isVisible) root.isVisible = false;
        return;
      }
      const engine = scene.getEngine();
      const canvas = engine.getRenderingCanvas();
      const cssWidth = canvas?.clientWidth ?? 0;
      const cssHeight = canvas?.clientHeight ?? 0;
      if (cssWidth <= 0 || cssHeight <= 0) return;
      const scale = engine.getRenderWidth() / cssWidth;
      root.left = `${(aim.screenX - cssWidth / 2) * scale}px`;
      root.top = `${(aim.screenY - cssHeight / 2) * scale}px`;

      const shrink = 1 + (1 - aim.convergence) * 0.8;
      root.scaleX = shrink;
      root.scaleY = shrink;

      let color = COLOR_TURNING;
      if (!aim.inArc) color = COLOR_OUT_OF_ARC;
      else if (aim.ready) color = COLOR_READY;
      else if (aim.convergence >= 1) color = COLOR_RELOADING;
      if (color !== lastColor) {
        lastColor = color;
        ring.color = color;
        dot.background = color;
        for (const tick of ticks) tick.background = color;
      }
      if (!root.isVisible) root.isVisible = true;
    },
  };
}
