# voxpop-embed

把众声 VoxPop 问卷嵌入网页。脚本按内容高度调整 iframe，支持同页多个问卷、中文和英文，以及明暗主题。问卷 ID 和可复制的代码位于工作台的「分发」页。

Embed a VoxPop poll in any website. Each iframe adjusts to its own content height. Find the poll ID and ready-to-copy snippets in the poll’s Distribution tab. [VoxPop](https://github.com/TNT-Likely/voxpop)

## HTML

把示例域名换成你的 VoxPop 部署，`POLL_ID` 换成问卷 ID。脚本自动挂载到页面中的问卷容器。使用 `data-voxpop="POLL_ID"` 的已有页面也可以继续使用。

Replace the example domain with your VoxPop host and `POLL_ID` with the poll ID. The script automatically mounts the poll when the page loads.

```html
<div class="voxpop-poll" data-poll="POLL_ID"
     data-lang="zh" data-theme="auto" data-accent="f8c91c"></div>
<script defer src="https://polls.example.com/embed.js"></script>
```

| 属性 / Attribute | 参数 / Option | 可选值与默认行为 / Values and defaults |
| --- | --- | --- |
| `data-lang` | `lang` | `zh` 或 `en`。省略时优先采用外层页面的 `html lang`，其余情况交给问卷选择语言。 Defaults to the host page language when supported. |
| `data-theme` | `theme` | `auto`、`light`、`dark`。省略时使用问卷站的外观偏好。 Omit to use the poll site's appearance preference. |
| `data-accent` | `accent` | 六位十六进制颜色，可带 `#`。省略时使用问卷强调色。 Six hex digits, optionally prefixed with `#`. Defaults to the poll accent. |

## npm / Bundlers

在使用方项目里安装本仓库的包，路径替换为你的本地检出目录。然后在容器元素就绪后调用 `mount`。`host` 填问卷站域名，`poll` 填问卷 ID。

To use the embed code from this checkout, install the local package into your consumer project. Call `mount` after the container exists, passing the VoxPop origin and poll ID.

```bash
npm install /path/to/voxpop/packages/voxpop-embed
```

```js
import VoxPop from 'voxpop-embed';

VoxPop.mount(document.querySelector('#poll-box'), {
  host: 'https://polls.example.com',
  poll: 'POLL_ID',
  lang: 'en',
  theme: 'auto',
});
```

也可以直接使用 `/embed/POLL_ID?lang=en` 作为 iframe 地址，并在外层指定宽高。 For a plain iframe, use the same embed URL and set its width and height on the host page.

## License

MIT © 2026 TNT-Likely
