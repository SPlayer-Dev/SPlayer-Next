import type { Theme } from "vitepress";
import DefaultTheme from "vitepress/theme";
import { h } from "vue";
import "./custom.css";
import DownloadPage from "../components/DownloadPage.vue";
import HomeHeroArtwork from "../components/HomeHeroArtwork.vue";

export default {
  extends: DefaultTheme,
  Layout: () => h(DefaultTheme.Layout, null, { "home-hero-image": () => h(HomeHeroArtwork) }),
  enhanceApp({ app }) {
    // 注册全局组件
    app.component("DownloadPage", DownloadPage);
  },
} satisfies Theme;
