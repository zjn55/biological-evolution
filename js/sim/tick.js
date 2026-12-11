/* 演化 · 单步调度
 * 把“0.1 秒一步”的编排从世界数据层里拿出来：world 只负责数据与日结算，
 * sim 层负责决定每一步先做什么。依赖方向保持 sim -> world。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const C = EV.CFG;
  const U = EV.util;

  EV.Sim = {
    tick(w, dt) {
      w.time += dt;
      /* 地形编辑后，把缓存的食物栖息地编码一次性刷新，避免逐候选扫描地形。 */
      if (w.terrain.surfaceDirty) {
        EV.Terrain.rebuildSurface(w.terrain);
        EV.World.refreshHabitats(w);
      }
      const hz = Math.max(2, Number(EV.P.behaviorHz) || 10);
      const dHz = U.clamp(Number(EV.P.decisionHz) || 1, 0.05, hz);
      /* 决策按批轮转：每只动物约每 1/dHz 秒决策一次。
       * 10 Hz 行为 + 1 Hz 决策 = 10 批，与旧版节奏完全一致。 */
      const batchCount = U.clamp(Math.round(hz / dHz), 1, 240);
      const step = w.stepIndex % batchCount;
      w.stepIndex++;

      EV.Grid.rebuild(w.grids.animals, w.animals.x, w.animals.y, w.animals.alive, w.animals.cap);
      if (w.grids.seeds) EV.Grid.rebuild(w.grids.seeds, w.seeds.x, w.seeds.y, w.seeds.alive, w.seeds.cap);

      EV.Behavior.decideBatch(w, step, batchCount);
      EV.SimSeed.stepAll(w, dt);
      EV.SimAnimal.stepAll(w, dt);

      /* 植物生理按 0.5 模拟秒批量推进；慢档水竞争每 1 模拟秒执行。
       * 植物不需要动物那样的 5Hz 反应；高倍速下这是最大的一块 CPU。 */
      w._plantDt = (w._plantDt || 0) + dt;
      if (w._plantDt >= 0.5) {
        EV.SimPlant.stepAll(w, w._plantDt);
        w._plantDt = 0;
      }
      w._plantSlowT = (w._plantSlowT || 0) + dt;
      if (w._plantSlowT >= 1.0) {
        w._plantSlowT = 0;
        EV.Grid.rebuild(w.grids.plants, w.plants.x, w.plants.y, w.plants.alive, w.plants.cap);
        EV.Grid.rebuild(w.grids.corpses, w.corpses.x, w.corpses.y, w.corpses.alive, w.corpses.cap);
        EV.SimPlant.slowAll(w);
      }

      const newDay = 1 + Math.floor(w.time / C.DAY);
      if (newDay !== w.day) {
        w.day = newDay;
        EV.World.dayTick(w);
      }
    }
  };
})();
