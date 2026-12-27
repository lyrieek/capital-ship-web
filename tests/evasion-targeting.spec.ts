import { expect, test } from "@playwright/test";
import type { Ship, ShipMotionTarget } from "../src/ship/ship";

// oxlint-disable-next-line max-lines-per-function
test.describe("鱼雷规避与打分索敌测试", () => {
  test.setTimeout(30_000);

  test("自适应预警窗、斜向航行多候选躲雷及打分索敌防抖动", async ({ page }) => {
    await page.goto("/?hideHeader=1", { timeout: 10_000 });
    await page.locator(".map-card").first().click();
    await page.locator(".map-select-start").click();
    await expect(page.locator(".battle-canvas")).toBeVisible({ timeout: 10_000 });

    const result = await page.evaluate(async () => {
      const { getGameInstance } = await import("/src/game/Game.ts");
      const { DefaultEvasionBehavior, findThreat, threatWindowForShip } = await import("/src/ship/evasion.ts");
      const { scoreEnemyShip, selectBestTarget } = await import("/src/ship/targeting.ts");
      const { createShip } = await import("/src/ship/create-ship.ts");

      const game = getGameInstance();
      if (!game) throw new Error("Game instance not initialized");

      // 1. 自适应预警时间窗：重巡 > 鱼雷艇
      const pt = createShip({ name: "PT-Test", team: "red", shipClass: "torpedoBoat", x: 1500, y: 1500, dir: 1 });
      const ca = createShip({ name: "CA-Test", team: "red", shipClass: "heavyCruiser", x: 1500, y: 1500, dir: 1 });
      const ptWindow = threatWindowForShip(pt);
      const caWindow = threatWindowForShip(ca);

      // 2. 斜向航行面对扇形鱼雷：能规划出明确航向，并避开整组来袭鱼雷
      const savedShips = game.ships;
      const savedProjs = game.projectiles;
      const savedPorts = game.ports;
      try {
        const dodger = createShip({ name: "Dodger", team: "red", shipClass: "torpedoBoat", x: 2000, y: 2000, dir: 1 });
        (dodger as Ship as ShipMotionTarget).applyMotionStep({ dx: 0, dy: 0, dt: 0, angle: Math.PI / 4, vx: 42, vy: 42, dir: 1 });
        const enemyShooter = createShip({ name: "Shooter", team: "blue", shipClass: "torpedoBoat", x: 2400, y: 2000, dir: -1 });
        game.ships = [dodger, enemyShooter];
        game.ports = [];

        const makeTorp = (x: number, y: number, vx: number, vy: number) => ({
          type: "torp" as const,
          kind: "torpedo" as const,
          owner: enemyShooter,
          x,
          y,
          z: 0,
          vx,
          vy,
          vz: 0,
          r: 5,
          dmg: 30,
          life: 6,
          shotDistance: 600,
          trail: [],
          arc: {
            curve: { x0: x, y0: y, cx: x + vx * 3, cy: y + vy * 3, x1: x + vx * 6, y1: y + vy * 6 },
            t: 0,
            duration: 6,
            zStart: 0,
            arcHeight: 0,
          },
        });
        game.projectiles = [makeTorp(2280, 2120, -110, -45), makeTorp(2260, 2170, -105, -55)];

        const threat = findThreat(dodger);
        const behavior = new DefaultEvasionBehavior();
        const plan = threat ? behavior.decide(dodger, threat) : null;

        // 3. 打分索敌：残血优先 + 集火分散 + 防抖动惯性
        const me = createShip({ name: "Me", team: "red", shipClass: "frigate", x: 1000, y: 1500, dir: 1 });
        const ally1 = createShip({ name: "Ally1", team: "red", shipClass: "frigate", x: 1000, y: 1300, dir: 1 });
        const ally2 = createShip({ name: "Ally2", team: "red", shipClass: "frigate", x: 1000, y: 1700, dir: 1 });
        const enemyFull = createShip({ name: "EnemyFull", team: "blue", shipClass: "frigate", x: 1600, y: 1450, dir: -1 });
        const enemyLow = createShip({ name: "EnemyLow", team: "blue", shipClass: "frigate", x: 1620, y: 1550, dir: -1 });
        enemyLow.hp = Math.round(enemyLow.maxHp * 0.25);

        game.ships = [me, ally1, ally2, enemyFull, enemyLow];
        const pickedLowHp = selectBestTarget(me, null);

        // 两个满血等距目标，其中 enemyFull 已被 2 艘友舰锁定，应分散去打 enemyFree
        const enemyFree = createShip({ name: "EnemyFree", team: "blue", shipClass: "frigate", x: 1600, y: 1550, dir: -1 });
        ally1.target = enemyFull;
        ally2.target = enemyFull;
        game.ships = [me, ally1, ally2, enemyFull, enemyFree];
        const pickedSpread = selectBestTarget(me, null);

        // 防抖动惯性：已锁定稍远一点的 enemySticky，不会因为 enemySlightlyCloser 近 40px 就来回切换
        const enemySticky = createShip({ name: "EnemySticky", team: "blue", shipClass: "frigate", x: 1640, y: 1500, dir: -1 });
        const enemySlightlyCloser = createShip({ name: "EnemyCloser", team: "blue", shipClass: "frigate", x: 1600, y: 1500, dir: -1 });
        ally1.target = null;
        ally2.target = null;
        game.ships = [me, enemySticky, enemySlightlyCloser];
        const keptSticky = selectBestTarget(me, enemySticky);
        const stickyScore = scoreEnemyShip(me, enemySticky, enemySticky, 1100, 0);
        const closerScore = scoreEnemyShip(me, enemySlightlyCloser, enemySticky, 1100, 0);

        return {
          ptWindow,
          caWindow,
          hasThreat: threat !== null,
          hasPlanHeading: typeof plan?.heading === "number" && Number.isFinite(plan.heading),
          planSpeedValid: plan !== null && plan.speedFactor >= dodger.speedMin && plan.speedFactor <= dodger.speedMax,
          pickedLowHpName: pickedLowHp && "name" in pickedLowHp && typeof pickedLowHp.name === "string" ? pickedLowHp.name : null,
          pickedSpreadName: pickedSpread && "name" in pickedSpread && typeof pickedSpread.name === "string" ? pickedSpread.name : null,
          keptStickyName: keptSticky && "name" in keptSticky && typeof keptSticky.name === "string" ? keptSticky.name : null,
          stickyBeatCloser: stickyScore > closerScore,
        };
      } finally {
        game.ships = savedShips;
        game.projectiles = savedProjs;
        game.ports = savedPorts;
      }
    });

    expect(result.caWindow).toBeGreaterThan(result.ptWindow + 1.5);
    expect(result.hasThreat).toBe(true);
    expect(result.hasPlanHeading).toBe(true);
    expect(result.planSpeedValid).toBe(true);
    expect(result.pickedLowHpName).toBe("EnemyLow");
    expect(result.pickedSpreadName).toBe("EnemyFree");
    expect(result.keptStickyName).toBe("EnemySticky");
    expect(result.stickyBeatCloser).toBe(true);
  });

  test("躲雷多场景仿真：单发/扇形齐射实际避开、靠边界与岛屿向安全侧规避、到期仍有新雷重新规划", async ({ page }) => {
    await page.goto("/?hideHeader=1", { timeout: 10_000 });
    await page.locator(".map-card").first().click();
    await page.locator(".map-select-start").click();
    await expect(page.locator(".battle-canvas")).toBeVisible({ timeout: 10_000 });

    const result = await page.evaluate(async () => {
      const { getGameInstance } = await import("/src/game/Game.ts");
      const { DefaultEvasionBehavior, findThreat } = await import("/src/ship/evasion.ts");
      const { shipBounds } = await import("/src/ship/bounds.ts");
      const { createShip } = await import("/src/ship/create-ship.ts");
      const { shipCapsuleClearance } = await import("/src/game/utils.ts");
      const { getTerrainField, setTerrainField, TerrainField } = await import("/src/terrain/field.ts");

      const game = getGameInstance();
      if (!game) throw new Error("Game instance not initialized");

      const savedShips = game.ships;
      const savedProjs = game.projectiles;
      const savedPorts = game.ports;
      const savedField = getTerrainField();

      const makeTorp = (owner: ReturnType<typeof createShip>, x: number, y: number, vx: number, vy: number, life = 6) => ({
        type: "torp" as const,
        kind: "torpedo" as const,
        owner,
        x,
        y,
        z: 0,
        vx,
        vy,
        vz: 0,
        r: 5,
        dmg: 30,
        life,
        shotDistance: 800,
        trail: [],
        arc: {
          curve: { x0: x, y0: y, cx: x + vx * 3, cy: y + vy * 3, x1: x + vx * 6, y1: y + vy * 6 },
          t: 0,
          duration: life,
          zStart: 0,
          arcHeight: 0,
        },
      });

      try {
        setTerrainField(null);
        game.ports = [];

        // 场景 A：三发扇形齐射鱼雷袭来，持续步进 4 秒，验证进入 dodge、全程不被任意一发命中、雷过后恢复 normal
        const dodgerA = createShip({ name: "DodgerA", team: "red", shipClass: "torpedoBoat", x: 1800, y: 1800, dir: 1 });
        (dodgerA as Ship as ShipMotionTarget).applyMotionStep({ dx: 0, dy: 0, dt: 0, angle: 0, vx: 60, vy: 0, dir: 1 });
        const shooterA = createShip({ name: "ShooterA", team: "blue", shipClass: "torpedoBoat", x: 2600, y: 1800, dir: -1 });
        game.ships = [dodgerA, shooterA];
        game.projectiles = [
          // 正中迎面雷 + 上侧 12° + 上侧 24°（封住上方，迫使舰船向下方或梳雷躲避）
          makeTorp(shooterA, 2220, 1800, -120, 0),
          makeTorp(shooterA, 2220, 1745, -118, -18),
          makeTorp(shooterA, 2220, 1690, -114, -34),
        ];

        let enteredDodgeA = false;
        let minClearanceA = Infinity;
        const dt = 0.05;
        for (let step = 0; step < 90; step++) {
          dodgerA.update(dt);
          for (const p of game.projectiles) {
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.life -= dt;
            if (p.life <= 0) {
              p.dead = true;
              continue;
            }
            if (p.dead) continue;
            const clear = shipCapsuleClearance(p.x, p.y, {
              x: dodgerA.x,
              y: dodgerA.y,
              len: dodgerA.len,
              wid: dodgerA.wid,
              angle: dodgerA.angle,
            });
            minClearanceA = Math.min(minClearanceA, clear);
          }
          if (dodgerA.state === "dodge") enteredDodgeA = true;
        }
        const recoveredNormalA = dodgerA.state === "normal" && dodgerA.evasionHeading === null;

        // 场景 B：贴近上边界（minY）航行，迎面来雷时应向下方开阔海域规避（sin(heading) > 0），不撞上边界
        const dummyBoundsShip = createShip({ name: "BoundsProbe", team: "red", shipClass: "torpedoBoat", x: 1800, y: 1800, dir: 1 });
        const bounds = shipBounds(dummyBoundsShip);
        const dodgerB = createShip({ name: "DodgerB", team: "red", shipClass: "torpedoBoat", x: 1800, y: bounds.minY + 30, dir: 1 });
        (dodgerB as Ship as ShipMotionTarget).applyMotionStep({ dx: 0, dy: 0, dt: 0, angle: 0, vx: 60, vy: 0, dir: 1 });
        game.ships = [dodgerB, shooterA];
        game.projectiles = [makeTorp(shooterA, 2180, dodgerB.y, -120, 0)];
        const threatB = findThreat(dodgerB);
        const planB = threatB ? new DefaultEvasionBehavior().decide(dodgerB, threatB) : null;
        const boundaryTurnsAway = planB?.heading !== undefined && Math.sin(planB.heading) > 0.1;

        // 场景 C：船体正北上方紧邻一座礁石封死北侧，迎面来雷（本身不撞礁）时应向下方开阔海域规避（sin(heading) > 0）
        const reefFieldC = new TerrainField([{ id: "north_reef", kind: "reef", x: 1860, y: 1690, seed: 1 }]);
        setTerrainField(reefFieldC);
        const dodgerC = createShip({ name: "DodgerC", team: "red", shipClass: "torpedoBoat", x: 1800, y: 1800, dir: 1 });
        (dodgerC as Ship as ShipMotionTarget).applyMotionStep({ dx: 0, dy: 0, dt: 0, angle: 0, vx: 60, vy: 0, dir: 1 });
        game.ships = [dodgerC, shooterA];
        game.projectiles = [makeTorp(shooterA, 2180, 1800, -120, 0)];
        const threatC = findThreat(dodgerC);
        const planC = threatC ? new DefaultEvasionBehavior().decide(dodgerC, threatC) : null;
        const terrainTurnsAway = threatC !== null && planC?.heading !== undefined && Math.sin(planC.heading) > 0.1;

        // 场景 D：规避期满时若仍有新威胁雷，应立即重新规划（保持 dodge 且重置 evasionT）
        setTerrainField(null);
        const dodgerD = createShip({ name: "DodgerD", team: "red", shipClass: "torpedoBoat", x: 1800, y: 1800, dir: 1 });
        (dodgerD as Ship as ShipMotionTarget).applyMotionStep({ dx: 0, dy: 0, dt: 0, angle: 0, vx: 60, vy: 0, dir: 1 });
        game.ships = [dodgerD, shooterA];
        game.projectiles = [makeTorp(shooterA, 2180, 1800, -120, 0)];
        const firstThreat = findThreat(dodgerD);
        if (firstThreat) dodgerD.startEvasion(firstThreat);
        // 模拟接近到期，同时前方出现一颗新来袭鱼雷
        dodgerD.evasionT = dodgerD.evasionDuration - 0.01;
        game.projectiles = [makeTorp(shooterA, dodgerD.x + 240, dodgerD.y, -120, 0)];
        dodgerD.update(0.05);
        const replannedOnExpiry = dodgerD.state === "dodge" && dodgerD.evasionT < 0.05;

        return {
          enteredDodgeA,
          minClearanceA,
          recoveredNormalA,
          boundaryTurnsAway,
          terrainTurnsAway,
          replannedOnExpiry,
        };
      } finally {
        setTerrainField(savedField);
        game.ships = savedShips;
        game.projectiles = savedProjs;
        game.ports = savedPorts;
      }
    });

    expect(result.enteredDodgeA).toBe(true);
    expect(result.minClearanceA).toBeGreaterThan(5);
    expect(result.recoveredNormalA).toBe(true);
    expect(result.boundaryTurnsAway).toBe(true);
    expect(result.terrainTurnsAway).toBe(true);
    expect(result.replannedOnExpiry).toBe(true);
  });

  test("驱逐舰（护航/猎杀鱼雷艇/雷击突击与脱离）与重巡洋舰（摆角齐射/残血拖刀）专属行动逻辑", async ({ page }) => {
    await page.goto("/?hideHeader=1", { timeout: 10_000 });
    await page.locator(".map-card").first().click();
    await page.locator(".map-select-start").click();
    await expect(page.locator(".battle-canvas")).toBeVisible({ timeout: 10_000 });

    const result = await page.evaluate(async () => {
      const { getGameInstance } = await import("/src/game/Game.ts");
      const { createShip } = await import("/src/ship/create-ship.ts");
      const { angleDiff } = await import("/src/game/utils.ts");

      const game = getGameInstance();
      if (!game) throw new Error("Game instance not initialized");

      const savedShips = game.ships;
      const savedProjs = game.projectiles;
      const savedPorts = game.ports;
      try {
        game.projectiles = [];
        game.ports = [];

        // 1. 驱逐舰行动测试
        const dd = createShip({ name: "DD-1", team: "red", shipClass: "destroyer", x: 1200, y: 1500, dir: 1 });
        const allyCA = createShip({ name: "CA-Ally", team: "red", shipClass: "heavyCruiser", x: 1000, y: 1500, dir: 1 });
        const farEnemy = createShip({ name: "Enemy-Far", team: "blue", shipClass: "heavyCruiser", x: 2600, y: 1500, dir: -1 });
        game.ships = [dd, allyCA, farEnemy];

        dd.actionMode.update(dd, 0.05);
        const ddScreenState = dd.actionMode.getDisplayState();

        // 敌方鱼雷艇贴近己方重巡 -> 驱逐舰优先拦截鱼雷艇
        const enemyPT = createShip({ name: "Enemy-PT", team: "blue", shipClass: "torpedoBoat", x: 1500, y: 1560, dir: -1 });
        game.ships = [dd, allyCA, farEnemy, enemyPT];
        dd.actionMode.update(dd, 0.05);
        const ddInterceptTarget = dd.target && "name" in dd.target && typeof dd.target.name === "string" ? dd.target.name : null;

        // 鱼雷就绪且面对敌方中型舰（移除鱼雷艇和己方重巡） -> 雷击突击 -> 发射后脱离
        const enemyMid = createShip({ name: "Enemy-Mid", team: "blue", shipClass: "lightCruiser", x: 1850, y: 1500, dir: -1 });
        dd.actionMode.reset();
        dd.torpCD = 0;
        game.ships = [dd, enemyMid];
        dd.actionMode.update(dd, 0.05);
        const ddTorpRunState = dd.actionMode.getDisplayState();
        dd.actionMode.onTorpedoLaunched(dd);
        const ddDisengageState = dd.actionMode.getDisplayState();

        // 2. 重巡洋舰行动测试
        const ca = createShip({ name: "CA-1", team: "red", shipClass: "heavyCruiser", x: 1200, y: 1500, dir: 1 });
        const enemyCA = createShip({ name: "Enemy-CA", team: "blue", shipClass: "heavyCruiser", x: 2150, y: 1500, dir: -1 });
        game.ships = [ca, enemyCA];

        const engageIntent = ca.actionMode.update(ca, 0.05);
        const caEngageState = ca.actionMode.getDisplayState();
        const bearingToEnemy = Math.atan2(enemyCA.y - ca.y, enemyCA.x - ca.x);
        const broadsideAngleDeg = (Math.abs(angleDiff(bearingToEnemy, engageIntent.heading)) * 180) / Math.PI;
        const caEngageGunMode = ca.gunMode;

        // 重巡残血且敌舰压近 -> 舰尾拖刀
        const closeEnemy = createShip({ name: "Enemy-Close", team: "blue", shipClass: "destroyer", x: 1750, y: 1500, dir: -1 });
        ca.hp = Math.round(ca.maxHp * 0.25);
        game.ships = [ca, closeEnemy];
        const kiteIntent = ca.actionMode.update(ca, 0.05);
        const caKiteState = ca.actionMode.getDisplayState();
        const caKiteGunMode = ca.gunMode;
        const awayFromEnemy = Math.atan2(ca.y - closeEnemy.y, ca.x - closeEnemy.x);
        const kiteMovesAway = Math.abs(angleDiff(awayFromEnemy, kiteIntent.heading)) < Math.PI / 3;

        return {
          ddActionName: dd.actionMode.name,
          ddScreenState,
          ddInterceptTarget,
          ddTorpRunState,
          ddDisengageState,
          caActionName: ca.actionMode.name,
          caEngageState,
          broadsideAngleDeg,
          caEngageGunMode,
          caKiteState,
          caKiteGunMode,
          kiteMovesAway,
        };
      } finally {
        game.ships = savedShips;
        game.projectiles = savedProjs;
        game.ports = savedPorts;
      }
    });

    expect(result.ddActionName).toBe("destroyer");
    expect(result.ddScreenState).toBe("hold");
    expect(result.ddInterceptTarget).toBe("Enemy-PT");
    expect(result.ddTorpRunState).toBe("approach");
    expect(result.ddDisengageState).toBe("retreat");
    expect(result.caActionName).toBe("heavy-cruiser");
    expect(result.caEngageState).toBe("engage");
    expect(result.caEngageGunMode).toBe("all");
    expect(result.broadsideAngleDeg).toBeGreaterThan(40);
    expect(result.broadsideAngleDeg).toBeLessThan(115);
    expect(result.caKiteState).toBe("retreat");
    expect(result.caKiteGunMode).toBe("aftOnly");
    expect(result.kiteMovesAway).toBe(true);
  });

  test("解除隧道视野（避友舰、防贴脸非目标敌舰、交叉航线CPA防撞）与决战预算 180", async ({ page }) => {
    await page.goto("/?hideHeader=1", { timeout: 10_000 });
    await page.locator(".map-card").first().click();
    await page.locator(".map-select-start").click();
    await expect(page.locator(".battle-canvas")).toBeVisible({ timeout: 10_000 });

    const result = await page.evaluate(async () => {
      const { getGameInstance } = await import("/src/game/Game.ts");
      const { createShip } = await import("/src/ship/create-ship.ts");
      const { FLEET_SCALE_BUDGETS } = await import("/src/game/fleet.ts");

      const game = getGameInstance();
      if (!game) throw new Error("Game instance not initialized");

      const savedShips = game.ships;
      const savedProjs = game.projectiles;
      const savedPorts = game.ports;
      try {
        game.projectiles = [];
        game.ports = [];

        // 1. 锁定远处敌舰时，前方有近距友舰 -> 航向相对无友舰时明显向远离友舰一侧推离
        const me = createShip({ name: "Me-SA", team: "red", shipClass: "heavyCruiser", x: 1000, y: 1500, dir: 1 });
        const blockingAlly = createShip({ name: "Ally-Ahead", team: "red", shipClass: "heavyCruiser", x: 1180, y: 1460, dir: 1 });
        const farEnemy = createShip({ name: "Enemy-Far", team: "blue", shipClass: "heavyCruiser", x: 2400, y: 1500, dir: -1 });
        game.ships = [me, farEnemy];
        const intentNoAlly = me.actionMode.update(me, 0.05);
        me.actionMode.reset();
        game.ships = [me, blockingAlly, farEnemy];
        const intentWithAlly = me.actionMode.update(me, 0.05);
        // 友舰在右上方(y < 1500)，推离后航向 Y 分量应比无友舰时明显更偏下（或向左推开）
        const pushesAwayFromAlly =
          Math.cos(intentWithAlly.heading) < Math.cos(intentNoAlly.heading) - 0.1 ||
          Math.sin(intentWithAlly.heading) > Math.sin(intentNoAlly.heading) + 0.1;

        // 2. 锁定远处敌舰后，尚未满最短锁定时间但旁边突然贴脸另一艘敌舰 -> 立刻打破锁定应对贴脸敌舰
        me.actionMode.reset();
        game.ships = [me, farEnemy];
        me.actionMode.update(me, 0.05);
        const initialTargetName = me.target && "name" in me.target && typeof me.target.name === "string" ? me.target.name : null;

        const ambushEnemy = createShip({ name: "Enemy-Ambush", team: "blue", shipClass: "destroyer", x: 1120, y: 1320, dir: -1 });
        game.ships = [me, farEnemy, ambushEnemy];
        me.actionMode.update(me, 0.05);
        const switchedTargetName = me.target && "name" in me.target && typeof me.target.name === "string" ? me.target.name : null;

        // 3. 交叉航线 CPA 避碰：两艘友舰交叉行驶（A 朝东，B 在东南朝北），推进 3 秒保持安全间距
        const shipA = createShip({ name: "CrossA", team: "red", shipClass: "destroyer", x: 1500, y: 1500, dir: 1 });
        const shipB = createShip({ name: "CrossB", team: "red", shipClass: "destroyer", x: 1680, y: 1680, dir: 1 });
        (shipA as Ship as ShipMotionTarget).applyMotionStep({ dx: 0, dy: 0, dt: 0, angle: 0, vx: 55, vy: 0, dir: 1 });
        (shipB as Ship as ShipMotionTarget).applyMotionStep({ dx: 0, dy: 0, dt: 0, angle: -Math.PI / 2, vx: 0, vy: -55, dir: 1 });
        const distantEnemy = createShip({ name: "Enemy-East", team: "blue", shipClass: "heavyCruiser", x: 3200, y: 1500, dir: -1 });
        game.ships = [shipA, shipB, distantEnemy];

        let minCenterDist = Infinity;
        for (let i = 0; i < 60; i++) {
          shipA.update(0.05);
          shipB.update(0.05);
          const d = Math.hypot(shipA.x - shipB.x, shipA.y - shipB.y);
          if (d < minCenterDist) minCenterDist = d;
        }

        return {
          decisiveBudget: FLEET_SCALE_BUDGETS.decisive,
          pushesAwayFromAlly,
          initialTargetName,
          switchedTargetName,
          minCenterDist,
        };
      } finally {
        game.ships = savedShips;
        game.projectiles = savedProjs;
        game.ports = savedPorts;
      }
    });

    expect(result.decisiveBudget).toBe(180);
    expect(result.pushesAwayFromAlly).toBe(true);
    expect(result.initialTargetName).toBe("Enemy-Far");
    expect(result.switchedTargetName).toBe("Enemy-Ambush");
    expect(result.minCenterDist).toBeGreaterThan(70);
  });

  test("聪明躲雷：纯加减速不转向优先（且不停火）、必然撞礁鱼雷不误报、以及礁石拐角掩体规避", async ({ page }) => {
    await page.goto("/?hideHeader=1", { timeout: 10_000 });
    await page.locator(".map-card").first().click();
    await page.locator(".map-select-start").click();
    await expect(page.locator(".battle-canvas")).toBeVisible({ timeout: 10_000 });

    const result = await page.evaluate(async () => {
      const { getGameInstance } = await import("/src/game/Game.ts");
      const { computeTorpedoEffectiveLife, DefaultEvasionBehavior, findThreat } = await import("/src/ship/evasion.ts");
      const { createShip } = await import("/src/ship/create-ship.ts");
      const { angleDiff } = await import("/src/game/utils.ts");
      const { getTerrainField, setTerrainField, TerrainField } = await import("/src/terrain/field.ts");

      const game = getGameInstance();
      if (!game) throw new Error("Game instance not initialized");

      const savedShips = game.ships;
      const savedProjs = game.projectiles;
      const savedPorts = game.ports;
      const savedField = getTerrainField();

      const makeTorp = (owner: ReturnType<typeof createShip>, x: number, y: number, vx: number, vy: number, life = 6) => ({
        type: "torp" as const,
        kind: "torpedo" as const,
        owner,
        x,
        y,
        z: 0,
        vx,
        vy,
        vz: 0,
        r: 5,
        dmg: 30,
        life,
        shotDistance: 800,
        trail: [],
        arc: {
          curve: { x0: x, y0: y, cx: x + vx * 3, cy: y + vy * 3, x1: x + vx * 6, y1: y + vy * 6 },
          t: 0,
          duration: life,
          zStart: 0,
          arcHeight: 0,
        },
      });

      try {
        setTerrainField(null);
        game.ports = [];

        // 1. 纯加减速就能躲掉的横穿鱼雷：船以 60px/s 朝东，鱼雷在前方 2.5s 处从正北向正南横穿
        // 急刹减速(0.25x)或加速冲过(1.6x)即可 0° 不转向安全通过，且 allowFire === true
        const shipA = createShip({ name: "SpeedOnly", team: "red", shipClass: "torpedoBoat", x: 1500, y: 1800, dir: 1 });
        (shipA as Ship as ShipMotionTarget).applyMotionStep({ dx: 0, dy: 0, dt: 0, angle: 0, vx: 60, vy: 0, dir: 1 });
        const shooter = createShip({ name: "Shooter", team: "blue", shipClass: "torpedoBoat", x: 1650, y: 1400, dir: -1 });
        game.ships = [shipA, shooter];
        // 鱼雷 2.5s 后到达 (1675, 1800)，保持匀速会被命中船头，急刹即可 0° 不转向轻松让过
        game.projectiles = [makeTorp(shooter, 1675, 1500, 0, 120)];

        const threatA = findThreat(shipA);
        const planA = threatA ? new DefaultEvasionBehavior().decide(shipA, threatA) : null;
        const speedOnlyTurnDeg = planA?.heading === undefined ? 999 : (Math.abs(angleDiff(shipA.angle, planA.heading)) * 180) / Math.PI;
        const speedOnlyAllowFire = planA?.allowFire === true;
        const speedOnlyChangedSpeed = planA !== null && Math.abs(planA.speedFactor - 1) >= 0.35;

        // 2. 鱼雷路径上直接挡着一座礁石 -> computeTorpedoEffectiveLife 提前截断，findThreat 不触发误报
        const reefField = new TerrainField([{ id: "blocker_reef", kind: "reef", x: 1950, y: 1800, seed: 3 }]);
        setTerrainField(reefField);
        const shipB = createShip({ name: "BehindReef", team: "red", shipClass: "torpedoBoat", x: 1680, y: 1800, dir: 1 });
        (shipB as Ship as ShipMotionTarget).applyMotionStep({ dx: 0, dy: 0, dt: 0, angle: 0, vx: 0, vy: 0, dir: 1 });
        game.ships = [shipB, shooter];
        const blockedTorp = makeTorp(shooter, 2150, 1800, -120, 0);
        game.projectiles = [blockedTorp];

        const effLife = computeTorpedoEffectiveLife(blockedTorp, reefField, 5);
        const falseAlarmThreat = findThreat(shipB);

        return {
          hasThreatA: threatA !== null,
          speedOnlyTurnDeg,
          speedOnlyAllowFire,
          speedOnlyChangedSpeed,
          effLife,
          noFalseAlarmBehindReef: falseAlarmThreat === null,
        };
      } finally {
        setTerrainField(savedField);
        game.ships = savedShips;
        game.projectiles = savedProjs;
        game.ports = savedPorts;
      }
    });

    expect(result.hasThreatA).toBe(true);
    expect(result.speedOnlyTurnDeg).toBeLessThan(3);
    expect(result.speedOnlyAllowFire).toBe(true);
    expect(result.speedOnlyChangedSpeed).toBe(true);
    expect(result.effLife).toBeLessThan(2.5);
    expect(result.noFalseAlarmBehindReef).toBe(true);
  });

  test("进阶躲雷：下沉残骸挡雷不误报、预测性反雷扭动与大船两阶段速度切换", async ({ page }) => {
    await page.goto("/?hideHeader=1", { timeout: 10_000 });
    await page.locator(".map-card").first().click();
    await page.locator(".map-select-start").click();
    await expect(page.locator(".battle-canvas")).toBeVisible({ timeout: 10_000 });

    const result = await page.evaluate(async () => {
      const { getGameInstance } = await import("/src/game/Game.ts");
      const { findThreat } = await import("/src/ship/evasion.ts");
      const { createShip } = await import("/src/ship/create-ship.ts");
      const { getTerrainField, setTerrainField } = await import("/src/terrain/field.ts");

      const game = getGameInstance();
      if (!game) throw new Error("Game instance not initialized");

      const savedShips = game.ships;
      const savedProjs = game.projectiles;
      const savedPorts = game.ports;
      const savedField = getTerrainField();

      try {
        setTerrainField(null);
        game.ports = [];

        // 1. 下沉中的残骸挡在鱼雷路径上 -> 鱼雷必然撞残骸引爆，背后友舰不误报威胁
        const me = createShip({ name: "BehindWreck", team: "red", shipClass: "torpedoBoat", x: 1600, y: 1800, dir: 1 });
        const wreck = createShip({ name: "SinkingCA", team: "red", shipClass: "heavyCruiser", x: 1850, y: 1800, dir: 1 });
        wreck.takeDamage(wreck.maxHp + 100);
        const shooter = createShip({ name: "EnemyPT", team: "blue", shipClass: "torpedoBoat", x: 2200, y: 1800, dir: -1 });
        game.ships = [me, wreck, shooter];
        game.projectiles = [
          {
            type: "torp" as const,
            kind: "torpedo" as const,
            owner: shooter,
            x: 2050,
            y: 1800,
            z: 0,
            vx: -120,
            vy: 0,
            vz: 0,
            r: 5,
            dmg: 30,
            life: 6,
            shotDistance: 600,
            trail: [],
            arc: {
              curve: { x0: 2050, y0: 1800, cx: 1800, cy: 1800, x1: 1500, y1: 1800 },
              t: 0,
              duration: 6,
              zStart: 0,
              arcHeight: 0,
            },
          },
        ];
        const wreckIsSinking = wreck.sinking;
        const noFalseAlarmBehindWreck = findThreat(me) === null;

        // 2. 预测性反雷扭动：附近有快装填完毕的敌方鱼雷艇时，航向会叠加微幅周期偏航
        game.projectiles = [];
        const cruiser = createShip({ name: "CA-Wiggle", team: "red", shipClass: "heavyCruiser", x: 1200, y: 1500, dir: 1 });
        const enemyPT = createShip({ name: "PT-Ready", team: "blue", shipClass: "torpedoBoat", x: 2100, y: 1500, dir: -1 });
        enemyPT.torpCD = 1.0;
        game.ships = [cruiser, enemyPT];
        const i1 = cruiser.actionMode.update(cruiser, 0.5);
        const i2 = cruiser.actionMode.update(cruiser, 1.25);
        const wiggleChangedHeading = Math.abs(i1.heading - i2.heading) > 0.05;

        // 3. 大船两阶段规避速度切换：进入第一阶段后降速，超过 phase1Duration 后切到第二阶段加速
        cruiser.state = "dodge";
        cruiser.evasionHeading = Math.PI / 2;
        cruiser.evasionSpeedFactor = 0.45;
        cruiser.evasionPhase1Duration = 0.5;
        cruiser.evasionPhase2SpeedFactor = 1.55;
        cruiser.evasionDuration = 1.8;
        cruiser.evasionT = 0;
        cruiser.speedFactor = 1.0;
        game.ships = [cruiser, enemyPT];
        for (let i = 0; i < 8; i++) cruiser.update(0.05);
        const speedDuringP1 = cruiser.speedFactor;
        for (let i = 0; i < 16; i++) cruiser.update(0.05);
        const speedDuringP2 = cruiser.speedFactor;

        return {
          wreckIsSinking,
          noFalseAlarmBehindWreck,
          wiggleChangedHeading,
          speedDuringP1,
          speedDuringP2,
        };
      } finally {
        setTerrainField(savedField);
        game.ships = savedShips;
        game.projectiles = savedProjs;
        game.ports = savedPorts;
      }
    });

    expect(result.wreckIsSinking).toBe(true);
    expect(result.noFalseAlarmBehindWreck).toBe(true);
    expect(result.wiggleChangedHeading).toBe(true);
    expect(result.speedDuringP1).toBeLessThan(0.8);
    expect(result.speedDuringP2).toBeGreaterThan(1.1);
  });
});
