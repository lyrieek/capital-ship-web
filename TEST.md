# 测试说明与测试补充计划（TEST.md）

本文档说明当前项目已落地的端到端测试与性能基线检查方式，以及后续补充**单元测试**、**仿真集成测试**与**端到端场景测试**的实施计划。

---

## 一、当前测试体系

### 1. 环境与配置
- **测试框架**：`@playwright/test`
- **配置文件**：[playwright.config.ts](playwright.config.ts)
  - 测试目录：`./tests`
  - 浏览器：`channel: "msedge"`，无头模式（`headless: true`），启用 WebGL（`--enable-webgl --ignore-gpu-blocklist`）
  - 视口：`1680 × 980`
  - Dev Server：`node ./node_modules/vite/bin/vite.js --port 4173`（超时 30s，复用已有服务）

### 2. 现有集成测试用例（[tests/e2e.spec.ts](tests/e2e.spec.ts)）

| 用例 | 覆盖内容 | 关键断言 |
| :--- | :--- | :--- |
| **导航栏显隐与画布自适应** | 访问 `/?hideHeader=1`，进入第一张地图后按 `Ctrl+B` 切换 `.app-header` | 隐藏时节点数为 0；显示后 `.battle-canvas` 高度同步缩小；再次按 `Ctrl+B` 后高度恢复 |
| **三张地图加载与性能基线** | 依次加载「双子岛」「中央海峡」「群岛浅滩」，等待 `perf.ts` 刷新稳态指标 | `fps >= 45`、`drawCalls <= 80`、`simMs <= 10`、`renderSyncMs <= 10`、`minimapMs <= 10`；`pageerror`、`console.error` 及 Babylon GUI 警告均为空 |
| **HUD MSAA 复选框实时切换** | 在战斗画面点击镜头滑块左侧的 `MSAA` 复选框两次 | 通过 `gl.getContextAttributes().antialias` 轮询验证 `false → true → false`，且无页面错误或 GUI 警告 |

### 3. 运行命令

```bash
# 运行全部 Playwright 端到端测试（无头模式）
pnpm exec playwright test

# 有界面模式运行（方便观察 3D 画面与交互）
node ./node_modules/@playwright/test/cli.js test --headed

# 打开 Playwright UI 交互式调试器
node ./node_modules/@playwright/test/cli.js test --ui

# 静态代码与类型检查（建议每次提交前执行）
pnpm lint
```

### 4. Playground 交互式调试页面
除自动化测试外，开发阶段可通过以下路由对单一子系统进行隔离调试：
- `/hud`：Babylon GUI 控件、提示弹窗与 HUD 布局测试
- `/expanse`：浅海 / 深海着色器参数与光照方向测试
- `/weapons`：主炮/鱼雷弹道、齐射、弯度与落水粒子测试
- `/ship`：护卫舰 / 鱼雷艇建模与 AI 行动模式对比测试

---

## 二、测试缺口分析

当前只有 3 个浏览器级 E2E 测试，尚缺少快速、确定性的底层逻辑与仿真回归保护，主要缺口如下：
1. **无纯逻辑单元测试**：地形 SDF、船厂贴岸校验、地图限制区边界、视口等比缩放、弹道与友伤判定、舰船转向/避让逻辑均未独立覆盖，重构时只能靠人工打开浏览器或 E2E 兜底。
2. **E2E 交互覆盖较浅**：尚未覆盖选图页舰队编成（`速战 / 会战 / 决战`、跨队调动）、战局内左键/Shift 多选、右键移动、`F` 键集火、小地图拖拽、速率切换（`1x / 2x`）与战斗结束结算面板。
3. **缺少 CI 统一命令**：`package.json` 尚未注册 `test`、`test:unit`、`test:e2e` 脚本。

---

## 三、补充测试与单测计划

### 阶段 1：引入单元测试框架并覆盖纯数学/纯数据模块（优先级：高）

