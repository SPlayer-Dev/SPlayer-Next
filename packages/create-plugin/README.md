# @splayer/create-plugin

SPlayer 插件脚手架，内置在线音源、平台扩展、工具插件和空白插件四种模板

```bash
pnpm create @splayer/plugin
```

指定模板可跳过交互，`--id` 省略时使用项目名

```bash
pnpm create @splayer/plugin my-plugin --template platform --id org.example.music
cd my-plugin
pnpm install
pnpm check
pnpm build
```

[模板与开发指南](https://splayer-next.imsyy.top/plugins/development#create) · [插件 API](https://splayer-next.imsyy.top/plugins/api)
