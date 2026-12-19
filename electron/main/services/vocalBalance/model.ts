import { app } from "electron";
import { fork } from "node:child_process";
import { createRequire } from "node:module";
import { delimiter, dirname, join } from "node:path";

export type VocalSeparator = ReturnType<typeof createVocalSeparator>;

/**
 * 创建可中断的独立推理进程，在同一进程上连续提交播放窗口
 * @param modelDirectory - 包含双轨模型文件的目录
 * @returns 一次处理一个窗口的分离器
 */
export const createVocalSeparator = (modelDirectory: string) => {
  const require = createRequire(import.meta.url);
  const platform = process.platform === "win32" ? "win" : process.platform;
  const runtime = createRequire(require.resolve("sherpa-onnx-node")).resolve(
    `sherpa-onnx-${platform}-${process.arch}/package.json`,
  );
  const unpack = /([\\/])app\.asar(?=[\\/]|$)/;
  const libraryDirectory = dirname(runtime).replace(unpack, "$1app.asar.unpacked");
  const root = app.getAppPath().replace(unpack, "$1app.asar.unpacked");
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" } as NodeJS.ProcessEnv;
  const pathKey =
    process.platform === "win32"
      ? Object.keys(env).find((key) => key.toLowerCase() === "path") || "PATH"
      : process.platform === "darwin"
        ? "DYLD_LIBRARY_PATH"
        : "LD_LIBRARY_PATH";
  env[pathKey] = [libraryDirectory, env[pathKey]].filter(Boolean).join(delimiter);
  const child = fork(join(root, "out", "main", "vocal-balance.worker.mjs"), [modelDirectory], {
    env,
    execArgv: [],
    serialization: "advanced",
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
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
  child.on("disconnect", () => stop(new Error("人声分离进程已断开")));
  child.on("exit", (code, signal) => stop(new Error(`人声分离进程已退出 (${signal ?? code})`)));
  child.on("message", (reply: { vocals?: Float32Array } | null) => {
    if (!pending) return;
    if (!(reply?.vocals instanceof Float32Array)) return stop(new Error("人声分离进程输出无效"));
    pending.resolve(reply.vocals);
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
        child.send(pcm, (error) => {
          if (error) stop(new Error("人声分离请求发送失败"));
        });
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
