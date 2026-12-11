/* 演化 · 种子
 * 种子是植物繁殖的独立中间体：飞散 → 落地 → 吸水 → 发芽。
 * - 不参加植物竞争圈，也不占用植物个体上限；
 * - 自带能量，等待发芽时按基因代谢持续消耗；
 * - 食草动物可以把种子当作食物；
 * - 吸够水并等够发芽时间后，才变成幼苗。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const C = EV.CFG;

  EV.SimSeed = {
    /* 母株在繁殖周期末把体内存着的种子一起抛出去。
     * 这里只负责飞散，不负责产种；产种在 SimPlant.produceSeeds 中逐粒扣能量。 */
    release(w, i) {
      const p = w.plants;
      const buf = p.seedBuf && p.seedBuf[i];
      if (!buf || !buf.length) return 0;
      const g = EV.Genome.get(w.gstore, p.genome[i]);
      if (!g) return 0;
      let released = 0;
      while (buf.length) {
        const item = buf[0];
        const base = Math.atan2(p.y[i] - w.height * 0.5, p.x[i] - w.width * 0.5);
        const angle = base + (w.rng.next() - 0.5) * Math.PI * 0.85;
        const dist = item.dispersal * (0.35 + 0.65 * w.rng.next());
        const flight = Math.max(0.15, C.SEED_FLIGHT_TIME);
        const sx = p.x[i] + Math.cos(angle) * 3;
        const sy = p.y[i] + Math.sin(angle) * 3;
        const itemG = EV.Genome.get(w.gstore, item.genome);
        if (!itemG) { EV.Genome.release(w.gstore, item.genome); buf.shift(); continue; }
        const si = EV.World.spawnSeed(w, sx, sy, itemG, item.sex, p.speciesId[i],
          Math.cos(angle) * dist / flight, Math.sin(angle) * dist / flight,
          flight, item.energy, 0);
        if (si < 0) break; // 种子池满：保留在母株体内，下一轮再试
        EV.Genome.release(w.gstore, item.genome);
        buf.shift();
        released++;
      }
      return released;
    },

    stepAll(w, dt) {
      const s = w.seeds;
      const days = dt / C.DAY;
      const terrain = w.terrain;
      for (let i = 0; i < s.cap; i++) {
        if (!s.alive[i]) continue;
        s.age[i] += days;

        if (s.flyT[i] > 0) {
          s.x[i] += s.vx[i] * dt;
          s.y[i] += s.vy[i] * dt;
          s.flyT[i] -= dt;
          if (s.x[i] < 1) { s.x[i] = 1; s.vx[i] = Math.abs(s.vx[i]); }
          if (s.x[i] > w.width - 1) { s.x[i] = w.width - 1; s.vx[i] = -Math.abs(s.vx[i]); }
          if (s.y[i] < 1) { s.y[i] = 1; s.vy[i] = Math.abs(s.vy[i]); }
          if (s.y[i] > w.height - 1) { s.y[i] = w.height - 1; s.vy[i] = -Math.abs(s.vy[i]); }
          if (s.flyT[i] <= 0) {
            s.flyT[i] = 0;
            s.vx[i] = 0; s.vy[i] = 0;
            s.landed[i] = 1;
            s.hab[i] = EV.Terrain.habitatCodeAt(w.terrain, s.x[i], s.y[i]);
          }
          continue;
        }

        s.landed[i] = 1;
        s.hab[i] = EV.Terrain.habitatCodeAt(w.terrain, s.x[i], s.y[i]);
        /* 水面不是土壤，但种子不再“落水即溺死”：先吸水发芽，
         * 幼苗是否死亡由根系水适应和实际吸水率决定。
         * 这样水生突变种子才有机会在水里完成萌发。 */
        /* 吸水不参与竞争圈：只看本地地下水/土壤有效水。 */
        const hum = terrain ? terrain.humidity(s.x[i], s.y[i]) : 0.55;
        s.water[i] = Math.min(s.waterMax[i],
          s.water[i] + C.SEED_INTAKE_BASE * hum * days);

        /* 种子代谢只烧自己的储能；与植物“根容量越大代谢越高”不同，
         * 种子的代谢由种子代谢基因决定，和当前储能存量无关。 */
        const burn = Math.min(s.energy[i], s.metab[i] * days);
        s.energy[i] -= burn;
        EV.EnergyStats.addMetab(w, burn, 'seed');
        if (s.energy[i] <= 0) {
          s.energy[i] = 0;
          EV.World.killSeed(w, i, 'starve');
          continue;
        }

        if (s.water[i] >= s.waterNeed[i] && s.age[i] >= s.germDays[i]) {
          EV.World.germinateSeed(w, i);
        }
      }
    }
  };
})();
