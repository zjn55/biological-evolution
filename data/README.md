# data 目录

这个目录是《演化》的固定数据目录，由项目根目录的 `server.js` 读写。

- `worlds/`：世界存档。文件名格式 `world-年月日-时分秒-毫秒-dayN.json`。
- `species/`：自定义物种数据。文件名格式 `名称.species.json`。

不要把浏览器缓存当成主存档；这里的 JSON 文件才是主数据。世界档和物种档都带 `format` 与 `version`，加载时会先校验再使用。
