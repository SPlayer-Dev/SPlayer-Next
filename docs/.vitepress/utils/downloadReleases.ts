import { UPDATE_CHANNELS, type UpdateChannel } from "@shared/types/settings";

const REPO = "SPlayer-Dev/SPlayer-Next";
export const RELEASES_URL = `https://github.com/${REPO}/releases`;

interface GitHubRelease {
  tag_name: string;
  name: string | null;
  published_at: string;
  prerelease: boolean;
  draft: boolean;
  assets: { name: string; browser_download_url: string; size: number }[];
}

export type ChannelReleases = Partial<Record<UpdateChannel, GitHubRelease>>;

/**
 * 按发布工作流的标签区分通道，排除草稿、历史 Alpha 和非版本发布
 * @param release - GitHub 发布记录
 * @returns 可在下载页展示的通道
 */
const getReleaseChannel = ({
  draft,
  prerelease,
  tag_name: tag,
}: GitHubRelease): UpdateChannel | undefined => {
  if (draft) return;
  if (!prerelease) return /^v\d+\.\d+\.\d+$/.test(tag) ? "stable" : undefined;
  if (tag === "nightly") return "nightly";
  return /^v\d+\.\d+\.\d+-beta\.\d+$/.test(tag) ? "beta" : undefined;
};

/**
 * 按时间从新到旧读取发布列表，只保留各通道的最新版本
 * @param signal - 离开下载页时取消请求
 * @returns 已发布的通道及其版本信息
 */
export const fetchChannelReleases = async (signal: AbortSignal): Promise<ChannelReleases> => {
  const releases: ChannelReleases = {};
  for (let page = 1; ; page++) {
    const response = await fetch(
      `https://api.github.com/repos/${REPO}/releases?per_page=10&page=${page}`,
      { signal },
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const entries: GitHubRelease[] = await response.json();
    for (const entry of entries) {
      const channel = getReleaseChannel(entry);
      if (channel && !releases[channel]) releases[channel] = entry;
    }
    if (
      UPDATE_CHANNELS.every((id) => releases[id]) ||
      !response.headers.get("Link")?.includes('rel="next"')
    ) {
      return releases;
    }
  }
};
