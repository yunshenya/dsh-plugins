# dsh-plugins

云深不知处维护的 DSH 插件。

## 插件源

在 DSH 里打开 **插件 → 发现 → 添加索引源**，填：

```
https://yunshen.life/index.json
```

## 插件

| 插件 | 说明 |
| --- | --- |
| `dsh-layout-picker` | 在对话里弹出带缩略图的版面选择面板：智能体调用 `pick_layout`，人勾选后结果作为工具返回值回到这一轮。 |

### dsh-layout-picker

- 目录：`layout-picker/`
- 宿主半：`pick_layout` 工具 + `/layout-picker/*` 路由；
- 浏览器半：覆盖层面板（客户端模块，注入对话页）；
- 详细介绍：`layout-picker/docs/DETAIL.md`（索引里的条目会直接展示它）。

## 从源码安装

`layout-picker/` 是一份完整的 DSH 组合包。把它放进工作区后，用 DSH 的
**插件 → 添加插件** 指向该目录即可本地安装（`plugin_manager` 的
`install_bundle` 需要绝对路径）。

## 维护约定

- 包名是 `dsh-layout-picker`；`layout-picker/client.js` 里的模块 id 与
  `layout-picker/cordis.patch.yml` 的 `name` 必须和包名一致，改名时三处一起改。
- 索引里的条目固定在某个 commit 上；发新版本时先在 DSH 里实测安装，再更新
  `https://yunshen.life/index.json` 里的 `commit` 与 `version`。
