# terrain 模块说明

岛屿 / 礁石 / 船厂均使用 Babylon 原生 3D 网格 + 顶点色；玩法层（碰撞、摆船、进厂补给、船厂落位校验）走纯 2D 数学数据；船厂落位在地图加载时校验，配置错误直接抛 `MapConfigError`。

## 1. 核心设计原则

1. **真实 3D 网格 + 顶点色，不用 Canvas 贴图**
   斜视角与透视相机下贴图会变成海面纸片。地物直接构建带高度与坡面体积的网格，并将配色烘入顶点色，配合浅滩裙边与 3D 岩石/植被修饰物。
2. **玩法层与渲染层分离**
   碰撞、摆船、进厂检测、船厂落位校验全部依赖纯数学数据（`TerrainField` / `TerrainItem` / `coastline.ts` / `TerrainStyle`），不依赖 Babylon，可独立测试与校验。
3. **岸线与船厂占地同源**
   - 岛屿 3D 网格、浅滩裙边、小地图、岸线碰撞（`terrainRadiusAt`）、船厂落位校验共用 `coastline.ts` 的 SDF 与 `islandRadiusAt()`。
   - `shipyard-zone.ts` 统一定义船厂陆域占地（`SHIPYARD_LAND_BOXES`）与船坞检测区（`SHIPYARD_ZONE`），供 3D 网格、小地图与校验器共同引用。
4. **风格驱动地貌与生态**
   地图通过 `TerrainStyle`（`style-tropical.ts` / `style-boreal.ts`）注入调色板、山脊/断崖轮廓参数与植被类型（热带椰林 / 寒带冷杉），渲染层、小地图、修饰物共用同一份风格定义。

## 2. 目录与职责

```text
src/terrain/
  index.ts          // barrel 导出
  types.ts          // TerrainKind、TerrainItem、TerrainBounds（纯数据）
  spec.ts           // TERRAIN_SPECS：基准半径、高度、solid、碰撞半径、默认配色
  style.ts          // TerrainStyle / TerrainPalette / TerrainStyleProfile 抽象定义
  style-tropical.ts // TROPICAL_STYLE：热带海岛调色板与椰林配置
  style-boreal.ts   // BOREAL_VOLCANIC_STYLE：寒带玄武岩调色板与冷杉配置
  style-registry.ts // TerrainStyleId ("tropical" | "boreal-volcanic") 注册表，供纯数据海图 JSON 解析风格
  coastline.ts      // 1/2/3 点骨架 SDF 势场、平滑并集 smin、islandRadiusAt()
  coast-attach.ts   // 岸线设施极坐标自动贴岸解算（attachTo + coastAngleDeg → 海岸交点、弦向法线与净空微调）
  layout.ts         // 归一化摆位（u/v）与岸线极坐标绑定（attachTo）、三张地图布局、createTerrainItems()
  shipyard-zone.ts  // 船厂陆域占地、船坞矩形、本地 ↔ 世界坐标换算
  shipyard-check.ts // 船厂落位校验：陆域在陆、船坞在水、接缝贴岸
  field.ts          // TerrainField：陆地查询、terrainRadiusAt、进厂检测、避让
  island.ts         // 岛屿 3D 网格、浅滩裙边网格与材质
  reef.ts           // 礁石 3D 网格、浅滩裙边网格与材质
  shipyard.ts       // 船厂主体、动态吊车、阵营旗帜网格与材质
  props.ts          // 海岸巨石、露头岩、土壤/砾石堆（ThinInstance 批量绘制）
  foliage.ts        // 椰树 / 冷杉与灌木丛（ThinInstance 批量绘制）
  render.ts         // TerrainRender：静态合批、ThinInstance 装配、港口受击/沉没状态同步
```

## 3. 坐标与旋转约定

- **世界坐标**：原点左上，**Y 向下**，1 世界单位 ≈ 1 屏幕像素。
- **场景坐标**：原点居中，**Y 向上**，由 `babylon/coords.ts` 的 `worldToScene()` 换算。
- **高度轴（Z）**：海平面为 XY 平面，相机在 `-Z` 看向 `+Z`，越高则 Z 越小（岛屿从 `0` 抬升至 `-height`）。
- **平面旋转**：世界角度以 Y 向下、顺时针为正；应用到 Babylon 网格时必须取反：

```ts
mesh.rotation.z = -(item.rotation ?? 0);
```

> 船厂的本地 `+X` 指向水面（船坞），`-X` 指向陆地（码头）。`terrainRadiusAt()` 在反算岛屿局部角度时也做了对应符号翻转，保证主场景、小地图与碰撞朝向一致。

## 4. 地形数据、骨架与摆位

