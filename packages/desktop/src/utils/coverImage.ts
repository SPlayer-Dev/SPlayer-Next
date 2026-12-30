/** 只复用当前封面的解码任务，请求完成后不保留像素数据 */
let pending: { url: string; image: Promise<HTMLImageElement | null> } | undefined;

/**
 * 在画布使用前完成解码，远端封面通过播放器的图片请求读取以兼容跨域资源
 * @param url - 缩略图、本地资源或内嵌封面
 * @returns 完成解码的图片，失败时返回空
 */
const decodeCover = async (url: string): Promise<HTMLImageElement | null> => {
  let localUrl: string | undefined;
  try {
    if (/^https?:\/\//i.test(url)) {
      const result = await window.api.system.fetchRemoteBytes(url);
      if (!result.success || !result.data?.length) return null;
      localUrl = URL.createObjectURL(new Blob([new Uint8Array(result.data)]));
    }
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.decoding = "async";
    image.src = localUrl ?? url;
    await image.decode();
    return image;
  } catch {
    return null;
  } finally {
    if (localUrl) URL.revokeObjectURL(localUrl);
  }
};

/**
 * 背景和取色同时读取同一封面时共享请求
 * @param url - 当前展示的封面地址
 * @returns 可供画布直接读取的图片
 */
export const loadCoverImage = (url: string): Promise<HTMLImageElement | null> => {
  if (pending?.url === url) return pending.image;
  const image = decodeCover(url).finally(() => {
    if (pending?.image === image) pending = undefined;
  });
  pending = { url, image };
  return image;
};
