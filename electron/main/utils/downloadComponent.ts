import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { net } from "electron";

/**
 * 流式下载组件并按内置摘要校验，失败文件由调用方清理
 * @param url - 下载地址
 * @param target - 暂存路径
 * @param asset - 发布字节数与摘要
 * @param signal - 取消信号
 * @param progress - 已下载字节数回调
 */
export const downloadComponent = async (
  url: string,
  target: string,
  asset: { bytes: number; sha256: string },
  signal: AbortSignal,
  progress: (received: number) => void,
): Promise<void> => {
  const response = await net.fetch(url, { signal, credentials: "omit" });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }
  const body = response.body;
  const hash = createHash("sha256");
  let received = 0;
  let announcedAt = 0;
  const source = (async function* () {
    for await (const chunk of body) {
      received += chunk.byteLength;
      if (received > asset.bytes) throw new Error("组件超过发布大小");
      hash.update(chunk);
      if (performance.now() - announcedAt >= 200) {
        announcedAt = performance.now();
        progress(received);
      }
      yield chunk;
    }
  })();
  await writeFile(target, source, { signal });
  if (received !== asset.bytes || hash.digest("hex") !== asset.sha256)
    throw new Error("组件校验失败");
  progress(received);
};
