import { app } from "electron";
import { fork } from "node:child_process";
import { createRequire } from "node:module";
import { delimiter, dirname, join } from "node:path";
import type { VocalBalanceModel } from "@shared/types/vocalBalance";

export type VocalSeparator = ReturnType<typeof createVocalSeparator>;

/**
 * 创建可中断的独立推理进程，在同一进程上连续提交播放窗口
 * @param modelDirectory - 包含双轨模型文件的目录
 * @param model - 此次分离使用的模式
 * @returns 一次处理一个窗口的分离器
 */
export function createVocalSeparator(modelDirectory: string, model: VocalBalanceModel) {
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
  const child = fork(
    join(root, "out", "main", "vocal-balance.worker.js"),
    [modelDirectory, model],
    {
      env,
      execArgv: [],
      serialization: "advanced",
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    },
  );
  let closed: Error | undefined;
  let stderr = "";
  let pending:
    { resolve: (value: Float32Array) => void; reject: (error: Error) => void } | undefined;

  /**
   * 使进程关闭或崩溃时等待音频的请求也能结束
   * @param reason - 中断或进程退出的原因
   */
  function stop(reason: Error): void {
    closed ??= reason;
    pending?.reject(closed);
    pending = undefined;
  }

  child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
    stderr = (stderr + chunk).slice(-2048);
  });
  child.on("error", stop);
  child.on("exit", (code, signal) =>
    stop(new Error(stderr.trim() || `人声分离进程已退出 (${signal ?? code})`)),
  );
  child.on("message", (reply: { vocals?: Float32Array; error?: string }) => {
    if (reply.vocals instanceof Float32Array) pending?.resolve(reply.vocals);
    else pending?.reject(new Error(reply.error || "人声分离进程输出无效"));
    pending = undefined;
  });

  return {
    /**
     * 分离一个可包含重叠上下文的立体声窗口
     * @param pcm - 44.1 kHz 交错双声道采样
     * @returns 与输入等长的人声估计
     */
    separate(pcm: Float32Array): Promise<Float32Array> {
      return new Promise<Float32Array>((resolve, reject) => {
        if (closed) return reject(closed);
        if (pending) return reject(new Error("人声分离进程正在处理上一窗口"));
        pending = { resolve, reject };
        child.send(pcm, (error) => {
          if (error) stop(error);
        });
      });
    },
    /** 终止在途推理并释放模型 */
    close() {
      stop(new Error("人声分离已取消"));
      child.kill();
    },
  };
}
