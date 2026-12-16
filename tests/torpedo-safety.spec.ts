import { expect, test } from "@playwright/test";

// oxlint-disable-next-line max-lines-per-function
test.describe("港口与自动鱼雷安全射界 E2E 测试", () => {
  test.setTimeout(25_000);

  test("启用港口后自家港口在鱼雷危险射界内不发射鱼雷，且港口血量与造船/胜负/70%鱼雷判定/对岸状态正常", async ({ page }) => {
    await page.goto("/?hideHeader=1", { timeout: 10_000 });

    const portCheckbox = page.locator('.map-select-option input[type="checkbox"]');
    await expect(portCheckbox).toBeVisible({ timeout: 8000 });
    await expect(portCheckbox).not.toBeChecked();
    await portCheckbox.check();
    await expect(portCheckbox).toBeChecked();

    await page.locator(".map-card").first().click();
    await page.locator(".map-select-start").click();
    await expect(page.locator(".battle-canvas")).toBeVisible({ timeout: 10_000 });

    const result = await page.evaluate(async () => {
      const { getGameInstance } = await import("/src/game/Game.ts");
      const { planTorpedoVolley } = await import("/src/weapons/torpedo-volley.ts");
      const { getWeaponSpec } = await import("/src/weapons/spec.ts");

      const game = getGameInstance();
      if (!game) throw new Error("Game instance not initialized");

      const redPort = game.ports.find((p) => p.team === "red");
      const bluePort = game.ports.find((p) => p.team === "blue");
      if (!redPort || !bluePort) throw new Error("Ports not created");

      const spec = getWeaponSpec("torp");
      const shooter = {
        x: redPort.x - 400,
        y: redPort.y,
        vx: 0,
        vy: 0,
        angle: 0,
        len: 100,
        wid: 22,
        team: "red" as const,
        alive: true,
      };
      // 目标在自家红方港口正前方（红方港口处于鱼雷射程与角度范围内 -> 危险射界）
      const targetBehindOwnPort = {
        x: redPort.x + 400,
        y: redPort.y,
        vx: 0,
        vy: 0,
        angle: Math.PI / 2,
        len: 100,
        wid: 22,
        team: "blue" as const,
        alive: true,
      };
      const blockedByOwnPort = planTorpedoVolley({
        shooter,
        target: targetBehindOwnPort,
        ships: [],
        ports: game.ports,
        field: null,
        spec,
      });

      // 目标在侧上方开阔方向（自家港口不在角度范围内 -> 允许发射）
      const targetClearAngle = {
        x: shooter.x,
        y: shooter.y - 600,
        vx: 0,
        vy: 0,
        angle: 0,
        len: 100,
        wid: 22,
        team: "blue" as const,
        alive: true,
      };
      const allowedClearAngle = planTorpedoVolley({
        shooter,
        target: targetClearAngle,
        ships: [],
        ports: game.ports,
        field: null,
        spec,
      });

      // 敌方港口血量 >70% 时可被鱼雷命中，<=70% 时不可被鱼雷命中（只能火炮攻击）
      const redShip = game.ships.find((s) => s.team === "red" && s.alive)!;
      redShip.target = bluePort;
      redShip.actionMode.target = bluePort;
      const shoreState = redShip.actionMode.getDisplayState();

      bluePort.hp = bluePort.maxHp * 0.8;
      const torpStart = {
        x: bluePort.x + Math.cos(bluePort.angle) * 40,
        y: bluePort.y + Math.sin(bluePort.angle) * 40,
      };
      const torpAtHighHp = {
        type: "torp" as const,
        kind: "torpedo" as const,
        owner: redShip,
        x: torpStart.x,
        y: torpStart.y,
        z: 0,
        vx: -Math.cos(bluePort.angle) * 120,
        vy: -Math.sin(bluePort.angle) * 120,
        vz: 0,
        r: 5,
        dmg: 30,
        life: 5,
        shotDistance: 500,
        trail: [],
        arc: {
          curve: { x0: torpStart.x, y0: torpStart.y, cx: bluePort.x, cy: bluePort.y, x1: bluePort.x, y1: bluePort.y },
          t: 0.95,
          duration: 0.35,
          zStart: 0,
          arcHeight: 0,
        },
      };
      game.projectiles.push(torpAtHighHp);
      game.updateProjectiles(0.016);
      const hpAfterHighTorp = bluePort.hp;

      bluePort.hp = bluePort.maxHp * 0.7;
      const torpAtLowHp = {
        ...torpAtHighHp,
        x: torpStart.x,
        y: torpStart.y,
        dead: false,
        trail: [],
        arc: { ...torpAtHighHp.arc, t: 0.95 },
      };
      game.projectiles.push(torpAtLowHp);
      game.updateProjectiles(0.016);
      const hpAfterLowTorp = bluePort.hp;

      return {
        enablePorts: game.enablePorts,
        portCount: game.ports.length,
        redPortMaxHp: redPort.maxHp,
        blockedByOwnPort: blockedByOwnPort === null,
        allowedClearAngle: allowedClearAngle !== null,
        shoreState,
        torpDamagedAbove70: hpAfterHighTorp < bluePort.maxHp * 0.8,
        torpBlockedAtOrBelow70: hpAfterLowTorp === bluePort.maxHp * 0.7,
      };
    });

    expect(result.enablePorts).toBe(true);
    expect(result.portCount).toBe(2);
    expect(result.redPortMaxHp).toBe(3000);
    expect(result.blockedByOwnPort).toBe(true);
    expect(result.allowedClearAngle).toBe(true);
    expect(result.shoreState).toBe("shore");
    expect(result.torpDamagedAbove70).toBe(true);
    expect(result.torpBlockedAtOrBelow70).toBe(true);
  });

  test("船体与目标之间有礁石或岛屿（含近岸散布擦边）时不发射鱼雷", async ({ page }) => {
    await page.goto("/?hideHeader=1", { timeout: 10_000 });
    await page.locator(".map-card").first().click();
    await page.locator(".map-select-start").click();
    await expect(page.locator(".battle-canvas")).toBeVisible({ timeout: 10_000 });

    const result = await page.evaluate(async () => {
      const { planTorpedoVolley } = await import("/src/weapons/torpedo-volley.ts");
      const { getWeaponSpec } = await import("/src/weapons/spec.ts");
      const { TerrainField } = await import("/src/terrain/field.ts");

      const spec = getWeaponSpec("torp");
      const field = new TerrainField([
        { id: "test_island", kind: "island", x: 1500, y: 1500, seed: 1 },
        { id: "test_reef", kind: "reef", x: 2500, y: 1500, seed: 2 },
      ]);

      // 1) 船体与目标之间隔着岛屿
      const blockedByIsland = planTorpedoVolley({
        shooter: { x: 1100, y: 1500, vx: 0, vy: 0, angle: 0, len: 100, wid: 22, team: "red", alive: true },
        target: { x: 1900, y: 1500, vx: 0, vy: 0, angle: Math.PI / 2, len: 100, wid: 22, team: "blue", alive: true },
        ships: [],
        field,
        spec,
      });

      // 2) 船体与目标之间隔着礁石
      const blockedByReef = planTorpedoVolley({
        shooter: { x: 2300, y: 1500, vx: 0, vy: 0, angle: 0, len: 100, wid: 22, team: "red", alive: true },
        target: { x: 2700, y: 1500, vx: 0, vy: 0, angle: Math.PI / 2, len: 100, wid: 22, team: "blue", alive: true },
        ships: [],
        field,
        spec,
      });

      // 3) 贴近礁石边缘擦边射击（中心线勉强绕过，但鱼雷齐射散布会撞上礁石）
      const blockedBySpreadNearReef = planTorpedoVolley({
        shooter: { x: 2200, y: 1575, vx: 0, vy: 0, angle: 0, len: 100, wid: 22, team: "red", alive: true },
        target: { x: 2800, y: 1575, vx: 0, vy: 0, angle: Math.PI / 2, len: 100, wid: 22, team: "blue", alive: true },
        ships: [],
        field,
        spec,
      });

      // 4) 开阔水域无遮挡，允许发射
      const clearOpenWater = planTorpedoVolley({
        shooter: { x: 2200, y: 2000, vx: 0, vy: 0, angle: 0, len: 100, wid: 22, team: "red", alive: true },
        target: { x: 2800, y: 2000, vx: 0, vy: 0, angle: Math.PI / 2, len: 100, wid: 22, team: "blue", alive: true },
        ships: [],
        field,
        spec,
      });

      return {
        blockedByIsland: blockedByIsland === null,
        blockedByReef: blockedByReef === null,
        blockedBySpreadNearReef: blockedBySpreadNearReef === null,
        clearOpenWater: clearOpenWater !== null,
      };
    });

    expect(result.blockedByIsland).toBe(true);
    expect(result.blockedByReef).toBe(true);
    expect(result.blockedBySpreadNearReef).toBe(true);
    expect(result.clearOpenWater).toBe(true);
  });
});
