/* 演化 · 生态健康评估
 * 不是“预测未来”，只把当前可观测的四个维度合成一个 0~100 的提示分：
 *   1) 每只植食动物有多少植物可分摊；
 *   2) 每只捕食者有多少猎物；
 *   3) 当前存活物种数；
 *   4) 最近 5 天动物总量的变化方向。
 * 分数只用于提示和调参，不直接干预生态。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const U = EV.util;

  function clamp01(v) { return U.clamp(v, 0, 1); }

  EV.Ecology = {
    assess(w) {
      if (!w) {
        return {
          score: 0, status: '未知', color: '#8d9aa9', note: '世界尚未建立',
          metrics: { plantPerHerb: 0, preyPerPred: 0, species: 0, trend: 0 }
        };
      }

      const plants = w.counts.plants || 0;
      const herb = (w.counts.herb || 0) + (w.counts.omni || 0);
      const carn = w.counts.carn || 0;
      const plantPerHerb = plants / Math.max(1, herb);
      const preyPerPred = herb / Math.max(1, carn);

      let species = 0;
      for (const sp of w.speciesList || []) if (sp.count > 0) species++;

      /* 找 5 天前的采样；历史不足时用最早一条，避免开局第一天误报。 */
      let prev = null;
      for (const h of w.history || []) {
        if (h.day <= w.day - 5) { prev = h; break; }
      }
      if (!prev && w.history && w.history.length) prev = w.history[0];
      const trend = prev && prev.animals > 0
        ? (w.counts.animals || 0) / prev.animals
        : 1;

      const animals = w.counts.animals || 0;
      const initialAnimals = w.init
        ? (w.init.herb || 0) + (w.init.carn || 0) + (w.init.omni || 0)
        : 0;
      const popRatio = initialAnimals > 0 ? animals / initialAnimals : 1;

      const plantScore = clamp01((plantPerHerb - 1.2) / 3.3);
      let predScore;
      if (preyPerPred < 6) predScore = clamp01(preyPerPred / 6);
      else if (preyPerPred <= 18) predScore = 1;
      else predScore = U.clamp(1 - (preyPerPred - 18) / 40, 0.05, 1);
      const divScore = clamp01(species / 45);
      const trendScore = clamp01((trend - 0.60) / 0.40);
      const popScore = clamp01((popRatio - 0.35) / 0.65);

      let score = Math.round(100 * (
        0.20 * plantScore +
        0.25 * predScore +
        0.15 * divScore +
        0.10 * trendScore +
        0.30 * popScore
      ));

      /* 绝对种群太少时，比例再漂亮也不能算健康：
       * 6 只食草面对 1000 株植物也可能只是“暂时没死”，恢复力已经很差。 */
      if (popRatio < 0.05 || animals <= 3) score = Math.min(score, 30);
      /* 顶级捕食者完全消失是结构性缺口，不能显示成繁盛。 */
      if (carn === 0) score = Math.min(score, 55);

      let status = '繁盛';
      let color = '#69b87a';
      if (score < 80) { status = '稳定'; color = '#66a9c7'; }
      if (score < 65) { status = '紧张'; color = '#d5a14c'; }
      if (score < 45) { status = '危险'; color = '#cf6b5f'; }

      let note;
      if (carn === 0) {
        note = '捕食者已经消失，食草动物可能失去压制';
      } else if (preyPerPred < 4) {
        note = '捕食压力过大，食草/杂食正在被快速消耗';
      } else if (plantPerHerb < 1.35) {
        /* 单株可食树冠的绝对能量已提高到旧版 1.5 倍以上，植物/植食的“株数比”
         * 不能再用旧版的 2.0 判断；1.35 株/植食对应的可食能量仍高于旧版 2.0，
         * 只有低于这条线才提示“啃食过快”，避免繁盛状态却报缺草。 */
        note = '植物被啃食过快，食草很快会缺少食物';
      } else if (preyPerPred > 32) {
        note = '捕食者过少，食草数量可能继续膨胀';
      } else if (trend < 0.70) {
        note = '最近 5 天动物总量下降 ' + Math.round((1 - trend) * 100) + '%';
      } else if (popRatio < 0.50) {
        note = '动物总量只剩初始的 ' + Math.round(popRatio * 100) + '%，恢复力偏弱';
      } else if (species < 35) {
        note = '存活物种偏少，生态抗冲击能力较弱';
      } else {
        note = '食物链比例处于可接受区间';
      }

      return {
        score: score,
        status: status,
        color: color,
        note: note,
        metrics: {
          plantPerHerb: plantPerHerb,
          preyPerPred: preyPerPred,
          species: species,
          trend: trend,
          popRatio: popRatio
        }
      };
    }
  };
})();
