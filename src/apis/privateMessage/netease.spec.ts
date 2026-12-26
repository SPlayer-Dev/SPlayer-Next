import { describe, expect, it } from "vitest";
import {
  buildTogetherShareLink,
  extractTogetherShortCode,
  parseTogetherInvite,
} from "@shared/types/together";
import {
  extractTogetherInviteFromPayload,
  parsePrivateMessageBody,
} from "@shared/types/privateMessage";
import { parseConversationPage, parseHistoryPage } from "./netease";

describe("双人邀请在分享文案、协议唤起和私信中的识别一致", () => {
  const invite = { roomId: "room_123", inviterId: "20002" };
  const native = "orpheus://nm/play/listenTogether?roomId=room_123&inviterUid=20002";
  const web = buildTogetherShareLink(invite.roomId, invite.inviterId, "10");
  const wrapped = "orpheus://open?url1=" + encodeURIComponent(native);
  const shortLink = buildTogetherShareLink(invite.roomId, invite.inviterId);

  it("只从明确的 NCM 短链入口提取短码，不将未知短链直接当成邀请", () => {
    const link = "https://163cn.tv/Abc_d-1";
    expect(extractTogetherShortCode("一起听吧～" + link + "（分享）")).toBe("Abc_d-1");
    expect(extractTogetherShortCode(link)).toBe("Abc_d-1");
    expect(parseTogetherInvite(link)).toBeNull();
    for (const text of [
      link + "/path",
      link + "?x=1",
      "https://163cn.tv.example.org/Abc",
      "https://example.org/?url=" + link,
      link + "a".repeat(66),
    ]) {
      expect(extractTogetherShortCode(text)).toBeNull();
    }
  });

  it.each([
    `来一起听歌吧～ ${web}。`,
    `来一起听歌吧～ ${shortLink}（来自NCM）`,
    `${shortLink}～`,
    `'${shortLink}'`,
    `https://example.org，${shortLink}`,
    `${shortLink}，https://example.org/?a=1&b=2`,
    `${shortLink}(来自NCM)`,
    "https://st.music.163.com/listen-together/share/?songId=10&roomId=room_123&inviterId=20002",
    native,
    "orpheus://nm/play/listenTogether?inviterName=同学&roomId=room_123&inviterId=20002",
    wrapped,
    encodeURIComponent(wrapped),
    `orpheus://open?url2=${encodeURIComponent(web)}`,
    `orpheus://open?url=${encodeURIComponent(wrapped)}`,
    web.replaceAll("&", "&amp;"),
  ])("识别官方邀请 %s", (text) => {
    expect(parseTogetherInvite(text)).toEqual(invite);
    expect(extractTogetherInviteFromPayload({ generalMsg: { nativeUrl: text } })).toEqual(invite);
  });

  it.each(["O'Neil", "Tom(1)", "黄（老师）", "小明，早", "Anna Lee"])(
    "昵称 %s 中的标点不能截断邀请参数或后续跟听标志",
    (name) => {
      const pair = native.replace("?", `?inviterName=${name}&`);
      const follow = `${native}&inviterName=${name}&isFLT=true`;
      for (const url of [pair, "orpheus://open?url1=" + encodeURIComponent(pair)]) {
        expect(parseTogetherInvite(url)).toEqual(invite);
        expect(
          parsePrivateMessageBody({ type: 23, generalMsg: { nativeUrl: url } }).card,
        ).toMatchObject({
          kind: "together_invite",
          ...invite,
        });
      }
      for (const url of [follow, "orpheus://open?url1=" + encodeURIComponent(follow)]) {
        expect(parseTogetherInvite(url)).toBeNull();
        expect(
          parsePrivateMessageBody({ type: 23, generalMsg: { nativeUrl: url } }).card,
        ).toBeNull();
      }
    },
  );

  it.each([
    web.replace("st.music.163.com", "example.org"),
    web.replace("/listen-together/share/index.html", "/song"),
    native.replace("/play/listenTogether", "/play/song"),
    native.replace("/play/listenTogether", "/multiListenTogether/joinRoom"),
    web.replace("/share/", "/multishare/"),
    `${web}&isFLT=1`,
    `${wrapped}&isFLT=true`,
    `orpheus://open?url1=${encodeURIComponent(native + "&isFLT=true")}`,
    `https://example.org/?url=${encodeURIComponent(native)}`,
  ])("不把无关链接、多人房或跟听识别成双人邀请 %s", (text) => {
    expect(parseTogetherInvite(text)).toBeNull();
    expect(extractTogetherInviteFromPayload({ generalMsg: { nativeUrl: text } })).toBeNull();
  });
});

