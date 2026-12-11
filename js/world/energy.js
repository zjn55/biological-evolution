/* 演化 · 能量账
 * 累计光合固定能量、累计生长建造消耗、累计代谢/分解消耗、统计现存生物能量。
 * 不参与任何生存判定；供世界信息面板读取。
 */
(function () {
  'use strict';
  const EV = window.EV;

  EV.EnergyStats = {
    reset(w) {
      w.energy = {
        photo: 0, metab: 0, metabPlant: 0, metabAnimal: 0, metabSeed: 0,
        decay: 0, growth: 0
      };
    },

    addPhoto(w, v) {
      if (v > 0) w.energy.photo += v;
    },

    addMetab(w, v, kind) {
      if (!(v > 0)) return;
      w.energy.metab += v;
      if (kind === 'plant') w.energy.metabPlant += v;
      else if (kind === 'animal') w.energy.metabAnimal += v;
      else if (kind === 'seed') w.energy.metabSeed += v;
    },

    addGrowth(w, v) {
      if (v > 0) w.energy.growth += v;
    },

    addDecay(w, v) {
      if (v > 0) w.energy.decay += v;
    },

    /* 现存：植物储能 + 种子储能（含母株体内待飞） + 动物身体 + 动物饱腹 */
    standing(w) {
      let plant = 0, seed = 0, animalBody = 0, animalSat = 0;
      const p = w.plants, a = w.animals, s = w.seeds;
      for (let i = 0; i < p.cap; i++) {
        if (!p.alive[i]) continue;
        plant += p.nutrition[i];
        /* 母株体内还没飞出的种子也是实体，能量已经从树根扣走，必须计入现存。 */
        const buf = p.seedBuf && p.seedBuf[i];
        if (buf) for (let k = 0; k < buf.length; k++) seed += Math.max(0, buf[k].energy || 0);
      }
      if (s) {
        for (let i = 0; i < s.cap; i++) {
          if (s.alive[i]) seed += s.energy[i];
        }
      }
      for (let i = 0; i < a.cap; i++) {
        if (!a.alive[i]) continue;
        animalBody += a.bodyMass[i];
        animalSat += a.sat[i];
      }
      return {
        plant: plant,
        seed: seed,
        animalBody: animalBody,
        animalSat: animalSat,
        animal: animalBody + animalSat,
        total: plant + seed + animalBody + animalSat
      };
    }
  };
})();