- `coastline.ts` 根据 `seed` 个位数生成 1 / 2 / 3 个控制点骨架（`IslandLobe`），通过多项式平滑并集 `smin` 与高频岸线噪声形成海湾、山鞍与不规则岸线，并缓存轮廓采样。
- `layout.ts` 使用归一化坐标 `u/v`（`0..1`）放置岛礁，并通过 `attachTo + coastAngleDeg` 将船厂自动吸附在宿主岛屿指定极角的海岸线上，定义三张内置地图布局：
  - `DEFAULT_TERRAIN_LAYOUT`（双子岛）
  - `STRAIT_TERRAIN_LAYOUT`（中央海峡，仅红方有港口）
  - `ARCHIPELAGO_TERRAIN_LAYOUT`（群岛浅滩）
- `createTerrainItems(worldWidth, worldHeight, layout)` 分两阶段将岛礁摆位与岸线吸附船厂展开为世界坐标的 `TerrainItem[]`。

## 5. 船厂与进厂机制

### 5.1 结构与碰撞

- 陆域设施（码头、船台/仓库、吊车基座）由 `SHIPYARD_LAND_BOXES` 定义；船坞检测区由 `SHIPYARD_ZONE` 定义。
- 船厂整体 `solid = false`，靠陆侧由岛屿碰撞阻挡，靠海侧船坞允许舰船驶入。
- 船厂在渲染层拆为静态主体（支持 `TerrainPortState` 的 `hitFlash` 与 `alive` 摧毁表现）以及动态旋转的吊车臂与阵营旗帜。

### 5.2 进厂检测与游戏效果

`TerrainField.checkShipyard(x, y)` 返回：

| 字段       | 含义           | 判定                                      |
| ---------- | -------------- | ----------------------------------------- |
| `inZone`   | 在船坞检测区内 | 船心落在 `shipyardZoneLocal()` 旋转矩形内 |
| `onWater`  | 处于可航行水域 | 船心不在任何 `solid` 地物碰撞内           |
| `nearLand` | 靠岸足够近     | 到最近岸线距离 ≤ `QUAY_RANGE`（150）      |
| `docked`   | 成功进厂       | `inZone && onWater && nearLand`           |

[ship-effects.ts](file:///g:/project/capital-ship-web/src/ship/ship-effects.ts) 的 `updateDockSupport()` 已接入该检测：舰船停靠己方存活船坞时，持续回血（`15/s`）并加速鱼雷装填（额外 `0.5s/s`）。

### 5.3 落位校验（地图加载期）

`GameMap` 初始化时会调用 `validateTerrainLayout()`，使用解析岸线采样检验三项约束，失败则直接抛出 `MapConfigError`：

1. **陆域在陆**：`SHIPYARD_LAND_BOXES` 采样点落在岛屿内（默认允许 8 单位余量）。
2. **船坞在水**：`SHIPYARD_ZONE` 采样点避开所有 `solid` 碰撞半径及实际海岸线。
3. **接缝贴岸**：陆域外缘与船坞内缘共用同一条接缝边，且接缝到实际岸线偏差在阈值内（默认 18）。

## 6. 碰撞、避让与弹道

| 场景            | 负责模块与方式                                                                                                                          |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 贴岸推出        | `game/collision.ts`：舰船胶囊 vs `terrainRadiusAt()`                                                                                    |
| 提前转向避让    | `TerrainField.avoidAngle()` / `avoidSide()`（前视 `TERRAIN_AVOID_LOOK_AHEAD = 170`，全周尝试 `0 / ±25°..±180°` 并优先贴近当前航向一侧） |
| 炮弹 / 鱼雷阻挡 | `weapons/update.ts` 与 `weapons/torpedo-volley.ts` 查询 `field.isBlockedCircle()`                                                       |

## 7. 渲染与性能优化

- **渲染分组**：地物固定在 `TERRAIN_RENDERING_GROUP = 1`（与舰船同组，位于组 0 海面之上）。
- **静态合批**：`render.ts` 将同类岛屿/礁石的顶点变换烘入世界坐标后合并为单个静态网格，并分别生成浅滩裙边网格。
- **ThinInstance 批量绘制**：`props.ts`（巨石、露头岩、土堆）与 `foliage.ts`（树木、灌木）对每种原型仅保留 1 份几何体，通过 ThinInstance 一次 DrawCall 绘制全图；摆位时通过 `isBlockedByShipyard()` 自动避开船厂区域。

## 8. 校验与后续 TODO

### 常用检查命令

```bash
pnpm lint      # oxfmt --check + oxlint + tsc --noEmit
pnpm build
```

### 后续演进方向

1. **礁石水下结构**：为礁石补充水下礁盘过渡几何，提升斜视角观感。
2. **船厂细节与残骸**：补充龙门吊、滑道、堆场，以及港口被摧毁后的残骸形态替换。
3. **精确多边形碰撞**：用沿 `coastline.ts` 轮廓的多边形/有向距离场替代径向碰撞采样，减少岛屿边缘余量。
4. **空间索引**：当大地图地物数量显著增加时，为 `TerrainField` 增加网格/四叉树空间索引。
5. **Playground**：补充 `TestTerrain.tsx` 调试页，便于独立预览 `TerrainStyle` 与 `layout` 效果。
