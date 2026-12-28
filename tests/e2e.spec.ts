import { expect, test } from "@playwright/test";

test.describe("Capital Ship 集成测试", () => {
  test("默认隐藏 app-header，且 Ctrl+B 可切换显示并同步改变 battle-canvas 尺寸", async ({ page }) => {
    await page.goto("/?hideHeader=1");

    const header = page.locator(".app-header");
    await expect(header).toHaveCount(0);

    // 选第一张地图（默认已选中）并点击开始战斗以显示 battle-canvas
    await page.locator(".map-card").first().click();
    const startBtn = page.locator(".map-select-start");
    await expect(startBtn).toBeVisible();
    await startBtn.click();

    const canvas = page.locator(".battle-canvas");
    await expect(canvas).toBeVisible();
    const hiddenBox = await canvas.boundingBox();
    expect(hiddenBox).not.toBeNull();

    // Ctrl+B 显示 app-header
    await page.keyboard.press("Control+b");
    await expect(header).toBeVisible();

    await page.waitForTimeout(200);
    const shownBox = await canvas.boundingBox();
    expect(shownBox).not.toBeNull();
    expect(shownBox!.height).toBeLessThan(hiddenBox!.height);

    // 再次 Ctrl+B 隐藏 app-header，视口恢复
    await page.keyboard.press("Control+b");
    await expect(header).toHaveCount(0);

    await page.waitForTimeout(200);
    const restoredBox = await canvas.boundingBox();
    expect(restoredBox!.height).toBeGreaterThan(shownBox!.height);
  });

  test("三张地图均可正常加载且无严重控制台报错/GUI 警告，并采集性能基线", async ({ page }) => {
    const errors: string[] = [];
    const guiWarnings: string[] = [];

    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      const text = msg.text();
      if (msg.type() === "error") errors.push(text);
      if (text.includes("horizontal StackPanel") || text.includes("Too many Warns")) {
        guiWarnings.push(text);
      }
    });

    await page.goto("/?hideHeader=1");
    const cards = page.locator(".map-card");
    const count = await cards.count();
    expect(count).toBe(3);

    const isCI = Boolean((globalThis as { process?: { env?: { CI?: string } } }).process?.env?.CI);

    for (let i = 0; i < count; i++) {
      await page.goto("/?hideHeader=1");
      await page.locator(".map-card").nth(i).click();
      await page.locator(".map-select-start").click();
      await expect(page.locator(".battle-canvas")).toBeVisible();

      // 等待 perf.ts 刷新出稳态性能采样（每 1.5s 刷新一次，跳过首窗冷启动着色器编译抖动）；CI 无硬件 GPU，仅等待采样就绪
      if (isCI) {
        await expect
          .poll(
            async () => {
              const p = await page.evaluate(() => (globalThis as Record<string, unknown>).gamePerf as Record<string, number | string> | undefined);
              return Boolean(p);
            },
            { timeout: 10_000 },
          )
          .toBe(true);
      } else {
        await expect
          .poll(
            async () => {
              const p = await page.evaluate(() => (globalThis as Record<string, unknown>).gamePerf as Record<string, number | string> | undefined);
              return p ? Number(p.fps) : 0;
            },
            { timeout: 6000 },
          )
          .toBeGreaterThanOrEqual(45);
      }

      const perf = await page.evaluate(() => (globalThis as Record<string, unknown>).gamePerf as Record<string, number | string> | undefined);
      expect(perf).toBeDefined();
      expect(Number(perf!.drawCalls)).toBeLessThanOrEqual(80);
      if (!isCI) {
        expect(Number(perf!.simMs)).toBeLessThanOrEqual(10);
        expect(Number(perf!.renderSyncMs)).toBeLessThanOrEqual(10);
        expect(Number(perf!.minimapMs)).toBeLessThanOrEqual(10);
      }
    }

    expect(errors).toEqual([]);
    expect(guiWarnings).toEqual([]);
  });

  test("HUD 镜头滑块左侧的 MSAA 复选框可实时切换 WebGL 抗锯齿且无报错", async ({ page }) => {
    const errors: string[] = [];
    const guiWarnings: string[] = [];

    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      const text = msg.text();
      if (msg.type() === "error") errors.push(text);
      if (text.includes("horizontal StackPanel") || text.includes("Too many Warns")) {
        guiWarnings.push(text);
      }
    });

    await page.goto("/?hideHeader=1");
    await page.locator(".map-card").nth(1).click();
    await page.locator(".map-select-start").click();
    const canvas = page.locator(".battle-canvas");
    await expect(canvas).toBeVisible();
    const waitForHudReady = () => expect(canvas).toHaveAttribute("data-hud-ready", "true", { timeout: 10_000 });
    await waitForHudReady();

    const readAntialias = () =>
      page.evaluate(() => {
        const el = document.querySelector<HTMLCanvasElement>(".battle-canvas");
        const gl = el?.getContext("webgl2") ?? el?.getContext("webgl");
        return gl?.getContextAttributes()?.antialias ?? null;
      });

    // 默认开启 MSAA，第一次点击关闭，第二次点击重新开启
    expect(await readAntialias()).toBe(true);

    // controlsStack 右对齐 left=-22, top=36, height=30，从右到左依次为 speed(154) + gap(8) + camera(164) + gap(8) + msaa(76)
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    const msaaX = box!.x + box!.width - 22 - 154 - 8 - 164 - 8 - 38;
    const msaaY = box!.y + 36 + 15;

    await page.mouse.click(msaaX, msaaY);
    await expect.poll(readAntialias, { timeout: 10_000 }).toBe(false);
    // 等待新场景的 React HUD 挂载并完成首帧渲染（含 GUI 布局）后再点击第二次，避免慢速软件 WebGL 下丢点击
    await waitForHudReady();

    await page.mouse.click(msaaX, msaaY);
    await expect.poll(readAntialias, { timeout: 10_000 }).toBe(true);
    await waitForHudReady();

    expect(errors).toEqual([]);
    expect(guiWarnings).toEqual([]);
  });
});
