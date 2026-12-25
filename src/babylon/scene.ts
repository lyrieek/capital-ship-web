import { Color3, Color4, DirectionalLight, Engine, HemisphericLight, Scene, Vector3 } from "@babylonjs/core";
import { createOrthoCamera } from "./camera";

// 保持 1:1 CSS 像素：海面为全屏逐像素着色器，超采样会成倍拉高 GPU 耗时。
const MAX_RENDER_PIXEL_RATIO = 1.5;

// MSAA 开关状态：默认开启以消除舰体斜边、炮管与桅杆锯齿，可在 HUD 实时关闭以兼容低配集显。
let msaaEnabled = true;
const msaaListeners = new Set<(enabled: boolean) => void>();

export function getMsaaEnabled(): boolean {
  return msaaEnabled;
}

export function setMsaaEnabled(enabled: boolean): void {
  if (msaaEnabled === enabled) return;
  msaaEnabled = enabled;
  for (const listener of msaaListeners) listener(msaaEnabled);
}

export function subscribeMsaaEnabled(listener: (enabled: boolean) => void): () => void {
  msaaListeners.add(listener);
  return () => {
    msaaListeners.delete(listener);
  };
}

export interface BabylonSceneOptions {
  canvas: HTMLCanvasElement;
  clearColor?: [number, number, number, number];
  width?: number;
  height?: number;
  positionZ?: number;
  /** 是否开启 WebGL 硬件抗锯齿（MSAA），默认读取全局 msaaEnabled 设置 */
  antialias?: boolean;
  /** 保留绘制缓冲：只有需要截图 / readPixels 时才开启，默认关闭以省一次缓冲拷贝 */
  preserveDrawingBuffer?: boolean;
  /** 是否由场景内部监听画布 ResizeObserver 自动 resize（外部已有统一 resize 调度时可设为 false） */
  autoResize?: boolean;
}

export interface BabylonScene {
  engine: Engine;
  scene: Scene;
  dispose(): void;
}

export function createBabylonScene(options: BabylonSceneOptions): BabylonScene {
  const {
    canvas,
    clearColor = [0.04, 0.17, 0.27, 1],
    width = 1600,
    height = 900,
    positionZ = -240,
    antialias = msaaEnabled,
    preserveDrawingBuffer = false,
    autoResize = true,
  } = options;
  const engine = new Engine(canvas, antialias, { preserveDrawingBuffer, stencil: true, powerPreference: "high-performance" }, true);
  engine.setHardwareScalingLevel(1 / Math.min(globalThis.devicePixelRatio || 1, MAX_RENDER_PIXEL_RATIO));
  const scene = new Scene(engine);
  scene.clearColor = new Color4(...clearColor);
  // 场景级光照：岛屿 / 礁石 / 船厂 / 舰船等受光材质共用。
  // HemisphericLight 的 direction 指向天空：网格法线朝 -Z（相机一侧），所以天空光放在 -Z 一侧。
  const light = new HemisphericLight("sceneLight", new Vector3(-0.35, 0.45, -1).normalize(), scene);
  light.intensity = 0.68;
  light.diffuse = Color3.FromHexString("#e8f4ff");
  light.groundColor = Color3.FromHexString("#1c3645");
  light.specular = Color3.Black();

  // 太阳方向光（不启用阴影贴图，无额外绘制开销）：方向与天空太阳（方位 35°、高度 26°）一致，
  // 适度拉大暖色迎光面与冷色背光面的体积对比。
  const sunLight = new DirectionalLight("sunLight", new Vector3(-0.515, -0.736, 0.438).normalize(), scene);
  sunLight.intensity = 0.48;
  sunLight.diffuse = Color3.FromHexString("#fff1d0");
  sunLight.specular = Color3.Black();
  createOrthoCamera(scene, { width, height, positionZ });
  engine.resize();

  let observer: ResizeObserver | null = null;
  if (autoResize) {
    observer = new ResizeObserver(() => {
      // 画布被隐藏（display: none）时 client 尺寸为 0，跳过避免把 backbuffer 清成 0。
      if (canvas.clientWidth > 0 && canvas.clientHeight > 0) engine.resize();
    });
    observer.observe(canvas);
  }

  return {
    engine,
    scene,
    dispose() {
      observer?.disconnect();
      engine.stopRenderLoop();
      engine.dispose();
    },
  };
}
