/* 演化 · 镜头跟随
 * 一个轻量的“主角模式”：相机中心锁定当前选中的动物/植物；
 * 选择变化或目标死亡时自动退出，不修改世界数据。
 */
(function () {
  'use strict';
  const EV = window.EV;

  function poolOf(w, type) {
    return type === 'animal' ? w.animals : (type === 'plant' ? w.plants : null);
  }

  EV.Follow = {
    start(state) {
      const sel = state.selection;
      if (!sel || (sel.type !== 'animal' && sel.type !== 'plant')) return false;
      const w = state.world;
      const pool = poolOf(w, sel.type);
      if (!pool || !pool.alive[sel.idx]) return false;

      state.follow = { type: sel.type, idx: sel.idx };

      /* 跟随动物时略微拉近，避免全图视角下主角太小；植物本身够大，只轻推一点。 */
      const targetZoom = sel.type === 'animal' ? 3.2 : 1.4;
      if (state.camera.zoom < targetZoom) state.camera.zoom = targetZoom;

      state.camera.x = pool.x[sel.idx];
      state.camera.y = pool.y[sel.idx];
      return true;
    },

    stop(state, opts) {
      if (!state.follow) return;
      state.follow = null;
      if (EV.UI.Inspector) EV.UI.Inspector.render(state);
      if (opts && opts.reason === 'dead') EV.UI.Panel.toast(state, '跟随对象已死亡，镜头已解锁');
    },

    update(state) {
      const f = state.follow;
      if (!f) return;
      const sel = state.selection;

      /* 跟随绑定当前选择：点了别的个体/Species/尸体，或清空选择，就自动退出。 */
      if (!sel || sel.type !== f.type || sel.idx !== f.idx) {
        EV.Follow.stop(state, { reason: 'selection' });
        return;
      }

      const w = state.world;
      const pool = poolOf(w, f.type);
      if (!pool || !pool.alive[f.idx]) {
        EV.Follow.stop(state, { reason: 'dead' });
        return;
      }

      state.camera.x = pool.x[f.idx];
      state.camera.y = pool.y[f.idx];
    }
  };
})();
