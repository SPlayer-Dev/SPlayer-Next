# 在线音源

`platform` 模板只生成入口文件和平台声明注释。下面以 `demo` 为例，接入歌曲搜索、播放地址和 LRC 歌词

```bash
pnpm create @splayer/plugin org.example.music --template platform
cd org.example.music
pnpm install
```

## 示例接口 {#service}

示例需要自备服务。请在 `http://127.0.0.1:8765` 运行自己的服务，或修改 `src/demo/api.ts` 中的 `base` 和请求方法

| 请求                                         | 返回内容                        |
| -------------------------------------------- | ------------------------------- |
| `GET /search?keyword=rain&offset=0&limit=20` | 当前页歌曲和总数，时长单位为秒  |
| `GET /audio/42.mp3`                          | 歌曲 `42` 的完整音频            |
| `GET /lyrics/42.lrc`                         | LRC 文本，无歌词时返回 HTTP 404 |

搜索接口返回示例

```json
{
  "songs": [{ "id": "42", "title": "Rain", "artist": "Demo", "duration": 18 }],
  "total": 1
}
```

## 源码结构 {#source}

用下面的入口替换 `src/index.ts`，保留自己的插件 ID，在 `src/demo/` 下新建另外两个文件。发布前请将 `demo` 改为自己的平台 ID

::: code-group

<<< ../examples/platform/index.ts [src/index.ts]

<<< ../examples/platform/demo/index.ts [src/demo/index.ts]

<<< ../examples/platform/demo/api.ts [src/demo/api.ts]

:::

## 数据如何流转 {#flow}

[搜索歌曲](/plugins/catalog#search-tracks) 将示例数据转换为 `Track`，其中 `source` 为 `demo`，`id` 为 `"42"`，`duration` 为 `18000` 毫秒。即使过滤了部分歌曲，翻页偏移量仍按接口返回的原始条数递增

[解析播放地址](/plugins/media#playback-resolve) 根据歌曲 ID 拼接直链。若服务返回试听片段，请标记 `isTrial: true`。[获取歌词](/plugins/media#lyrics-get) 遇到 HTTP 404 时返回 `null`，播放器会继续尝试其他来源

## 打包与验证 {#pack}

```bash
pnpm check
pnpm build
```

通过 [本地导入](/plugins/#install) 安装 `org.example.music-1.0.0.spkg`。启动示例接口后，在 Demo 平台搜索 `rain`，播放歌曲并检查歌词
