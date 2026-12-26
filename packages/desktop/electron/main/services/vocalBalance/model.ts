import { app } from "electron";
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { playerLog } from "@main/utils/logger";

export type VocalSeparator = ReturnType<typeof createVocalSeparator>;

/**
 * 创建可中断的独立推理进程，在同一进程上连续提交播放窗口
 * @param modelDirectory - 已校验的模型和动态库目录
 * @returns 一次处理一个窗口的分离器
 */
export const createVocalSeparator = (modelDirectory: string) => {
  const binary = process.platform === "win32" ? "vocal-worker.exe" : "vocal-worker";
  const root = app.isPackaged
    ? join(process.resourcesPath, "native")
    : resolve(app.getAppPath(), "../..", process.env.CARGO_TARGET_DIR ?? "target", "release");
  const child = spawn(join(root, binary), [modelDirectory], {
    windowsHide: true,
    cwd: modelDirectory,
  });
  let output = new Uint8Array();
  let received = 0;
  let closed: Error | undefined;
  let pending: PromiseWithResolvers<Float32Array> | undefined;

  /**
   * 结束当前请求并回收进程，超时后即使原生推理仍阻塞也不能占用工作集
   * @param reason - 请求终止的原因
   */
  const stop = (reason: Error): void => {
    if (closed) return;
    closed = reason;
    pending?.reject(closed);
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  };

  child.on("error", () => stop(new Error("人声分离进程异常")));
  child.stdin.on("error", stop);
  child.stdout.on("error", stop);
  child.stderr.on("data", (chunk: Buffer) => playerLog.warn("人声分离", chunk.toString().trim()));
  child.on("exit", (code, signal) => stop(new Error(`人声分离进程已退出 (${signal ?? code})`)));
  child.stdout.on("data", (chunk: Buffer) => {
    if (!pending || received + chunk.length > output.length)
      return stop(new Error("人声分离进程输出无效"));
    output.set(chunk, received);
    received += chunk.length;
    if (received === output.length) {
      pending.resolve(new Float32Array(output.buffer));
      output = new Uint8Array();
    }
  });

  return {
    /**
     * 分离一个可包含重叠上下文的立体声窗口
     * @param pcm - 44.1 kHz 交错双声道采样
     * @returns 与输入等长的人声估计
     */
    async separate(pcm: Float32Array): Promise<Float32Array> {
      if (closed) throw closed;
      if (pending) throw new Error("人声分离进程正在处理上一窗口");
      pending = Promise.withResolvers<Float32Array>();
      const timeout = setTimeout(() => stop(new Error("人声分离推理超时")), 60_000);
      try {
        output = new Uint8Array(pcm.byteLength);
        received = 0;
        const header = Buffer.allocUnsafe(4);
        header.writeUInt32LE(pcm.length / 2);
        child.stdin.write(header);
        child.stdin.write(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
        return await pending.promise;
      } finally {
        clearTimeout(timeout);
        pending = undefined;
      }
    },
    /** 终止在途推理并释放模型 */
    close() {
      stop(new Error("人声分离已取消"));
    },
  };
};
