# 海军造船局（Naval Shipyard）架构与蓝图系统文档

本文档定义 **Capital Ship Web**「海军造船局」系统的整体架构：将舰船、火炮军械与岛屿海图从硬编码耦合平滑演进为**纯数据 JSON 规格（Spec）**与**玩家可定制蓝图（Blueprint）**，为可视化造船工坊与后续数据库（DB）入库奠定基础。

---

## 一、系统定位与核心术语

- **系统名称**：**海军造船局（Naval Shipyard）**（规划路由：`/shipyard`）
- **设计哲学**：「**能造船、能调军械、能捏海图，但绝不到像素级**」——由底层程序化几何母版守住二战低多边形军舰与海岛的比例美感，向 JSON 与玩家开放**语义化拼装、导轨吸附与物理交换滑块**。
- **两级数据模型约定**：
  - **`Spec`（纯数据规格层，已落地）**：`ShipClassSpec`、`TurretSpec`、`MapSpec`。100% `JSON.stringify / parse` 无损往返，带 `schemaVersion: 1`，驱动 3D 渲染、战斗仿真、2D 侧视剪影与合法性校验。
  - **`Blueprint`（玩家蓝图配方层，面向编辑器与 DB JSONB）**：仅存储玩家选定的舰体底盘、导轨挂载槽位、±15% 约束滑块系数与随机种子（单条 `< 1KB`），由加载器通过吨位与造价公式派生运行时 `Spec`，天然防篡改、易迁移。

---

## 二、三层分离架构（代码 vs JSON 的黄金分界线）

