import type { Scene } from "@babylonjs/core";
import { AdvancedDynamicTexture, Container } from "@babylonjs/gui";

// GUI 图层角色：数值越小越靠下（zIndex 越小）。
export type GuiLayerRole = "shipHud" | "hud" | "modal";

const BASE_ORDER: Record<GuiLayerRole, number> = {
  shipHud: 0,
  hud: 1,
  modal: 2,
};

export interface GuiLayerHandle {
  adt: AdvancedDynamicTexture;
  container: Container;
  zIndex: number;
  dispose(): void;
}

interface SharedGui {
  adt: AdvancedDynamicTexture;
  activeCount: number;
  disposed: boolean;
}

const registry = new WeakMap<Scene, SharedGui>();
let nextSeq = 0;

function getOrCreateSharedGui(scene: Scene): SharedGui {
  const existing = registry.get(scene);
  if (existing && !existing.disposed) return existing;

  const adt = AdvancedDynamicTexture.CreateFullscreenUI("sharedGui", true, scene);
  const shared: SharedGui = { adt, activeCount: 0, disposed: false };
  registry.set(scene, shared);

  scene.onDisposeObservable.addOnce(() => {
    if (shared.disposed) return;
    shared.disposed = true;
    registry.delete(scene);
  });

  return shared;
}

/**
 * 获取当前场景共享全屏 GUI 下的一个分层容器。
 * 所有全屏 UI（舰船头顶 HUD / 战斗 HUD / 模态窗）共用同一张 AdvancedDynamicTexture，
 * 通过 Container.zIndex 控制前后层级，避免创建多张全屏离屏贴图或手动重排 scene.layers。
 */
export function acquireGuiLayer(scene: Scene, role: GuiLayerRole): GuiLayerHandle {
  const shared = getOrCreateSharedGui(scene);
  shared.activeCount += 1;

  const seq = nextSeq++;
  const zIndex = BASE_ORDER[role] * 100 + seq;
  const container = new Container(`guiLayer_${role}_${seq}`);
  container.width = "100%";
  container.height = "100%";
  container.isHitTestVisible = false;
  container.zIndex = zIndex;
  shared.adt.addControl(container);

  let released = false;
  return {
    adt: shared.adt,
    container,
    zIndex,
    dispose() {
      if (released) return;
      released = true;
      shared.adt.removeControl(container);
      container.dispose();
      shared.activeCount -= 1;
      if (shared.activeCount <= 0 && !shared.disposed) {
        shared.disposed = true;
        registry.delete(scene);
        shared.adt.dispose();
      }
    },
  };
}
