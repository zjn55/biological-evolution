/* 演化 · 世界大事记
 * 只记录“物种诞生 / 物种灭绝”这类重大事件；曲线日采样仍由 world.history 负责。
 * 事件按时间追加，超过上限后丢弃最旧的记录。
 */
(function () {
  'use strict';
  const EV = window.EV;

  function clock(w) {
    const phase = (w.time % EV.CFG.DAY) / EV.CFG.DAY;
    let hour = 6 + phase * 24;
    if (hour >= 24) hour -= 24;
    const hh = Math.floor(hour);
    const mm = Math.floor((hour - hh) * 60);
    return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
  }

  function push(w, ev) {
    ev.seq = (w.eventSeq = (w.eventSeq || 0) + 1);
    w.events.push(ev);
    while (w.events.length > EV.CFG.EVENT_CAP) w.events.shift();
  }

  EV.WorldEvents = {
    birth(w, sp) {
      const initial = w.day === 1 && w.time < 0.2;
      push(w, {
        kind: 'birth',
        initial: initial,
        speciesId: sp.id,
        name: EV.Species.displayName(sp),
        role: sp.role,
        color: sp.color.fill,
        day: w.day,
        clock: clock(w)
      });
    },

    extinct(w, sp) {
      push(w, {
        kind: 'extinct',
        speciesId: sp.id,
        name: EV.Species.displayName(sp),
        role: sp.role,
        color: sp.color.fill,
        day: w.day,
        clock: clock(w),
        bornDay: sp.bornDay,
        peak: sp.peak || 0
      });
    },

    climate(w, info) {
      push(w, {
        kind: 'climate',
        name: info.name || '天气变化',
        icon: info.icon || '☁',
        color: info.color || '#8ba3b7',
        detail: info.detail || '',
        day: w.day,
        clock: clock(w)
      });
    },

    sorted(w) {
      return (w.events || []).slice().sort((a, b) => b.seq - a.seq);
    }
  };
})();
