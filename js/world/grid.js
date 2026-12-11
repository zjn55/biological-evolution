/* 演化 · 空间哈希（§12 第 8 条）
 * 格网边长 200，插入用"下标写入 + 末尾截断"，查询结果写进本格网自带的 buffer，
 * 热循环里不分配数组、不 new 对象。
 */
(function () {
  'use strict';
  const EV = window.EV;

  EV.Grid = {
    make(cell, worldW, worldH, capacity) {
      const cols = Math.ceil(worldW / cell) + 1;
      const rows = Math.ceil(worldH / cell) + 1;
      return {
        cell: cell,
        cols: cols,
        rows: rows,
        head: new Int32Array(cols * rows),
        next: new Int32Array(capacity),
        buf: new Int32Array(capacity),
        capacity: capacity
      };
    },

    rebuild(grid, x, y, alive, cap) {
      grid.head.fill(-1);
      const cell = grid.cell, cols = grid.cols, rows = grid.rows;
      for (let i = 0; i < cap; i++) {
        if (!alive[i]) continue;
        let cx = Math.floor(x[i] / cell);
        let cy = Math.floor(y[i] / cell);
        if (cx < 0) cx = 0; else if (cx >= cols) cx = cols - 1;
        if (cy < 0) cy = 0; else if (cy >= rows) cy = rows - 1;
        const c = cy * cols + cx;
        grid.next[i] = grid.head[c];
        grid.head[c] = i;
      }
    },

    /* 半径查询：结果写入 grid.buf，返回条数（索引是池下标） */
    query(grid, x, y, r) {
      const cell = grid.cell, cols = grid.cols, rows = grid.rows;
      const minx = (x - r) / cell, maxx = (x + r) / cell;
      const miny = (y - r) / cell, maxy = (y + r) / cell;
      let x0 = Math.floor(minx), x1 = Math.floor(maxx);
      let y0 = Math.floor(miny), y1 = Math.floor(maxy);
      if (x1 < 0 || y1 < 0 || x0 >= cols || y0 >= rows) return 0;
      if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0;
      if (x1 >= cols) x1 = cols - 1; if (y1 >= rows) y1 = rows - 1;

      const buf = grid.buf;
      let n = 0;
      for (let cy = y0; cy <= y1; cy++) {
        const rowBase = cy * cols;
        for (let cx = x0; cx <= x1; cx++) {
          let i = grid.head[rowBase + cx];
          while (i !== -1) {
            if (n < buf.length) buf[n++] = i;
            else return n;
            i = grid.next[i];
          }
        }
      }
      return n;
    }
  };
})();
