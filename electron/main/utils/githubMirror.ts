import { net } from "electron";
import { store } from "@main/store";

/** 内置 GitHub 镜像前缀，按顺序尝试并在末尾回退直连 */
export const GITHUB_MIRROR_PREFIXES = [
  "https://gh.monlor.com/",
  "https://ghproxy.io/",
  "https://wget.la/",
  "https://ghproxy.net/",
  "https://edgeone.gh-proxy.org/",
  "https://hk.gh-proxy.org/",
  "https://cdn.gh-proxy.org/",
  "https://gh-proxy.com/",
  "https://gh-proxy.org/",
  "https://fastgit.cc/",
] as const;

/** 需要走镜像的 GitHub 域名 */
const MIRROR_HOSTS = new Set([
  "github.com",
  "www.github.com",
  "api.github.com",
  "raw.githubusercontent.com",
  "gist.githubusercontent.com",
  "codeload.github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

/** 单次镜像请求超时，避免失效镜像阻塞后续线路的回退 */
const MIRROR_TIMEOUT_MS = 8_000;

/** 不能转发给第三方镜像的敏感请求头 */
const SENSITIVE_HEADERS = ["authorization", "cookie", "proxy-authorization"];

/** 记录同一配置下最近成功的线路，优先复用 */
let preferred: { key: string; prefix: string } | null = null;

/**
 * 将自定义镜像前缀规范为以 / 结尾的地址
 * @param value - 用户填写的镜像前缀
 * @returns 规范化后的前缀，无效时返回 null
 */
const normalizePrefix = (value: string): string | null => {
  const raw = value.trim();
  if (!raw) return null;
  if (raw.includes("?") || raw.includes("#")) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    return url.href.endsWith("/") ? url.href : `${url.href}/`;
  } catch {
    return null;
  }
};

/**
 * 判断 URL 域名是否属于可代理的 GitHub 资源域名
 * @param hostname - 域名
 * @returns 是否可走 GitHub 镜像
 */
export const isGithubMirrorHost = (hostname: string): boolean =>
  MIRROR_HOSTS.has(hostname.toLowerCase());

/**
 * 判断 URL 是否为可走镜像的 GitHub 地址
 * @param url - 待判断的地址
 * @returns 是否可走 GitHub 镜像
 */
export const isGithubMirrorUrl = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      !parsed.username &&
      !parsed.password &&
      isGithubMirrorHost(parsed.hostname)
    );
  } catch {
    return false;
  }
};

/**
 * 判断请求是否可以安全地转发给第三方镜像
 * @param init - 请求参数
 * @returns 仅无敏感请求头、凭据的安全方法可走镜像
 */
