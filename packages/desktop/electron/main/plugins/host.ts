import { PluginErrorCodes } from "@shared/defaults/plugin-api";
import { hostRequest } from "./net";
import {
  pluginStorageGet,
  pluginStorageKeys,
  pluginStorageRemove,
  pluginStorageSet,
} from "./storage";
import { playerControl } from "@main/services/playerControl";
import { z } from "zod/v4";
import { searchOnline, searchLibrary, trackSchema } from "@main/services/music";
import { Notification } from "electron";
import * as nowPlaying from "@main/services/nowPlaying";
import type {
  HostRequestOptions,
  OnlineSearchOptions,
  PlaybackQueueOptions,
  PackageManifest,
  PluginGrant,
} from "@splayer/sdk";

import { evaluatePage, openLoginWindow } from "@main/window/login";
import type { HostCall } from "./protocol";

/**
 * 反向调用以宿主绑定的插件和平台为准，开始和返回时都检查当前授权
 * @param definition - 提供调用方身份和平台归属的静态清单
 * @param grants - 调用发起时允许访问的宿主服务
 * @param call - 插件进程发来的宿主服务请求
 * @param signal - 调用取消或插件停用信号
 * @param platform - 本次调用绑定的平台，菜单和生命周期调用不绑定平台
 * @returns 获授权服务返回的数据
 */
export const dispatchHostCall = async (
  definition: Pick<PackageManifest, "id" | "name" | "platforms">,
  grants: ReadonlyMap<PluginGrant, AbortController>,
  call: HostCall,
  signal: AbortSignal,
  platform?: string,
): Promise<unknown> => {
  const { id: pluginId, name: pluginName, platforms } = definition;
  const { method, args } = call;
  signal.throwIfAborted();
  let requiredGrant: PluginGrant | undefined;
  if (method === "request" || method === "music.searchOnline") requiredGrant = "network";
  else if (method === "music.searchLibrary") requiredGrant = "library";
  else if (method.startsWith("web.")) requiredGrant = "web";
  else if (method === "notify") requiredGrant = "ui";
  else if (method.startsWith("player.")) requiredGrant = "control";
  const permission = requiredGrant && grants.get(requiredGrant);
  if (requiredGrant && !permission) {
    throw Object.assign(new Error(`plugin "${pluginId}" lacks "${requiredGrant}" grant`), {
      code: PluginErrorCodes.PERMISSION_DENIED,
    });
  }
  const active = permission ? AbortSignal.any([signal, permission.signal]) : signal;
  let data: unknown;
  switch (method) {
    case "request":
      data = await hostRequest(args[0] as string, (args[1] ?? {}) as HostRequestOptions, active);
      break;
    case "storage.get":
      data = await pluginStorageGet(pluginId, args[0] as string);
      break;
    case "storage.set":
      await pluginStorageSet(pluginId, args[0] as string, args[1]);
      break;
    case "storage.remove":
      await pluginStorageRemove(pluginId, args[0] as string);
      break;
    case "storage.keys":
      data = await pluginStorageKeys(pluginId);
      break;
    case "player.play":
      playerControl.play();
      break;
    case "player.pause":
      playerControl.pause();
      break;
    case "player.next":
      playerControl.next();
      break;
    case "player.prev":
      playerControl.prev();
      break;
    case "player.seek": {
      const positionMs = Number(args[0]);
      // 插件侧即发即忘：吞掉引擎 rejection，不阻塞 hostCall 返回
      if (Number.isFinite(positionMs) && positionMs >= 0) {
        void playerControl.seek(positionMs).catch(() => {});
      }
      break;
    }
    case "player.setVolume": {
      const volume = Number(args[0]);
      if (Number.isFinite(volume) && volume >= 0 && volume <= 1) playerControl.setVolume(volume);
      break;
    }
    case "player.getPosition":
      data = playerControl.getPosition();
      break;
    case "player.stop":
      playerControl.stop();
      break;
    case "player.getQueue": {
      const queue = await playerControl.getQueue(args[0] as PlaybackQueueOptions | undefined);
      data = { ...queue, tracks: queue.tracks.map((track) => (track?.ownerId ? null : track)) };
      break;
    }
    case "player.getStatus":
      data = playerControl.getStatus();
      break;
    case "player.getNowPlaying": {
      const snap = nowPlaying.lightSnapshot();
      data = snap.track?.ownerId
        ? {
            ...snap,
            track: null,
            liked: false,
            lyricAvailable: false,
            lyricLineCount: 0,
            lyricOffsetMs: 0,
          }
        : snap;
      break;
    }
    case "player.playTrack": {
      const track = trackSchema.parse(args[0]);
      playerControl.playTrack(track);
      data = { id: track.id, source: track.source };
      break;
    }
    case "player.addToQueue": {
      const tracks = z.array(trackSchema).min(1).max(50).parse(args[0]);
      const position = z.enum(["next", "end"]).parse(args[1] ?? "next");
      playerControl.addToQueue(tracks, position);
      data = { count: tracks.length };
      break;
    }
    case "player.setPlayMode": {
      const mode = z
        .strictObject({
          repeat: z.enum(["list", "one"]).optional(),
          shuffle: z.enum(["on", "off"]).optional(),
        })
        .refine((value) => value.repeat || value.shuffle, "Empty play mode")
        .parse(args[0]);
      if (mode.repeat) playerControl.setRepeat(mode.repeat);
      if (mode.shuffle) playerControl.setShuffle(mode.shuffle);
      break;
    }
    case "music.searchOnline":
      if (
        platforms.some(
          (item) => "id" in item && item.id === (args[0] as OnlineSearchOptions)?.platform,
        )
      )
        throw new Error("不能通过宿主递归调用自身平台");
      data = await searchOnline(args[0] as OnlineSearchOptions, active);
      break;
    case "music.searchLibrary":
      data = searchLibrary(args[0] as string, args[1] as number | undefined);
      break;
    case "web.login":
    case "web.evaluate": {
      if (!platform || !platforms.some((item) => "id" in item && item.id === platform))
        throw new Error("当前调用没有平台归属");
      const scope = pluginId + "/" + platform;
      data =
        method === "web.login"
          ? await openLoginWindow(scope, args[0], active)
          : await evaluatePage(scope, args[0], signal, active);
      break;
    }
    case "notify": {
      const message = z.string().trim().min(1).max(1000).parse(args[0]);
      if (!Notification.isSupported()) throw new Error("System notifications are unavailable");
      new Notification({ title: pluginName, body: message }).show();
      break;
    }
    default:
      throw Object.assign(new Error(`unknown host method: ${method}`), {
        code: PluginErrorCodes.UNKNOWN,
      });
  }
  active.throwIfAborted();
  return data;
};
