import type { KGDiscoverItem } from "@shared/types/platform/kugou";
import { decodeName, fillCover, getKgAppid, getKgClientver } from "../core/config";
import { getDeviceMid, signParamsKey } from "../core/crypto";
import { getKugouSession } from "../core/credentials";
import { kgGatewayRequest } from "../core/request";
import type { KGParams } from "../core/types";

const HOME_LIMIT = 12;

interface Special {
  global_collection_id: string;
  specialname: string;
  nickname?: string;
  imgurl?: string;
}

/** 按登录状态读取 KG 推荐歌单，歌单全局编号可直接进入歌曲列表 */
export const recommend_playlists = async ({ loggedIn }: KGParams = {}) => {
  const session = getKugouSession();
  const userid = loggedIn === true && session.token && session.userid ? session.userid : 0;
  const time = Math.floor(Date.now() / 1000);
  const result = await kgGatewayRequest<{ data: { special_list: Special[] } }>(
    "/v2/special_recommend",
    {
      method: "POST",
      anonymous: !userid,
      headers: { "x-router": "specialrec.service.kugou.com" },
      data: {
        appid: getKgAppid(),
        clientver: getKgClientver(),
        mid: getDeviceMid(),
        platform: "android",
        clienttime: time,
        userid,
        module_id: 1,
        page: 1,
        pagesize: HOME_LIMIT,
        key: signParamsKey(String(time)),
        special_recommend: {
          withtag: 1,
          withsong: 1,
          sort: 1,
          ugc: 1,
          is_selected: 0,
          withrecommend: 1,
          area_code: 1,
          categoryid: 0,
        },
        req_multi: 1,
        retrun_min: 5,
        return_special_falg: 1,
      },
    },
  );
  const playlists: KGDiscoverItem[] = [];
  for (const item of result.data.special_list) {
    const id = item.global_collection_id;
    if (!id || !item.specialname || playlists.some((p) => p.id === id)) continue;
    playlists.push({
      id,
      name: decodeName(item.specialname),
      cover: fillCover(item.imgurl),
      subtitle: decodeName(item.nickname),
    });
    if (playlists.length === HOME_LIMIT) break;
  }
  return { code: 200, playlists };
};

interface Singer {
  singerid: number;
  singername: string;
  imgurl?: string;
}

/** 使用分页热度列表，避免拉取整个按拼音分组的歌手目录 */
export const top_artists = async () => {
  const result = await kgGatewayRequest<{ data: { info: Singer[] } }>("/ocean/v6/singer/list", {
    anonymous: true,
    params: { page: 1, pagesize: HOME_LIMIT, showtype: 1, type: 0 },
  });
  const artists: KGDiscoverItem[] = result.data.info
    .filter((item) => item.singerid > 0 && item.singername)
    .map((item) => ({
      id: String(item.singerid),
      name: decodeName(item.singername),
      cover: fillCover(item.imgurl),
    }));
  return { code: 200, artists };
};

interface NewAlbum {
  albumid: number;
  albumname: string;
  singername?: string;
  songcount?: number;
  imgurl?: string;
}

/** 合并 KG 新碟首发的四个地区分组，按专辑编号去重 */
export const new_albums = async () => {
  const { data } = await kgGatewayRequest<{
    data: Partial<Record<"chn" | "eur" | "jpn" | "kor", NewAlbum[]>>;
  }>("/musicadservice/v1/mobile_newalbum_sp", {
    anonymous: true,
    method: "POST",
    data: { apiver: 1, page: 1, pagesize: HOME_LIMIT, withpriv: 1, token: "" },
  });
  const albums: KGDiscoverItem[] = [];
  for (const group of [data.chn, data.eur, data.jpn, data.kor]) {
    for (const item of group ?? []) {
      const id = String(item.albumid);
      if (!item.albumid || !item.albumname || albums.some((a) => a.id === id)) continue;
      albums.push({
        id,
        name: decodeName(item.albumname),
        cover: fillCover(item.imgurl),
        subtitle: decodeName(item.singername),
        trackCount: item.songcount,
      });
    }
  }
  return { code: 200, albums: albums.slice(0, HOME_LIMIT) };
};
