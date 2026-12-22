import type { Track } from "@shared/types/player";

/**
 * 清理歌曲元数据中的空白与常见分隔符
 * @param text - 原始曲名、歌手或专辑名
 * @returns 用于候选比较的文本
 */
export const normalizeMetadata = (text: string | undefined | null): string => {
  if (!text) return "";
  return text.toLowerCase().replace(/[、&;，,/|()·・\s\-_'"`~!?？！.。]+/g, "");
};

/**
 * 判断任一非空文本是否包含另一个非空文本
 * @param left - 已清理的原曲文本
 * @param right - 已清理的候选文本
 */
export const bothContains = (left: string, right: string): boolean =>
  left.length > 0 && right.length > 0 && (left.includes(right) || right.includes(left));

/**
 * 比较曲目时长，缺少有效时长时不视为命中
 * @param leftMs - 原曲时长（毫秒）
 * @param rightMs - 候选时长（毫秒）
 * @param toleranceMs - 允许的最大偏差（毫秒）
 */
export const durationClose = (leftMs?: number, rightMs?: number, toleranceMs = 5000): boolean =>
  !!leftMs && !!rightMs && Math.abs(leftMs - rightMs) <= toleranceMs;

/**
 * 判断已知时长差是否超过歌词与标签匹配的阈值
 * @param leftMs - 原曲时长（毫秒）
 * @param rightMs - 候选时长（毫秒）
 */
export const durationFar = (leftMs?: number, rightMs?: number): boolean =>
  !!leftMs && !!rightMs && Math.abs(leftMs - rightMs) > 20000;

/**
 * 按歌词与标签候选的共同权重计分，筛选条件由调用方决定
 * @param match - 各项元数据的匹配结果
 * @returns 候选分数
 */
export const scoreCandidate = (match: {
  /** 曲名完全相同 */
  titleExact: boolean;
  /** 曲名为子串匹配 */
  titlePartial: boolean;
  /** 歌手完全命中 */
  artistExact: boolean;
  /** 歌手部分命中 */
  artistPartial: boolean;
  /** 专辑名称相同 */
  album: boolean;
  /** 时长接近 */
  duration: boolean;
}): number => {
  const title = match.titleExact ? 10 : match.titlePartial ? 4 : 0;
  const artist = match.artistExact ? 5 : match.artistPartial ? 2 : 0;
  return title + artist + (match.album ? 2 : 0) + (match.duration ? 3 : 0);
};

/** 归一化后的候选项 */
export interface TrackCandidate<Extra = unknown> {
  name: string;
  artist: string;
  album?: string;
  /** 毫秒 */
  duration?: number;
  extra: Extra;
}

/**
 * 歌词匹配与历史缓存键还需忽略弯引号
 * @param text - 待匹配文本
 */
export const normalize = (text: string | undefined | null): string =>
  normalizeMetadata(text).replace(/[‘’“”]/g, "");

/** 拆分候选歌手文本 */
const splitArtists = (text: string | undefined | null): string[] =>
  (text ?? "")
    .split(/[、&;，,/|·・]+/g)
    .map(normalize)
    .filter(Boolean);

/** Track 全部歌手归一化 */
export const normalizeTrackArtists = (track: Track): string[] =>
  track.artists.map((artist) => normalize(artist.name)).filter(Boolean);

/** 歌手是否有可用交集 */
export const artistMatches = (
  candidateArtist: string | undefined | null,
  trackArtists: readonly string[],
): { exact: boolean; contains: boolean } => {
  if (trackArtists.length === 0) return { exact: false, contains: false };
  const candFull = normalize(candidateArtist);
  const candParts = splitArtists(candidateArtist);
  if (!candFull) return { exact: false, contains: false };
  const exact = trackArtists.some(
    (artist) => candFull === artist || candParts.some((part) => part === artist),
  );
  if (exact) return { exact: true, contains: false };
  const contains = trackArtists.some(
    (artist) =>
      artist.length >= 2 &&
      (bothContains(candFull, artist) || candParts.some((part) => bothContains(part, artist))),
  );
  return { exact: false, contains };
};

/** 子串命中时短串占长串的最低长度比，过低视为巧合 */
const NAME_CONTAIN_MIN_RATIO = 0.34;

/**
 * 从候选列表里挑出最匹配 track 的那一个
 *
 * 硬性条件（不满足直接跳过）
 *  - name 全等，或双向 includes 且短串占长串比例 ≥ NAME_CONTAIN_MIN_RATIO
 *  - 双方都给了 duration 时，差距不能超过 20s
 *  - track 有 artist 时，候选必须命中至少一个 artist，避免同名异歌手误匹配
 *
 * 打分规则（分数越高越优先）
 *  - name 全等：+10；name 子串命中：+4
 *  - artist 全等：+5；artist 双向 includes：+2
 *  - album 全等（且 track 有 album）：+2
 *  - duration 接近（±5s）：+3
 */
export const pickBestCandidate = <E>(
  candidates: TrackCandidate<E>[],
  track: Track,
): TrackCandidate<E> | null => {
  const trackName = normalize(track.title);
  const trackArtists = normalizeTrackArtists(track);
  const trackAlbum = normalize(track.album?.name);
  const trackDuration = track.duration;

  let best: TrackCandidate<E> | null = null;
  let bestScore = 0;

  for (const candidate of candidates) {
    const candName = normalize(candidate.name);
    const candAlbum = normalize(candidate.album);

    const nameExact = candName.length > 0 && candName === trackName;
    if (!nameExact) {
      if (!bothContains(candName, trackName)) continue;
      const longer = Math.max(candName.length, trackName.length);
      const shorter = Math.min(candName.length, trackName.length);
      if (shorter / longer < NAME_CONTAIN_MIN_RATIO) continue;
    }

    if (durationFar(candidate.duration, trackDuration)) continue;

    const artist = artistMatches(candidate.artist, trackArtists);
    if (trackArtists.length > 0 && !artist.exact && !artist.contains) continue;
    // 置信度地板：name 仅子串命中时必须有 artist 或时长佐证，否则视为巧合 substring 丢弃
    if (
      !nameExact &&
      !artist.exact &&
      !artist.contains &&
      !durationClose(candidate.duration, trackDuration)
    ) {
      continue;
    }

    const score = scoreCandidate({
      titleExact: nameExact,
      titlePartial: !nameExact,
      artistExact: artist.exact,
      artistPartial: artist.contains,
      album: !!trackAlbum && candAlbum === trackAlbum,
      duration: durationClose(candidate.duration, trackDuration),
    });

    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  return best;
};
