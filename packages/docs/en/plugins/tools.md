# Utility plugins

Add track menu actions, respond to track changes or edit the play queue. Utility plugins can omit `platforms`.

Each example is a separate `src/index.ts`. Create the project with its plugin ID.

```bash
pnpm create @splayer/plugin org.example.copy --template tool
cd org.example.copy
pnpm install
```

## Copy track info {#copy}

Declare [`menus` and `menuClick`](/en/plugins/api#menus) with the `ui` grant. The player writes the returned text to the clipboard and shows the message.

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.copy",
  name: "Copy track info",
  grant: ["ui"],
  settings: [
    {
      key: "withArtist",
      type: "switch",
      label: "Include artist names",
      default: true,
    },
  ],
  menus: [{ id: "copy", label: "Copy track info" }],

  /** Format the text using the current preference. */
  menuClick({ track }, context) {
    const artists = track.artists.map((artist) => artist.name).join(" / ");
    const include = context.getSetting<boolean>("withArtist");
    const text = include && artists ? `${artists} - ${track.title}` : track.title;
    return { copyText: text, toast: "Track info copied" };
  },
});
```

Each click reads the current value with [`getSetting`](/en/plugins/host#get-setting), so this switch needs no listener. For multiple actions, branch on `menuId` in the first argument to `menuClick`.

## Track notifications {#notifications}

Declare [`trackChange`](/en/plugins/player#track-change) in `events` and subscribe during `activate`. Only [system notifications](/en/plugins/host#notify) need `ui`. Listening to events requires no `control` grant.

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.notify",
  name: "Track notifications",
  grant: ["ui"],
  events: ["trackChange"],

  /** Skip private tracks and empty queues. */
  activate(context) {
    context.player.on("trackChange", async ({ track }) => {
      if (!track?.title.trim()) return;
      await context.notify(track.title.trim().slice(0, 1000));
    });
  },
});
```

The player sends an initial snapshot on activation, then updates on track changes. It removes subscriptions on deactivation. Close timers, file watchers and connections you create in [`deactivate`](/en/plugins/api#deactivate).

## Same artist next {#queue}

This menu appears only on local tracks. It uses `library` to [search the local library](/en/plugins/host#search-library) and `control` to [queue the next track](/en/plugins/player#add-to-queue).

```ts
import { definePlugin } from "@splayer/sdk";

export default definePlugin({
  id: "org.example.next",
  name: "Same artist next",
  grant: ["ui", "library", "control"],
  menus: [{ id: "next", label: "Play same artist next", sources: ["local"] }],

  /** Find a different local track by the same artist. */
  async menuClick({ track }, { music, player }) {
    const name = track.artists[0]?.name.trim();
    if (!name) return { toast: "No artist information" };

    const { tracks } = await music.searchLibrary(name.slice(0, 200), 50);
    const next = tracks.find((item) => {
      if (item.id === track.id) return false;
      return item.artists.some((artist) => artist.name.trim() === name);
    });
    if (!next) return { toast: "No other track found" };

    await player.addToQueue([next], "next");
    return { toast: `Up next ${next.title}` };
  },
});
```

The handler checks the first 50 results for an exact match on the first artist’s name and skips the current track.

## Package and install {#pack}

```bash
pnpm check
pnpm build
```

[Install the resulting `.spkg`](/en/plugins/#install) and check the required permissions in the plugin details. To combine features, use one `definePlugin` with a shared `grant` list, one `activate` and one `menuClick` handler.
