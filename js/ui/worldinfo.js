/* 演化 · 世界信息模块（高度固定 272px，内部可滚动）
 * 信息区只读；右上角两个显示开关；投放/历史/击杀按钮固定在同一模块底部。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const C = EV.CFG;

  function fmtEnergy(v) {
    if (!(v > 0)) return '0';
    if (v >= 1e9) return (v / 1e9).toFixed(2) + 'G';
    if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (v >= 1e3) return (v / 1e3).toFixed(v >= 1e4 ? 0 : 1) + 'k';
    return v.toFixed(0);
  }

  EV.UI.WorldInfo = {
    init(state) {
      const sun = EV.UI.dom.qs('tog-sun');
      const night = EV.UI.dom.qs('tog-night');
      sun.addEventListener('click', () => {
        state.showSun = !state.showSun;
        sun.classList.toggle('on', state.showSun);
      });
      night.addEventListener('click', () => {
        state.showNight = !state.showNight;
        night.classList.toggle('on', state.showNight);
      });

      const buttons = Array.from(document.querySelectorAll('.climate-btn'));
      for (const btn of buttons) {
        btn.addEventListener('click', () => {
          const w = state.world;
          if (!w) return;
          const key = btn.getAttribute('data-weather');
          if (!EV.Climate.force(w, key)) {
            EV.UI.Panel.toast(state, '气候干预冷却中：还需 ' + EV.Climate.cooldown(w) + ' 天', 2200);
            return;
          }
          const def = EV.Climate.weatherDef(w);
          EV.UI.Panel.toast(state, '气候干预：' + def.name + '（2 天）', 2200);
          EV.UI.WorldInfo.refresh(state);
        });
      }
    },

    refresh(state) {
      const w = state.world;
      if (!w) return;
      const q = EV.UI.dom;
      const day = w.day;
      const clock = EV.World.clockText(w);
      const light = EV.World.daylight(w);
      const isDay = light > 0.03;
      const temp = EV.World.temperatureAt(w, w.width * 0.5, w.height * 0.5);
      const snowGroups = new Set((w.terrain.snow || []).map(s => s.group || ('s' + s.x + '_' + s.y))).size;
      const waterGroups = new Set(w.terrain.puddles.map(p => p.group || ('w' + p.x + '_' + p.y))).size;
      const lakeGroups = new Set(w.terrain.puddles.filter(p => p.kind !== 'river').map(p => p.group || ('w' + p.x + '_' + p.y))).size;
      const riverGroups = new Set(w.terrain.puddles.filter(p => p.kind === 'river').map(p => p.group || 'river')).size;
      const swampGroups = new Set((w.terrain.swamps || []).map(s => s.group || ('sw' + s.x + '_' + s.y))).size;
      let gwSum = 0, gwN = 0;
      for (let gx = 1; gx <= 5; gx++) {
        for (let gy = 1; gy <= 5; gy++) {
          gwSum += EV.Terrain.groundwaterAt(w.terrain, w.width * gx / 6, w.height * gy / 6);
          gwN++;
        }
      }
      const gwAvg = gwN ? gwSum / gwN : 0;
      const biome = w.terrain.biome;
      const season = EV.Climate.season(w);
      const weather = EV.Climate.weather(w);

      q.qs('info-day').textContent = '第 ' + day + ' 天 ' + clock;
      q.qs('info-phase').textContent = (isDay ? '白天' : '黑夜') + ' · ' + season.name + ' · ' + weather.name + ' · ' + temp.toFixed(0) + '°C';
      q.qs('info-phase').title = '赤道附近气温；南北两端、噪声冷区和冰雪地形更冷。当前水域 ' + waterGroups +
        ' 片（湖 ' + lakeGroups + ' · 江 ' + riverGroups + '）· 冰雪 ' + snowGroups + ' 片 · 沼泽 ' + swampGroups +
        ' 片 · 采样地下水均值 ' + (gwAvg * 100).toFixed(0) + '%' +
        (biome ? '；冷区均值 ' + (biome.coldPct * 100).toFixed(0) +
          '%，湿区均值 ' + (biome.wetPct * 100).toFixed(0) +
          '%，干区均值 ' + (biome.dryPct * 100).toFixed(0) + '%' : '');

      const seasonNode = q.qs('info-season');
      const weatherNode = q.qs('info-weather');
      const leftNode = q.qs('info-weather-left');
      if (seasonNode) seasonNode.textContent = season.icon + ' ' + season.name;
      if (weatherNode) weatherNode.textContent = weather.icon + ' ' + weather.name;
      if (leftNode) {
        const left = w.climate && w.climate.weatherLeft > 0 ? w.climate.weatherLeft : 0;
        leftNode.textContent = left > 0 ? '剩余 ' + left + ' 天' : (w.day >= (w.climate.cdUntil || 0) ? '天气自主' : '冷却 ' + EV.Climate.cooldown(w) + ' 天');
      }
      const cSeason = q.qs('climate-season');
      const cWeather = q.qs('climate-weather');
      const cTemp = q.qs('climate-temp');
      if (cSeason) cSeason.textContent = season.icon + ' ' + season.name;
      if (cWeather) cWeather.textContent = weather.icon + ' ' + weather.name;
      if (cTemp) cTemp.textContent = temp.toFixed(0) + '°C';

      const canForce = EV.Climate.canIntervene(w);
      for (const btn of document.querySelectorAll('.climate-btn')) btn.disabled = !canForce;
      const cdNode = q.qs('climate-cd');
      if (cdNode) {
        const left = w.climate && w.climate.weatherLeft > 0 ? w.climate.weatherLeft : 0;
        const leftText = left > 0 ? ' · 当前天气剩 ' + left + ' 天' : '';
        cdNode.textContent = canForce
          ? '气候干预：可用（每种 2 天）' + leftText
          : '气候干预：冷却 ' + EV.Climate.cooldown(w) + ' 天' + leftText;
      }

      const phase = (w.time % C.DAY) / C.DAY;
      q.qs('daybar').style.width = (phase * 100).toFixed(1) + '%';

      const total = w.counts.plants + w.counts.animals;
      q.qs('info-total').textContent = total;
      q.qs('info-split').textContent = '植物 ' + w.counts.plants + ' / 种子 ' + (w.counts.seeds || 0) + ' / 动物 ' + w.counts.animals;

      const speciesN = w.speciesList.length;
      q.qs('info-species').textContent = speciesN;
      q.qs('info-species-cap').textContent = speciesN >= C.SPECIES_CAP - 4
        ? '/ ' + C.SPECIES_CAP + '（溢出 ' + w.stats.overflow + '）'
        : '/ ' + C.SPECIES_CAP;

      q.qs('info-corpses').textContent = w.counts.corpses;
      q.qs('info-births').textContent = w.stats.births;
      q.qs('info-deaths').textContent = w.stats.deaths;
      q.qs('info-world').textContent = w.width + ' × ' + w.height;

      const nrg = w.energy || { photo: 0, metab: 0, decay: 0 };
      const standing = EV.EnergyStats.standing(w);
      q.qs('info-energy-photo').textContent = fmtEnergy(nrg.photo);
      q.qs('info-energy-photo').title = '植物光合作用固定下来的累计总能量（毛量）';
      q.qs('info-energy-consumed').textContent = fmtEnergy(nrg.metab + nrg.decay);
      q.qs('info-energy-consumed').title = '动物与植物代谢支出 + 尸体腐烂损失';
      q.qs('info-energy-consumed-split').textContent =
        '植物 ' + fmtEnergy(nrg.metabPlant) + ' · 动物 ' + fmtEnergy(nrg.metabAnimal) +
        ' · 种子 ' + fmtEnergy(nrg.metabSeed) + ' · 分解 ' + fmtEnergy(nrg.decay);
      q.qs('info-energy-standing').textContent = fmtEnergy(standing.total);
      q.qs('info-energy-standing').title = '存活生物当前储能：植物储能 + 种子储能 + 动物身体 + 动物饱腹';
      q.qs('info-energy-split').textContent =
        '植物 ' + fmtEnergy(standing.plant) + ' · 种子 ' + fmtEnergy(standing.seed || 0) + ' · 动物 ' + fmtEnergy(standing.animal) + '（身体+饱腹）';
      q.qs('info-energy-split').title =
        '植物 ' + fmtEnergy(standing.plant) + '；种子 ' + fmtEnergy(standing.seed || 0) +
        '；动物身体 ' + fmtEnergy(standing.animalBody) +
        ' + 饱腹 ' + fmtEnergy(standing.animalSat);

      /* 生态健康是“提示”，不做自动调控；颜色和文字比单独数字更容易读懂。 */
      const eco = EV.Ecology.assess(w);
      const scoreNode = q.qs('eco-score');
      const statusNode = q.qs('eco-status');
      const barNode = q.qs('eco-bar');
      const noteNode = q.qs('eco-note');
      if (scoreNode) scoreNode.textContent = String(eco.score);
      if (statusNode) { statusNode.textContent = eco.status; statusNode.style.color = eco.color; }
      if (barNode) { barNode.style.width = eco.score + '%'; barNode.style.background = eco.color; }
      if (noteNode) noteNode.textContent = eco.note;
      q.qs('eco-plant').textContent = eco.metrics.plantPerHerb.toFixed(1);
      q.qs('eco-prey').textContent = eco.metrics.preyPerPred.toFixed(1);
      q.qs('eco-species').textContent = String(eco.metrics.species);
      q.qs('eco-trend').textContent = (eco.metrics.trend >= 1.00 ? '+' : '') +
        Math.round((eco.metrics.trend - 1) * 100) + '%';
      q.qs('eco-trend').title = '最近 5 天动物总量变化；当前动物占初始 ' +
        Math.round((eco.metrics.popRatio || 0) * 100) + '%';
    }
  };
})();
