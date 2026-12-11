/* 演化 · 世界大事记界面
 * 只读展示 w.events：物种诞生、物种灭绝，按时间倒序。
 */
(function () {
  'use strict';
  const EV = window.EV;

  EV.UI.History = {
    init(state) {
      const btn = EV.UI.dom.qs('btn-history');
      if (btn) btn.addEventListener('click', () => EV.UI.History.open(state));
    },

    open(state) {
      const w = state.world;
      const events = EV.WorldEvents.sorted(w);
      const body = EV.UI.dom.el('div');

      const intro = EV.UI.dom.el('div', 'events-summary');
      intro.textContent = events.length
        ? '共 ' + events.length + ' 条记录 · 按时间倒序 · 点击仍存活的物种可查看详情'
        : '还没有记录。物种诞生、灭绝或天气变化后会出现在这里。';
      body.appendChild(intro);

      if (events.length) {
        const list = EV.UI.dom.el('div', 'events-list');
        for (const ev of events) {
          const row = EV.UI.dom.el('div', 'ev-row');
          const time = EV.UI.dom.el('div', 'ev-time', '第 ' + ev.day + ' 天\n' + ev.clock);
          const dot = EV.UI.dom.el('i', 'ev-dot');
          dot.style.background = ev.color || '#888';

          const main = EV.UI.dom.el('div', 'ev-main');
          const head = EV.UI.dom.el('div', 'ev-head');
          const isClimate = ev.kind === 'climate';
          const kind = EV.UI.dom.el('span', 'ev-kind ' + ev.kind,
            isClimate ? '气候事件' :
              (ev.kind === 'birth' ? (ev.initial ? '初始物种' : '物种诞生') : '物种灭绝'));
          head.appendChild(kind);
          head.appendChild(EV.UI.dom.el('span', 'ev-name',
            isClimate ? (ev.icon || '☁') + ' ' + ev.name : 'S' + ev.speciesId + ' · ' + ev.name));
          main.appendChild(head);

          let sub;
          if (isClimate) {
            sub = '第 ' + ev.day + ' 天 ' + ev.clock + (ev.detail ? ' · ' + ev.detail : '');
          } else {
            sub = '第 ' + ev.day + ' 天 ' + ev.clock + ' · ' + (EV.Loci.ROLE_NAME[ev.role] || '生物');
            if (ev.kind === 'extinct') {
              sub += ' · 存活 ' + Math.max(0, ev.day - ev.bornDay) + ' 天 · 峰值 ' + (ev.peak || 0);
            }
          }
          main.appendChild(EV.UI.dom.el('div', 'ev-sub', sub));

          row.appendChild(time);
          row.appendChild(dot);
          row.appendChild(main);

          const sp = w.speciesMap.get(ev.speciesId);
          if (!isClimate && sp && sp.count > 0) {
            row.classList.add('clickable');
            row.title = '查看 ' + ev.name + ' 当前状态';
            row.onclick = () => {
              state.selection = { type: 'species', id: ev.speciesId };
              EV.UI.Modal.close();
              EV.UI.Inspector.render(state);
            };
          }
          list.appendChild(row);
        }
        body.appendChild(list);
      }

      const box = EV.UI.Modal.open('世界大事记', body, [{ label: '关闭', onClick: EV.UI.Modal.close }]);
      box.classList.add('events-modal');
    }
  };
})();