describe("NCM 私信与一起听邀请卡片解析", () => {
  it("从真实 type=23 原生 generalMsg.nativeUrl 嵌套 url1 中提取双人一起听邀请", () => {
    const nested =
      "orpheus://open?url1=" +
      encodeURIComponent(
        "orpheus://nm/play/listenTogether?roomId=room_abc_12345&inviterId=1983042710&inviterName=Friend&showWindow=true",
      ) +
      "&url2=" +
      encodeURIComponent(
        "https://st.music.163.com/app-upgrade/index/index.html?type=listenTogether",
      );

    const raw = JSON.stringify({
      type: 23,
      msg: "我邀请你一起听歌",
      generalMsg: {
        title: "邀请你一起听歌",
        subTitle: "点击加入房间",
        cover: "http://p1.music.126.net/cover.jpg",
        nativeUrl: nested,
        webUrl: "https://st.music.163.com/app-upgrade/index/index.html?type=listenTogether",
      },
    });

    const parsed = parsePrivateMessageBody(raw);
    expect(parsed.card).toEqual({
      kind: "together_invite",
      roomId: "room_abc_12345",
      inviterId: "1983042710",
      title: "邀请你一起听歌",
      subtitle: "点击加入房间",
      cover: "https://p1.music.126.net/cover.jpg",
    });
  });

  it("拒绝多人房与跟听卡片，避免误走双人入房流程", () => {
    const multi =
      "orpheus://open?url1=" +
      encodeURIComponent(
        "orpheus://nm/multiListenTogether/joinRoom?roomId=room_multi&inviterId=1983042710",
      );
    expect(extractTogetherInviteFromPayload({ generalMsg: { nativeUrl: multi } })).toBeNull();

    const flt =
      "https://st.music.163.com/listen-together/share/index.html?roomId=room_flt&inviterId=1983042710&isFLT=true";
    expect(extractTogetherInviteFromPayload(flt)).toBeNull();
  });

  it("解析 type=51 一起听记录卡片与单曲分享卡片", () => {
    const recordRaw = JSON.stringify({
      type: 51,
      bizChannel: "music_listen_together",
      bizAdaptiveBody: {
        title: "你们一起听了 35 分钟",
        timeTitle: "今天 22:10",
        creatorAvatarUrl: "http://p1.music.126.net/a.jpg",
        acceptorAvatarUrl: "https://p1.music.126.net/b.jpg",
      },
    });
    expect(parsePrivateMessageBody(recordRaw).card).toEqual({
      kind: "together_record",
      title: "你们一起听了 35 分钟",
      subtitle: "今天 22:10",
      creatorAvatar: "https://p1.music.126.net/a.jpg",
      acceptorAvatar: "https://p1.music.126.net/b.jpg",
    });

    const songRaw = JSON.stringify({
      type: 1,
      msg: "推荐这首",
      song: {
        id: 430026359,
        name: "夏の肖像",
        artists: [{ name: "ヨルシカ" }],
        album: { picUrl: "http://p1.music.126.net/s.jpg" },
      },
    });
    expect(parsePrivateMessageBody(songRaw)).toEqual({
      text: "推荐这首",
      card: {
        kind: "song",
        id: "430026359",
        title: "夏の肖像",
        subtitle: "ヨルシカ",
        cover: "https://p1.music.126.net/s.jpg",
      },
    });
  });

  it("正确解析会话列表与按时间升序的聊天记录", () => {
    const conv = parseConversationPage(
      {
        code: 200,
        more: false,
        newMsgCount: 3,
        msgs: [
          {
            fromUser: { userId: 20002, nickname: "同学", avatarUrl: "https://a/1.jpg" },
            toUser: { userId: 10001, nickname: "我", avatarUrl: "" },
            lastMsg: JSON.stringify({
              type: 6,
              msg: "来听歌 https://st.music.163.com/listen-together/share/index.html?roomId=r1&inviterId=20002",
            }),
            lastMsgTime: 1700000005000,
            newMsgCount: 2,
          },
        ],
      },
      "10001",
    );
    expect(conv.totalUnread).toBe(3);
    expect(conv.items).toHaveLength(1);
    expect(conv.items[0].hasTogetherInvite).toBe(true);

    const hist = parseHistoryPage(
      {
        code: 200,
        more: false,
        msgs: [
          {
            id: 2,
            time: 1700000002000,
            fromUser: { userId: 10001 },
            toUser: { userId: 20002 },
            msg: JSON.stringify({ msg: "来了" }),
          },
          {
            id: 1,
            time: 1700000001000,
            fromUser: { userId: 20002 },
            toUser: { userId: 10001 },
            msg: JSON.stringify({ msg: "一起听吗" }),
          },
        ],
      },
      "10001",
      "20002",
    );
    expect(hist.items.map((m) => m.text)).toEqual(["一起听吗", "来了"]);
    expect(hist.before).toBe(1700000001000);
  });
});