const canMirrorRequest = (init: RequestInit): boolean => {
  const method = (init.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return false;
  if (init.credentials === "include") return false;
  const headers = new Headers(init.headers);
  return !SENSITIVE_HEADERS.some((name) => headers.has(name));
};

/**
 * 读取当前配置下的 GitHub 镜像前缀
 * @returns 按优先级排列的镜像前缀，直连时为空数组
 */
export const getGithubMirrorPrefixes = (): string[] => {
  const config = store.get("system.githubMirror");
  if (config?.mode === "off") return [];
  if (config?.mode === "custom") {
    if (typeof config.prefix !== "string") return [];
    const prefix = normalizePrefix(config.prefix);
    return prefix ? [prefix] : [];
  }
  return [...GITHUB_MIRROR_PREFIXES];
};

/**
 * 返回本次应尝试的线路顺序，末尾空字符串表示直连
 * @returns 镜像前缀与直连标记组成的候选列表
 */
export const getGithubMirrorCandidates = (): string[] => {
  const prefixes = getGithubMirrorPrefixes();
  if (prefixes.length === 0) return [""];
  const key = prefixes.join("\n");
  const remembered = preferred?.key === key ? preferred.prefix : null;
  if (remembered === "") return ["", ...prefixes];
  if (remembered && prefixes.includes(remembered)) {
    return [remembered, ...prefixes.filter((prefix) => prefix !== remembered), ""];
  }
  return [...prefixes, ""];
};

/**
 * 记录本次成功的线路，同一配置下下次优先尝试
 * @param prefix - 成功的镜像前缀，空字符串表示直连
 */
export const rememberGithubMirror = (prefix: string): void => {
  const prefixes = getGithubMirrorPrefixes();
  if (prefix && !prefixes.includes(prefix)) return;
  preferred = { key: prefixes.join("\n"), prefix };
};

/**
 * 将 GitHub 原始地址转换为镜像地址
 * @param url - GitHub 原始地址
 * @param prefix - 镜像前缀
 * @returns 镜像地址；非 GitHub 地址或前缀无效时返回 null
 */
export const mirrorGithubUrl = (url: string, prefix: string): string | null => {
  const normalized = normalizePrefix(prefix);
  if (!normalized || !isGithubMirrorUrl(url)) return null;
  return `${normalized}${url}`;
};

/** 单个线路候选 */
export interface GithubUrlCandidate {
  /** 实际请求地址 */
  url: string;
  /** 使用的镜像前缀，空字符串表示直连 */
  prefix: string;
}

/**
 * 生成 GitHub 地址的镜像与直连候选列表
 * @param url - 原始地址
 * @returns 去重后的候选列表，非 GitHub 地址只返回直连
 */
export const getGithubUrlCandidates = (url: string): GithubUrlCandidate[] => {
  if (!isGithubMirrorUrl(url)) return [{ url, prefix: "" }];
  const candidates: GithubUrlCandidate[] = [];
  const seen = new Set<string>();
  for (const prefix of getGithubMirrorCandidates()) {
    const candidate = prefix ? mirrorGithubUrl(url, prefix) : url;
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    candidates.push({ url: candidate, prefix });
  }
  return candidates;
};

/**
 * 生成 GitHub 地址的镜像与直连地址列表
 * @param url - 原始地址
 * @returns 按尝试顺序排列的 URL
 */
export const getGithubUrls = (url: string): string[] =>
  getGithubUrlCandidates(url).map((candidate) => candidate.url);

/** GitHub 请求可选参数 */
interface GithubFetchOptions {
  /** 单次请求超时时间 */
  timeoutMs: number;
  /** 所有线路的重定向策略，默认跟随 */
  redirect?: RequestRedirect;
}

/**
 * 按镜像优先顺序请求 GitHub 地址，失败或非成功状态时回退下一条线路
 * @param url - 请求地址
 * @param init - 请求参数，signal 会作用于所有线路
 * @param options - 超时与重定向策略
 * @returns 成功响应，或最后一条线路的响应
 */
export const fetchGithub = async (
  url: string,
  init: RequestInit = {},
  options: GithubFetchOptions,
): Promise<Response> => {
  const github = isGithubMirrorUrl(url);
  const mirrorAllowed = github && canMirrorRequest(init);
  const candidates = mirrorAllowed ? getGithubUrlCandidates(url) : [{ url, prefix: "" }];
  let lastError: unknown;
  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index];
    const last = index === candidates.length - 1;
    const timeout = candidate.prefix
      ? Math.min(options.timeoutMs, MIRROR_TIMEOUT_MS)
      : options.timeoutMs;
    const signal = init.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(timeout)])
      : AbortSignal.timeout(timeout);
    const request: RequestInit = { ...init, signal };
    if (options.redirect) request.redirect = options.redirect;
    try {
      const response = await net.fetch(candidate.url, request);
      if (response.ok || !mirrorAllowed || last) {
        if (response.ok && mirrorAllowed) rememberGithubMirror(candidate.prefix);
        return response;
      }
      await response.body?.cancel().catch(() => {});
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      if (init.signal?.aborted) throw error;
      lastError = error;
    }
  }
  throw lastError ?? new Error("GitHub 请求失败");
};
