import { definePlugin } from "@splayer/sdk";
import { demo } from "./demo/index.js";

export default definePlugin({
  id: "org.example.music",
  name: "示例音源",
  platforms: [demo],
});
