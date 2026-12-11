/* 演化 · 主循环
 * 1× 仍按行为频率 0.1s 步进；高倍速放大单步，但受 MAX_SIM_DT 上限约束，
 * 单帧还有 10ms 预算，追不上就丢弃余量，不雪崩。
 */
(function () {
  'use strict';
  const EV = window.EV;
  const C = EV.CFG;

  const MAX_STEPS = 24;
  const FRAME_BUDGET_MS = 10;      // 单帧最多把主线程交给模拟多久
  const TARGET_TICKS_PER_SEC = 60; // 高倍速时降低单步频率，避免 120 步阻塞渲染

  EV.Scheduler = {
    start(state) {
      let last = performance.now();
      let acc = 0;
      let uiT = 0;
      let inspT = 0;

      function frame(now) {
        const dtReal = Math.min(0.12, (now - last) / 1000);
        last = now;

        /* 快速运行：不绘制世界，也不刷新侧栏，只推进模拟和时钟。
         * 到达目标后 Fast.finish() 会恢复 skipDraw / 暂停状态并强制重绘。 */
        if (EV.Fast && EV.Fast.active(state)) {
          EV.Fast.step(state);
          last = performance.now();
          acc = 0;
          requestAnimationFrame(frame);
          return;
        }

        EV.Renderer.resize(state.renderer);

        if (!state.paused) {
          /* 速度是“每真实秒推进多少模拟秒”。行为步长由设置里的行为频率决定，
           * 默认 10 Hz 即 dt=0.1s，与旧版完全一致。 */
          const hz = Math.max(2, Number(EV.P.behaviorHz) || 10);
          const baseDt = 1 / hz;
          const speed = C.SPEEDS[state.speedIdx];
          /* 高倍速不再固定 0.1s 一步：单步放大到 speed/60，
           * 但加 MAX_SIM_DT 上限，避免 127× 一次跨 2.1 秒导致决策/碰撞漏判。
           * 超过上限后标称倍速会变成实际约 24×，用更多 tick 换精度。 */
          const dt = Math.min(
            C.MAX_SIM_DT || 0.4,
            Math.max(baseDt, speed / TARGET_TICKS_PER_SEC)
          );
          /* 真实帧间隔上限 50ms：20fps 以上都能按标称 1× 推进。
           * 旧上限 1/30 会把 23fps 的 43ms 帧截成 33ms，导致 1× 也只有 0.72×。 */
          acc += Math.min(dtReal, 1 / 20) * speed;
          let n = 0;
          const t0 = performance.now();
          while (acc >= dt && n < MAX_STEPS) {
            EV.Sim.tick(state.world, dt);
            acc -= dt;
            n++;
            if (performance.now() - t0 >= FRAME_BUDGET_MS) break;
          }
          /* 掉帧后只允许补一帧的余量，避免越卡越追、越追越卡。 */
          if (acc > dt) acc = Math.min(acc, dt * 2);
        }

        /* 相机不限制在世界矩形内：允许把世界四角拖到视图中心，
         * 双击画布仍会重新 fit 回世界中心。 */
        if (!state.skipDraw) {
          EV.Follow.update(state);
          EV.Renderer.draw(state.renderer, state.world, state.camera, state);

          if (!state.wallpaperMode && now - uiT > 120) {
            uiT = now;
            EV.UI.WorldInfo.refresh(state);
            EV.UI.Chart.refresh(state, false);
            EV.UI.Panel.badge(state);
            if (EV.AudioAmbient) EV.AudioAmbient.update(state.world);
          }
          if (!state.wallpaperMode && state.selection && now - inspT > 600) {
            inspT = now;
            EV.UI.Inspector.render(state);
          }
        }

        requestAnimationFrame(frame);
      }

      requestAnimationFrame(frame);
    }
  };
})();
