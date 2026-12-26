interface QQMusicVipIdentity {
  vip?: number;
  eight?: number;
  twelve?: number;
  HugeVip?: number;
  huge_vip?: number;
  ExpVip?: number;
  exp_vip?: number;
  GroupVipFlag?: number;
  group_vip_flag?: number;
  CPLoverFlag?: number;
  cp_lover_flag?: number;
  level?: number;
}

export interface QQMusicVipData {
  svip?: number;
  identity?: QQMusicVipIdentity;
}

/**
 * 提取 QM 会员标识，普通用户的音乐等级不能当作会员等级
 * @param data - vip_login_base 响应
 * @returns 会员状态及有效等级，未返回权益字段时无法判断
 */
export const normalizeQQMusicVip = (
  data: QQMusicVipData | null,
): { isVip: boolean; vipLevel?: number } | undefined => {
  const identity = data?.identity;
  const flags = [
    data?.svip,
    identity?.vip,
    identity?.eight,
    identity?.twelve,
    identity?.HugeVip,
    identity?.huge_vip,
    identity?.ExpVip,
    identity?.exp_vip,
    identity?.GroupVipFlag,
    identity?.group_vip_flag,
    identity?.CPLoverFlag,
    identity?.cp_lover_flag,
  ].filter((flag) => /^\d+$/.test(String(flag)));
  if (!flags.length) return undefined;
  const isVip = flags.some((flag) => Number(flag) > 0);
  const level = Number(identity?.level);
  return isVip && Number.isSafeInteger(level) && level > 0 ? { isVip, vipLevel: level } : { isVip };
};
