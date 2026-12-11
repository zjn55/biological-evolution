/* 演化 · 季候与天气
 * 80 天一年：春 / 夏 / 秋 / 冬各 20 天。天气在世界层按“天”推进，
 * 给温度、光照、蒸发、植物取水和动物失水提供统一倍率。
 * 玩家可以用“气候干预”按钮强制一场 2 天的天气，但有冷却。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const C = EV.CFG;
  const U = EV.util;

  const SEASONS = [
    {
      key: 'spring', name: '春', icon: '🌱', tint: 'rgba(116, 179, 108, 0.055)',
      temp: 1, desc: '气温回升，植物进入生长期'
    },
    {
      key: 'summer', name: '夏', icon: '☀', tint: 'rgba(235, 178, 78, 0.050)',
      temp: 4, desc: '日照最强，蒸发和饮水压力上升'
    },
    {
      key: 'autumn', name: '秋', icon: '🍂', tint: 'rgba(212, 145, 74, 0.045)',
      temp: 0, desc: '气温转凉，天气逐渐稳定'
    },
    {
      key: 'winter', name: '冬', icon: '❄', tint: 'rgba(154, 194, 224, 0.070)',
      temp: -5, desc: '低温压制光合，厚毛与耐寒冠更有优势'
    }
  ];

  /* 所有倍率都是“基础值”；climateScale 会把它们相对 1 的偏离按比例缩放。 */
  const WEATHERS = {
    clear: {
      key: 'clear', name: '晴朗', icon: '☀', color: '#d7b35d',
      temp: 0, light: 1.00, evap: 1.00, plantWater: 1.00, animalWater: 1.00,
      desc: '没有额外气候扰动'
    },
    rain: {
      key: 'rain', name: '降雨', icon: '🌧', color: '#5f95b8',
      temp: -3, light: 0.78, evap: 0.74, plantWater: 1.20, animalWater: 0.88,
      desc: '光照变弱、蒸发下降，植物取水更充足'
    },
    drought: {
      key: 'drought', name: '干旱', icon: '🔥', color: '#cf8a43',
      temp: 5, light: 1.06, evap: 1.30, plantWater: 0.80, animalWater: 1.25,
      desc: '高温少雨，植物取水与动物饮水压力上升'
    },
    cold: {
      key: 'cold', name: '寒潮', icon: '❄', color: '#78a9c8',
      temp: -8, light: 0.88, evap: 0.90, plantWater: 0.95, animalWater: 0.95,
      desc: '快速降温，耐寒树冠和厚毛动物更从容'
    },
    warm: {
      key: 'warm', name: '回暖', icon: '🌤', color: '#d8a75c',
      temp: 4, light: 1.03, evap: 1.15, plantWater: 0.95, animalWater: 1.12,
      desc: '气温偏高，蒸发略微增加'
    }
  };

  const WEIGHTS = {
    spring: { clear: 3, rain: 4, warm: 2, cold: 1 },
    summer: { clear: 3, drought: 4, rain: 2, warm: 1 },
    autumn: { clear: 4, rain: 3, cold: 2, drought: 1 },
    winter: { clear: 3, cold: 5, rain: 1, warm: 1 }
  };

  function scale() {
    return U.clamp(EV.P && EV.P.climateScale != null ? EV.P.climateScale : 1, 0, 2);
  }

  function seasonIndexFor(day) {
    const d = Math.max(1, day) - 1;
    return Math.floor((d % C.CLIMATE_YEAR_DAYS) / C.CLIMATE_SEASON_DAYS);
  }

  function weatherDef(w) {
    return WEATHERS[w && w.climate && w.climate.weather] || WEATHERS.clear;
  }

  function effect(v, s) {
    return 1 + (v - 1) * s;
  }

  function chooseWeather(w, seasonKey) {
    const weights = WEIGHTS[seasonKey] || WEIGHTS.spring;
    let total = 0;
    for (const k in weights) total += weights[k];
    let r = w.rng.next() * total;
    for (const k in weights) {
      r -= weights[k];
      if (r <= 0) return k;
    }
    return 'clear';
  }

  EV.Climate = {
    SEASONS: SEASONS,
    WEATHERS: WEATHERS,
    seasonIndex: seasonIndexFor,

    season(w) {
      return SEASONS[seasonIndexFor(w.day)] || SEASONS[0];
    },

    weatherDef: weatherDef,

    weather(w) {
      return weatherDef(w);
    },

    init(w, saved) {
      const idx = seasonIndexFor(w.day);
      const c = {
        weather: 'clear',
        weatherLeft: 0,
        nextRollDay: w.day + 2,
        cdUntil: 0,
        seasonIndex: idx
      };
      if (saved && typeof saved === 'object') {
        if (WEATHERS[saved.weather]) c.weather = saved.weather;
        if (Number.isFinite(saved.weatherLeft)) c.weatherLeft = Math.max(0, Math.floor(saved.weatherLeft));
        if (Number.isFinite(saved.nextRollDay)) c.nextRollDay = Math.max(w.day, Math.floor(saved.nextRollDay));
        if (Number.isFinite(saved.cdUntil)) c.cdUntil = Math.max(0, Math.floor(saved.cdUntil));
      }
      w.climate = c;
    },

    /* 每过一天推进一次：季节、天气剩余时间、随机天气。 */
    dayTick(w) {
      if (!w.climate) EV.Climate.init(w);
      const c = w.climate;
      const nowSeason = seasonIndexFor(w.day);
      if (c.seasonIndex !== nowSeason) {
        c.seasonIndex = nowSeason;
        const s = SEASONS[nowSeason];
        if (EV.WorldEvents && EV.WorldEvents.climate) {
          EV.WorldEvents.climate(w, {
            name: s.name + '季来临',
            icon: s.icon,
            color: s.key === 'winter' ? '#78a9c8' : (s.key === 'summer' ? '#d99c4c' : '#82ae78'),
            detail: s.desc
          });
        }
      }

      if (c.weatherLeft > 0) {
        c.weatherLeft--;
        if (c.weatherLeft <= 0) {
          c.weather = 'clear';
          c.weatherLeft = 0;
          c.nextRollDay = w.day + w.rng.int(2, 4);
        }
        return;
      }
      if (w.day < c.nextRollDay) return;

      const key = chooseWeather(w, EV.Climate.season(w).key);
      const days = w.rng.int(2, 3);
      EV.Climate.startWeather(w, key, days);
    },

    startWeather(w, key, days, opts) {
      opts = opts || {};
      const def = WEATHERS[key] || WEATHERS.clear;
      if (!w.climate) EV.Climate.init(w);
      w.climate.weather = key;
      w.climate.weatherLeft = Math.max(1, Math.floor(days || 2));
      w.climate.nextRollDay = w.day + w.climate.weatherLeft + w.rng.int(2, 4);
      if (!opts.silent && EV.WorldEvents && EV.WorldEvents.climate) {
        EV.WorldEvents.climate(w, {
          name: (opts.forced ? '气候干预：' : '天气：') + def.name,
          icon: def.icon,
          color: def.color,
          detail: def.desc + (opts.forced ? '（由你干预）' : '')
        });
      }
    },

    /* 玩家气候干预：降雨 / 寒潮 / 放晴。冷却期内不允许重复触发。 */
    canIntervene(w) {
      return !!w && !!w.climate && w.day >= (w.climate.cdUntil || 0);
    },

    cooldown(w) {
      if (!w || !w.climate) return 0;
      return Math.max(0, Math.ceil((w.climate.cdUntil || 0) - w.day));
    },

    force(w, key) {
      if (!w || !WEATHERS[key] || !EV.Climate.canIntervene(w)) return false;
      const days = C.CLIMATE_INTERVENE_DAYS;
      EV.Climate.startWeather(w, key, days, { forced: true });
      w.climate.cdUntil = w.day + C.CLIMATE_INTERVENE_CD;
      return true;
    },

    /* 供物理/渲染使用的统一倍率。 */
    tempOffset(w) {
      if (!w) return 0;
      const s = scale();
      const season = EV.Climate.season(w);
      return ((season ? season.temp : 0) + weatherDef(w).temp) * s;
    },

    lightMul(w) {
      if (!w) return 1;
      return effect(weatherDef(w).light, scale());
    },

    evapMul(w) {
      if (!w) return 1;
      return effect(weatherDef(w).evap, scale());
    },

    plantWaterMul(w) {
      if (!w) return 1;
      return effect(weatherDef(w).plantWater, scale());
    },

    animalWaterMul(w) {
      if (!w) return 1;
      return effect(weatherDef(w).animalWater, scale());
    },

    /* 雨/寒潮在低温地区按雪来画；只影响表现，不改物理。 */

    /* 雨/寒潮在低温地区按雪来画；只影响表现，不改物理。 */
    precipitationKind(w) {
      if (!w || !w.climate) return 'none';
      const key = w.climate.weather;
      if (key === 'rain') {
        const s = EV.Climate.season(w);
        return s.key === 'winter' ? 'snow' : 'rain';
      }
      if (key === 'cold') return 'snow';
      return 'none';
    },

    weatherText(w) {
      const d = weatherDef(w);
      return d.icon + ' ' + d.name;
    },

    seasonText(w) {
      const s = EV.Climate.season(w);
      return s.icon + ' ' + s.name;
    }
  };
})();
