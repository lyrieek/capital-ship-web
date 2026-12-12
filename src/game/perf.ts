// 轻量级逐帧耗时插桩：定位 CPU 模拟、渲染同步、Babylon scene.render() 与小地图各自耗时。
// 每 1.5 秒向控制台输出一条汇总，并将最近一次采样挂到 globalThis.__GAME_PERF__。

import { EngineInstrumentation, SceneInstrumentation, type Scene } from "@babylonjs/core";

export interface PerfSnapshot {
  fps: number;
  frameMs: number;
  simMs: number;
  renderSyncMs: number;
  bjsRenderMs: number;
  gpuMs: number;
  oceanMs: number;
  shipsMs: number;
  weaponsFxMs: number;
  minimapMs: number;
  activeMeshes: number;
  totalVertices: number;
  drawCalls: number;
  renderSize: string;
}

let engineInst: EngineInstrumentation | null = null;
let sceneInst: SceneInstrumentation | null = null;
let boundScene: Scene | null = null;

const ACCUM = {
  frames: 0,
  frameMs: 0,
  simMs: 0,
  renderSyncMs: 0,
  bjsRenderMs: 0,
  oceanMs: 0,
  shipsMs: 0,
  weaponsFxMs: 0,
  minimapMs: 0,
  minimapFrames: 0,
  lastFlush: 0,
  lastActiveMeshes: 0,
  lastTotalVertices: 0,
};

export function detachPerfScene(): void {
  engineInst?.dispose();
  engineInst = null;
  sceneInst?.dispose();
  sceneInst = null;
  boundScene = null;
  ACCUM.frames = 0;
  ACCUM.frameMs = 0;
  ACCUM.simMs = 0;
  ACCUM.renderSyncMs = 0;
  ACCUM.bjsRenderMs = 0;
  ACCUM.oceanMs = 0;
  ACCUM.shipsMs = 0;
  ACCUM.weaponsFxMs = 0;
  ACCUM.minimapMs = 0;
  ACCUM.minimapFrames = 0;
  ACCUM.lastFlush = 0;
}

export function attachPerfScene(scene: Scene): void {
  if (boundScene === scene) return;
  detachPerfScene();
  boundScene = scene;
  const engine = scene.getEngine();
  engineInst = new EngineInstrumentation(engine);
  engineInst.captureGPUFrameTime = true;
  sceneInst = new SceneInstrumentation(scene);
  sceneInst.captureFrameTime = false;
  sceneInst.captureRenderTime = false;
}

export function recordSimSample(ms: number): void {
  ACCUM.simMs += ms;
}

export function recordRenderBreakdown(oceanMs: number, shipsMs: number, weaponsFxMs: number, renderSyncMs: number, bjsRenderMs: number): void {
  ACCUM.oceanMs += oceanMs;
  ACCUM.shipsMs += shipsMs;
  ACCUM.weaponsFxMs += weaponsFxMs;
  ACCUM.renderSyncMs += renderSyncMs;
  ACCUM.bjsRenderMs += bjsRenderMs;
}

export function recordSceneStats(activeMeshes: number, totalVertices: number): void {
  ACCUM.lastActiveMeshes = activeMeshes;
  ACCUM.lastTotalVertices = totalVertices;
}

export function recordMinimapSample(ms: number): void {
  ACCUM.minimapMs += ms;
  ACCUM.minimapFrames += 1;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function endPerfFrame(frameMs: number, now: number): void {
  ACCUM.frames += 1;
  ACCUM.frameMs += frameMs;
  if (ACCUM.lastFlush === 0) {
    ACCUM.lastFlush = now;
    return;
  }

  const elapsed = now - ACCUM.lastFlush;
  if (elapsed < 1500 || ACCUM.frames === 0) return;

  const n = ACCUM.frames;
  const mn = Math.max(1, ACCUM.minimapFrames);
  const engine = boundScene?.getEngine();
  const gpuMs = engineInst ? round2(engineInst.gpuFrameTimeCounter.average * 0.000001) : 0;
  const drawCalls = sceneInst ? Math.round(sceneInst.drawCallsCounter.lastSecAverage || sceneInst.drawCallsCounter.current) : 0;
  const renderSize = engine ? `${engine.getRenderWidth()}x${engine.getRenderHeight()}` : "0x0";
  const snapshot: PerfSnapshot = {
    fps: Math.round((n * 1000) / elapsed),
    frameMs: round2(ACCUM.frameMs / n),
    simMs: round2(ACCUM.simMs / n),
    renderSyncMs: round2(ACCUM.renderSyncMs / n),
    bjsRenderMs: round2(ACCUM.bjsRenderMs / n),
    gpuMs,
    oceanMs: round2(ACCUM.oceanMs / n),
    shipsMs: round2(ACCUM.shipsMs / n),
    weaponsFxMs: round2(ACCUM.weaponsFxMs / n),
    minimapMs: round2(ACCUM.minimapMs / mn),
    activeMeshes: ACCUM.lastActiveMeshes,
    totalVertices: ACCUM.lastTotalVertices,
    drawCalls,
    renderSize,
  };

  (globalThis as Record<string, unknown>).gamePerf = snapshot;
  // oxlint-disable-next-line no-console
  console.info(
    `[Perf] FPS=${snapshot.fps} | frame=${snapshot.frameMs}ms (sim=${snapshot.simMs}ms, sync=${snapshot.renderSyncMs}ms [ocean=${snapshot.oceanMs}, ships=${snapshot.shipsMs}, fx=${snapshot.weaponsFxMs}], bjs=${snapshot.bjsRenderMs}ms, gpu=${snapshot.gpuMs}ms, minimap=${snapshot.minimapMs}ms) | dc=${snapshot.drawCalls}, res=${snapshot.renderSize}, meshes=${snapshot.activeMeshes}, verts=${snapshot.totalVertices}`,
  );

  ACCUM.frames = 0;
  ACCUM.frameMs = 0;
  ACCUM.simMs = 0;
  ACCUM.renderSyncMs = 0;
  ACCUM.bjsRenderMs = 0;
  ACCUM.oceanMs = 0;
  ACCUM.shipsMs = 0;
  ACCUM.weaponsFxMs = 0;
  ACCUM.minimapMs = 0;
  ACCUM.minimapFrames = 0;
  ACCUM.lastFlush = now;
}