```
┌────────────────────────────────────────────────────────────────────────┐
│ 顶层：海军造船局玩家蓝图 (Blueprint JSON / LocalStorage / DB JSONB)    │
│ - 舰体底盘选择 + 宏观滑块 + 纵向导轨武器挂载 + 火炮倍径微调 + 岛屿种子 │
│ - 加载时经吨位/排水量/石油钢铁造价公式派生，绝不信任手写极端战斗数值   │
├────────────────────────────────────────────────────────────────────────┤
│ 中层：自包含纯数据规格层 (Serializable Spec JSON, schemaVersion: 1)    │
│ - 角度统一为度 (Deg)，无 Math.PI / 全局常量 / 类实例引用               │
│ - 消除手工耦合：岸线极坐标自动吸附 (attachTo)、背负炮塔自动装甲座台    │
├────────────────────────────────────────────────────────────────────────┤
│ 底层：程序化几何母版 & 物理法则 (TypeScript Code)                      │
│ - Babylon 低多边形网格（船体放样、127/152/203mm 炮室棱柱、三脚塔桅）   │
│ - 1/2/3 点 SDF 海岸线融合、弦向法线贴岸解算、甲板干涉与射界遮挡几何    │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 三、已落地的纯数据协议与去耦合机制（第一步 & 第二步）

### 1. 舰船规格纯数据化与甲板自动几何解算

相关模块：
- 舰种纯数据表：[src/ship/ship-class.ts](../src/ship/ship-class.ts)、[src/ship/cruiser-specs.ts](../src/ship/cruiser-specs.ts)、[src/ship/hull-spec.ts](../src/ship/hull-spec.ts)
- 甲板几何解算（底座 / 干涉 / 射界）：[src/ship/deck-layout.ts](../src/ship/deck-layout.ts)
- JSON 校验与序列化：[src/ship/ship-spec-json.ts](../src/ship/ship-spec-json.ts)

核心能力：
1. **100% 纯 JSON 字面量（`schemaVersion: 1`）**：
   - 全部 5 种内置舰级（`torpedoBoat` PT / `frigate` DE / `destroyer` DD / `lightCruiser` CL / `heavyCruiser` CA）彻底剥离 `Math.PI` 与 `P.normalFactor`。
   - 所有角度统一采用**角度制**：炮塔射界 `halfArcDeg`（默认 `126`）、烟囱后倾角 `rakeDeg`、鱼雷管/副炮/水上机偏角 `yawDeg`。
2. **背负式炮塔自动装甲座台（`pedestal: "auto"`）**：
   - 过去在 `turrets` 设置 `zLift` 后，必须在 `hull.modules` 相同 `xRatio` 处手工补一块 `box` 底座，挪动炮塔即悬空。
   - 现在高位炮塔（`zLift > 0` 且无 `mountOn`）默认按 `pedestal: "auto"` 由 `resolveAutoTurretPedestals()` 根据炮座有效直径与舰宽自动生成同色装甲座台，随炮塔位置、缩放、高度实时联动（亦支持 `"none"` 或传入 `{ len, widRatio, height }` 微调）。
3. **炮塔挂载甲板室高度继承（`turrets[i].mountOn`）**：
   - 如弗莱彻级驱逐舰后部的 3 号（Q）、4 号（X）主炮直接声明 `mountOn: "aftHouse"`，自动继承后高台顶面高度，无需重复手写 `zLift`。
4. **甲板穿模干涉与后向射界遮挡自动计算**：
   - `checkShipDeckInterference(spec)` 自动拦截并报告三类非法布局：**炮圈躯干重叠（`turret_overlap`）**、**同向紧邻炮塔背负高度差不足（`superfiring_clearance`）**、**主炮与高层上层建筑穿模（`module_overlap`）**，已集成进 `validateShipClassSpec()`。
   - `analyzeShipTurretArcs(spec)` 与 `resolveEffectiveTurretHalfArcRad(spec, i)` 自动根据舰桥、烟囱及相邻同层炮塔的三维包围盒裁剪后半球无遮挡切角（帧循环基于 `WeakMap` 缓存，`O(1)` 零分配），并输出正前向狭窄遮挡提示角 `forwardShadowHalfDeg` 供造船局编辑器 Gizmo 展示。

---

### 2. 海图规格纯数据化与岸线极坐标自动贴岸

相关模块：
- 岸线极坐标自动贴岸解算：[src/terrain/coast-attach.ts](../src/terrain/coast-attach.ts)
- 地形摆位与风格注册表：[src/terrain/layout.ts](../src/terrain/layout.ts)、[src/terrain/style-registry.ts](../src/terrain/style-registry.ts)
- 海图规格与 JSON 校验：[src/map/GameMap.ts](../src/map/GameMap.ts)、[src/map/map-spec-json.ts](../src/map/map-spec-json.ts)

核心能力：
1. **地形风格字符串化（`styleId`）**：
   - `MapSpec` 以 `"tropical" | "boreal-volcanic"` 纯字符串记录地貌风格，通过 `getTerrainStyle(styleId)` 解析，彻底解耦类实例。
2. **干掉五位小数手工贴岸（`attachTo + coastAngleDeg`）**：
   - 过去船厂需手工微调 `{ u: 0.26211, v: 0.35918, rotation: -0.037 }`，宿主岛屿一旦改 `scale` 或换 `seed` 立即报错。
   - 现在船厂直接绑定宿主岛屿与极角：
     ```json
     { "id": "red_base", "kind": "island", "u": 0.21, "v": 0.34, "scale": 2.1, "seed": 2 },
     { "kind": "shipyard", "attachTo": "red_base", "coastAngleDeg": 9, "team": "red" }
     ```
   - `resolveShipyardOnIslandCoast()` 自动沿极角射线二分定位 `SDF = 0` 海岸线点，经码头跨度弦向配平滤除高频岸线抖动算出面海外法线 `rotation`，并将码头/船坞接缝推入陆水净空最优窗口——宿主岛屿任意缩放、平移或更换 `seed`，港口始终严丝合缝贴岸面海。
3. **限制区出生地船厂自动回填**：
   - `MapZone` 只需声明 `spawn: { x: 0, y: 0 }`（表示从本方港口出港），`GameMap` 构造期通过 `hydrateZonesWithTerrainShipyards()` 自动从解算后的地形船厂绑定出生地坐标，消除海图 JSON 中同一座船厂坐标写两遍的冗余。

---

## 四、第三步已落地：纯 Babylon「海军造船局」（`/shipyard`）与后续拓展

### 1. 已落地的纯 Babylon 海军造船局架构（零 React DOM 面板，未来可直接接入主游戏）
全部造船局核心位于独立目录 `src/shipyard/`，采用 **100% 纯 Babylon 3D 视口 + 纯 Babylon GUI 面板**，路由页仅作极薄 Canvas 宿主：
- **蓝图持久化与吨位造价估算（[src/shipyard/blueprint-store.ts](../src/shipyard/blueprint-store.ts)）**：
  - `estimateShipMetrics(spec)` 按舰体排水体积、炮塔口径重量与巡航功率实时估算 **标准排水量（t）、钢铁造价、石油造价、建议编队预算、全舰炮管数与理论 DPS**；
  - 通过 `localStorage` 持久化自定义蓝图，并在应用启动期（`src/main.tsx`）自动 `hydrateCustomBlueprints()` 写入全局 `shipClassRegistry`，保存后的新船立即可参与编队与实战。
- **纯 Babylon 3D 干船坞视口（[src/shipyard/shipyard-scene.ts](../src/shipyard/shipyard-scene.ts)）**：
  - 360° 阻尼透视轨道相机 + 四组快捷视角（斜角 / 侧视 / 俯视 / 舰首）、滚轮缩放与双击复位；
  - 复用主游戏同一套 `createShipHullMesh` / `createTurret3D` 渲染管线实时重建舰体与背负装甲座台；
  - 实时绘制选中炮塔的 **绿色有效射界扇区**、**橙红色遮挡裁剪扇区**、**红色脉动甲板干涉警示环** 与尺寸参考网格，支持点击 3D 炮塔直接选中槽位与全舰主炮射界扫掠演练。
- **纯 Babylon GUI 控制面板（[src/shipyard/shipyard-gui.ts](../src/shipyard/shipyard-gui.ts)、[src/shipyard/ShipyardPage.tsx](../src/shipyard/ShipyardPage.tsx)）**：
  - 左侧三标签页（`舰体` / `主炮` / `蓝图`）+ 顶部视角工具条 + 底部实时指标与甲板校验条，支持舰体尺寸/首楼/航速/血量调节、主炮增删与 7 种口径切换、导轨位置/背负抬升/射界配置以及 JSON 导出、导入与剪贴板复制。

### 2. 后续深化：军械微调曲线与 DB（Postgres `jsonb`）生态
- **军械局物理交换微调曲线**：火炮身管倍径微调（缩放 `barrelLen` 联动弹速/射程/转速）、弹道装定倾向（低伸平射 vs 高抛跨岛吊射）、鱼雷航速/射程氧气装定。
- **主游戏无缝嵌入**：待大厅与选船页统一重构为纯 Babylon 场景后，直接复用 `createShipyardScene` + `createShipyardGui` 在主游戏内无缝切入干船坞，无需维护 DOM 浮层。
- **进 DB 后的高阶玩法延展**：
  1. **《海军条约》主题赛季**：房间/赛季下发条约 JSON（如 `单舰排水量 ≤ 2500t，主炮口径 ≤ 152mm`），玩家在条约框架下博弈特化舰型。
  2. **模块化部位损毁**：直接复用 `hull.modules` 与 `turrets` 坐标判定落点——击中烟囱冒黑烟降速、击中单座主炮塔哑火待修、击中舰桥重置校射收束。
  3. **自带蓝图元数据的侧视剪影海报分享**：利用 `ShipSideSvg` 导出军舰参数海报 PNG，内嵌数百字节的 Blueprint 短码，拖图入坞一键复原 3D 战舰。
  4. **吃水深度（`draft`）与浅滩海峡联动**：重甲深吃水主力舰无法穿越浅水珊瑚水道，玩家专门减重设计的浅吃水驱逐舰可穿插浅滩奇袭敌后船厂。
  5. **异步「幽灵舰队驻防」**：DB 存储玩家舰队蓝图 + 简要 AI 交战教条 + 自定义种子海图（`< 2KB`），无需重度实时同步即可支撑玩家异步攻防挑战。

---

## 五、演进里程碑状态

- [x] **第一步：纯数据清洗与 JSON 无损序列化**（`ShipClassSpec` / `MapSpec` `schemaVersion: 1`、角度制、风格注册表、JSON 往返校验）
- [x] **第二步：消解两处手工几何耦合**（`coast-attach.ts` 船厂极坐标自动贴岸 + `GameMap` 出生地自动绑定；`deck-layout.ts` 背负炮塔自动底座、`mountOn` 高度继承、甲板穿模干涉与射界遮挡解算）
- [x] **第三步：上线纯 Babylon「海军造船局」（`/shipyard`）**（Babylon 3D 干船坞视口 + 射界/干涉 Gizmo + 纯 Babylon GUI 三页签面板 + 吨位/石油/钢铁造价估算 + LocalStorage 持久化与 JSON 导入导出）
- [ ] **第四步：军械微调曲线与主游戏纯 Babylon 大厅整合 / DB 入库**
