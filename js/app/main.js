/* 演化 · 启动入口
 * 组装 state、世界、相机、渲染，初始化各 UI 模块，然后交给 scheduler。
 * 这里是唯一持有全局运行状态的地方（EV.state）。
 */
(function () {
  'use strict';
  const EV = window.EV;

  const state = {
    world: null,
    camera: null,
    renderer: null,

    paused: false,
    speedIdx: 0,
    wallpaperMode: false,

    tool: null,
    toolLabel: '',
    selection: null,
    follow: null,
    drag: null,
    terrainKind: 'plain',
    speedIdx: 0,               // 默认 1×：先看清行为，再手动加速
    terrainMenuOpen: false,
    spawnMenuOpen: false,
    brushSize: 70,
    hoverWorld: null,

    chartMode: 'total',
    showSun: true,
    showNight: true,

    soundOn: true,
    volume: 0.70,
    audio: null,

    seed: 20261120,
    corpseRole: 1,

    customSpec: null,
    customKind: 1,
    customRoleKey: 'omni',
    customPresets: [],
    customPresetId: null,
    customName: '',
    presetSpec: null,
    presetName: '',

    panelWidth: 340,

    /* 由 main 注入 */
    onReset: null,
    applySound: null
  };
  EV.state = state;
  EV.App = EV.App || {};

  /* 壁纸模式：?wallpaper=1 只保留世界画面，自动运行、无声音、无侧栏。
   * 供 Lively Wallpaper / Wallpaper Engine 的网页壁纸直接加载。 */
  const wallpaperQuery = new URLSearchParams(location.search);
  if (wallpaperQuery.get('wallpaper') === '1') {
    state.wallpaperMode = true;
    state.soundOn = false;
    state.speedIdx = 0;              // 壁纸模式也默认 1×，可手动调整
    const seed = Number(wallpaperQuery.get('seed'));
    if (Number.isFinite(seed) && seed > 0) state.seed = Math.floor(seed);
    document.body.classList.add('wallpaper-mode');
  }

  EV.App.reset = function (opts) {
    if (EV.Fast) EV.Fast.abort(state);
    const w = state.world;
    state.selection = null;
    state.follow = null;
    state.drag = null;
    state.hoverWorld = null;
    state.presetSpec = null;
    state.presetName = '';
    state._spListSig = '';
    state._chartT = 0;

    EV.World.reset(w, opts || {});
    EV.Renderer.build(state.renderer, w);
    EV.Camera.fit(state.camera, w, state.renderer.w, state.renderer.h);

    EV.UI.Tools.setTool(state, null);
    EV.UI.Inspector.render(state);
    EV.UI.Chart.renderLegend(state);
    EV.UI.Chart.draw(state);
    EV.UI.Chart.renderList(state);
    EV.UI.WorldInfo.refresh(state);
  };

  function boot() {
    const canvas = document.getElementById('world');
    state.world = EV.World.create({ preset: 'mid', seed: state.seed });

    state.renderer = EV.Renderer.create(canvas);
    EV.Renderer.resize(state.renderer);
    EV.Renderer.build(state.renderer, state.world);

    state.camera = EV.Camera.create(state.world);
    EV.Camera.fit(state.camera, state.world, state.renderer.w, state.renderer.h);

    /* 音频：森林/流水底噪 + WebAudio 鸟鸣、动物叫声、雨声与寒风。
     * 默认开启，但只会在首次用户操作（首次点击或按 M）后真正播放。 */
    try {
      const audio = new Audio('audio/forest_ambience.mp3');
      audio.loop = true;
      audio.volume = Math.min(1, state.volume * 0.55);
      audio.addEventListener('error', () => { state.audio = null; });
      state.audio = audio;
    } catch (e) { state.audio = null; }
    if (EV.AudioAmbient) EV.AudioAmbient.init(state);

    state.applySound = function () {
      const a = state.audio;
      if (a) {
        a.volume = Math.min(1, state.volume * 0.55);
        if (state.soundOn) a.play().catch(() => {});
        else a.pause();
      }
      if (EV.AudioAmbient) {
        EV.AudioAmbient.setVolume(state.volume);
        EV.AudioAmbient.setEnabled(state.soundOn);
      }
    };

    window.addEventListener('pointerdown', function once() {
      window.removeEventListener('pointerdown', once);
      if (state.soundOn) state.applySound();
    });

    state.onReset = function (opts) { EV.App.reset(opts); };

    EV.UI.Panel.init(state);
    EV.UI.TimeBar.init(state);
    EV.UI.WorldInfo.init(state);
    if (EV.Fast) EV.Fast.init(state);
    EV.UI.Chart.init(state);
    EV.UI.Inspector.init(state);
    EV.UI.History.init(state);
    EV.UI.Tools.init(state);
    EV.UI.Save.init(state);
    EV.UI.Settings.init(state);
    EV.UI.Layout.init(state);
    EV.App.Input.init(state);

    EV.UI.Inspector.render(state);
    EV.UI.Chart.renderList(state);
    EV.UI.WorldInfo.refresh(state);

    EV.Scheduler.start(state);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