- **工具选型**：引入 `vitest`（与现有 Vite 8 配置无缝共享路径解析与 TypeScript 支持，无需额外编译配置），在 `package.json` 增加：
  - `"test:unit": "vitest run"`
  - `"test:e2e": "playwright test"`
  - `"test": "pnpm test:unit && pnpm test:e2e"`
- **目标模块与测试用例**：
  1. **地形几何与船厂校验（`src/terrain/`）**
     - `coastline.ts`：验证 1/2/3 点控制点生成与平均半径归一化（`avgRadius ≈ 1`）；验证 `islandSdfNormalized` 在岸线点附近趋近 0；验证 `islandRadiusAt`、`getIslandContour`、`getIslandMaxRadiusRatio` 缓存与一致性。
     - `shipyard-check.ts`：构造「悬空出海」「深入内陆」「旋转反了」的错误船厂案例，断言 `validateTerrainLayout` 能准确报错；遍历所有内置地图 layouts 断言 100% 通过校验且所有实心岛礁最小净空大于安全阈值（无重叠）。
  2. **地图与限制区（`src/map/`）**
     - `RestrictArea.ts` / `GameMap.ts`：校验 `resolveZoneSpawn` 在 `spawn=(0,0)` 时正确回退到 `shipyard`；缺失 `shipyard`、边界反转（`maxX <= minX`）或出生点越界时抛出 `MapConfigError`。
     - 三张内置地图（`DefaultMap`、`StraitMap`、`ArchipelagoMap`）：验证 `new` 构造不抛错、红蓝限制区各 1 个、出生点在合法水域。
  3. **视口、编队与坐标换算（`src/game/`、`src/babylon/coords.ts`）**
     - `viewport.ts`：`fitViewport` 在各种宽高比下严格维持 16:9，低于 `1600 × 900` 返回 `null`。
     - `fleet.ts`：`resizeFleetSelection` 切换档位时保留已选舰船、裁掉超出部分并按偏好补齐；同一艘船不会同时出现在红蓝两队。
     - `coords.ts`：`worldToScene` 与逆变换往返精度一致。
  4. **武器与舰船运动（`src/weapons/`、`src/ship/`）**
     - `trajectory.ts`：`sampleCurvePoints` 起终点准确、曲线采样点数与长度符合预期。
     - `friendly-fire.ts`：同阵营/敌对阵营命中判定边界正确。
     - `bounds.ts` / `locomotion.ts`：舰船贴边限制与转向疲劳衰减在固定 `dt` 步进下不出现 `NaN` 或越界。

### 阶段 2：无头仿真集成测试（优先级：中）

- 在不依赖 WebGL / Babylon 渲染的前提下驱动 `Game` 主循环（或抽离纯模拟步进测试）：
  - **对局推进稳定性**：运行 1800 帧（30 秒模拟时间）无异常、所有存活舰船坐标始终保持在合法海域内、无 `NaN`。
  - **胜负结算状态机**：验证单方全灭后进入弹药结算与 3 秒倒计时，倒计时结束触发 `game.over = true` 且 `BattleRecord` 数据完整；验证双方同时全灭时正确判为平局（`winnerTeam === null`）。

### 阶段 3：扩展 Playwright 端到端测试（优先级：中）

- **选图与编队交互**：切换 `速战 / 会战 / 决战` 档位，验证编队数量上限变化与开始按钮禁用/启用状态。
- **战场核心操作**：
  - 点击/框选舰船后右键点击海面下达移动指令；按 `F` 键触发手动集火；点击 `1x / 2x` 速率切换与 `正交镜头 / 自动俯视` 切换。
  - 在战术小地图画布拖拽，验证视角平滑跳转无报错。
- **全路由冒烟测试**：依次访问 `/hud`、`/expanse`、`/weapons`、`/ship`、`/ships`，断言页面正常渲染且 `pageerror` / `console.error` 为空。
- **性能回归守卫**：保留三图稳态 FPS（`>= 45`）、DrawCall（`<= 80`）及模拟/同步耗时上限，并在开启 MSAA 后验证渲染正常不崩溃。
