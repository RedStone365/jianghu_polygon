/**
 * 门派与武学套路配置（八大门派 + 散人 + 古谱残卷）
 *
 * 纯数据模块，不依赖 store / THREE / DOM，供存档清洗、技能执行器与界面共用。
 * 武器不再自带技能：一切招式都来自 MartialArtSet.skills；
 * 战斗为纯 ARPG 判定（冷却 + 真气 + 倍率 + 攻击形状/位移 + 状态 + 削韧），没有虚招/架招克制。
 */
import type { WeaponId } from "./palette";

export type SchoolId =
  | "none"
  | "wudang" | "shaolin" | "emei" | "gaibang"
  | "tangmen" | "jinyiwei" | "junzitang" | "jilegu";

export type ArtId =
  | "jianghu_cuqian"
  | "wudang_taijijian" | "wudang_taijiquan"
  | "shaolin_weituogun" | "shaolin_longzhua" | "shaolin_taizuchangquan"
  | "emei_libieci" | "emei_yunvjian" | "emei_jindingmianzhang"
  | "gaibang_lianhuazhang" | "gaibang_dagoubang" | "gaibang_kusangbang"
  | "tangmen_mihunbiao" | "tangmen_jinsheci"
  | "jinyiwei_yingzhua" | "jinyiwei_zhuihunzhua"
  | "junzitang_luoyingfeihua" | "junzitang_xiaoyaotui"
  | "jilegu_zhuifengdao" | "jilegu_duoming13"
  | "ancient_xuezhai" | "ancient_canhe";

export type MoveKind = "basic" | "active" | "ultimate";

/**
 * 招式执行形态（执行器按此分派，具体数值全在招式中）：
 * - strike  原地/扇形/圆形/直线一击，hits > 1 为连续多段
 * - field   持续性多段气场（跟随自身或身前）
 * - leap    轻功跃向落点后范围重击
 * - dash    带位移的突进/后撤/突刺（hitAt 决定命中位置）
 * - blink   瞬移（目标身后 / 侧面 / 前方）后打击
 * - pull    拉扯前方敌人并眩晕
 * - wave    向前推进的剑气波，每名敌人只命中一次
 * - buff    自身增益：回血 / 护体减伤 / 增攻 / 净化 / 震退
 * - delayed 延迟爆发（脚下法阵 → 冲天震击）
 * - feint   后撤再反身突刺（打狗棒法 · 反截狗臀）
 * - swords  飞剑环绕后齐射（玉女剑法 · 素心剑影）
 */
export type ArtPattern =
  | "strike" | "field" | "leap" | "dash" | "blink" | "pull"
  | "wave" | "buff" | "delayed" | "feint" | "swords" | "shoot";

export type FxStyle =
  | "taiji-sword" | "taiji" | "staff" | "claw" | "dagger" | "petal" | "ice" | "lotus" | "bamboo"
  | "basic" | "dart" | "blade" | "wind";

export type MoveAnim = "slash" | "swipe" | "thrust" | "slam" | "cast" | "shoot";

export interface HitShape {
  kind: "sector" | "circle" | "rect";
  /** sector 半径 / circle 半径 / rect 长度 */
  range: number;
  /** sector 扇形角（弧度） */
  arc?: number;
  /** rect 半宽 */
  width?: number;
  /** circle 圆心前移距离 */
  offset?: number;
}

export interface MartialArtSkill {
  id: string;
  name: string;
  kind: MoveKind;
  desc: string;
  cd: number;
  qi: number;
  pattern: ArtPattern;
  /** 主倍率（多段/持续招为每段倍率） */
  mult: number;
  /** 段数（默认 1） */
  hits?: number;
  /** 段间隔（秒） */
  interval?: number;
  shape: HitShape;
  knock?: number;
  /** 削韧值（每段） */
  poise?: number;
  /** 眩晕秒数 */
  stun?: number;
  /** 击飞初速（击飞时长 ≈ 0.12 × 该值；8 ≈ 1 秒） */
  knockup?: number;
  /** 迟缓秒数 */
  slow?: number;
  /** 流血层数（每段） */
  bleed?: number;
  /** 破甲秒数 */
  armorBreak?: number;
  /** 拉扯力度 */
  pull?: number;
  /** wave 飞行距离 */
  travel?: number;
  /** shoot：相邻飞镖的夹角（弧度）与飞行速度 / 穿透次数 */
  spread?: number;
  speed?: number;
  pierce?: number;
  /** shoot：命中后滞留原地，再追加切割段数（每段同样按 mult 结算） */
  whirl?: number;
  /** field：落点在准星指向的地面区域（超出 aimRange 则夹到最大距离） */
  atAim?: boolean;
  /** field atAim：落点距自身的最大距离（默认 5.5） */
  aimRange?: number;
  /** buff：淬毒状态 —— 持续期间所有攻击附加流血并提升暴击率 */
  envenom?: { dur: number; crit: number };
  /** 位移距离（dash / leap / blink / feint 用） */
  dash?: number;
  dashDur?: number;
  dashMode?: "forward" | "back" | "behind" | "side";
  /** dash 命中取点：dest 落点 / origin 起点 / path 沿途 */
  hitAt?: "dest" | "origin" | "path";
  delay?: number;
  /** 回复最大气血比例（0~1） */
  healPct?: number;
  /** 护体：减伤比例与时长 */
  guard?: { dur: number; dr: number };
  /** 增攻：倍率加成与时长 */
  atkBuff?: { dur: number; mul: number };
  /** 净化自身异常 */
  cleanse?: boolean;
  /** 震退半径（buff 用，无伤害） */
  shove?: number;
  /** 对流血目标额外倍率（1.3 = +30%） */
  bonusVsBleed?: number;
  /** 对浮空目标额外倍率 */
  bonusVsAir?: number;
  /** 对眩晕 / 拉扯 / 浮空（受控）目标额外倍率 */
  bonusVsControl?: number;
  /** 引爆流血：额外倍率并清除目标流血 */
  detonateBleed?: number;
  /** 命中每段回复真气 */
  qiOnHit?: number;
  /** 流血触发概率（0~1，缺省为必中） */
  bleedChance?: number;
  forceCrit?: boolean;
  /** 多段招：眩晕/击飞只在最后一段生效（避免把后续段数打空） */
  endControl?: boolean;
  color: number;
  accent?: number;
  style: FxStyle;
  anim: MoveAnim;
  shake?: number;
  hitstop?: number;
  /** 大招横幅（不填则由执行器拼「招式名」） */
  banner?: string;
}

export interface SchoolDef {
  id: SchoolId;
  name: string;
  motto: string;
  color: number;
  /** 拜入师门赠送的套路（已实装） */
  starterArtIds: ArtId[];
  /** 镇派套路（声望达标解锁；可能仍为预留） */
  supremeArtId?: ArtId;
  /** 声望解锁阈值 */
  repThreshold: number;
  /** 门派其余预留套路（展示用） */
  reservedArtIds?: ArtId[];
}

export type ArtTier = "basic" | "advanced" | "supreme" | "ancient";

export interface MartialArtSet {
  id: ArtId;
  name: string;
  /** 所属门派 / 势力；散人为 none */
  schoolId: SchoolId;
  tier: ArtTier;
  /** 适用武器类型（可多选） */
  requiredWeaponTypes: WeaponId[];
  motto: string;
  style: FxStyle;
  color: number;
  /** 是否已实装可战斗招式；false 表示预留配置 */
  playable?: boolean;
  /** 未习得 / 预留时的获取提示 */
  hint?: string;
  /** 古谱残卷需求（集齐后自动习得） */
  scrollNeed?: number;
  /** 6~8 个独立技能 */
  skills: MartialArtSkill[];
}

/** 兼容旧命名 */
export type ArtMove = MartialArtSkill;
export type ArtDef = MartialArtSet;

/** 套路招式的按键：普攻 LMB / 收尾 RMB / 中间招式依次 Q E G X Z V */
export const ART_ACTIVE_KEYS = ["Q", "E", "G", "X", "Z", "V"] as const;

const LEGACY_ARTS: ArtDef[] = [
  /* =====================================================================
   *  武当派
   * ===================================================================== */
  {
    id: "wudang_taijijian",
    schoolId: "wudang",
    name: "太极剑法",
    tier: "advanced",
    requiredWeaponTypes: ["sword"],
    motto: "剑走轻灵，圆转如意",
    style: "taiji-sword",
    color: 0x7fe3ff,
    skills: [
      {
        id: "sanyue", name: "三环套月", kind: "basic",
        desc: "向前三段快速剑斩，总倍率 1.2，命中每段回复 3 点真气。",
        cd: 0.6, qi: 0, pattern: "strike", mult: 0.4, hits: 3, interval: 0.09,
        shape: { kind: "sector", range: 3.3, arc: 1.7 },
        knock: 2, poise: 6, qiOnHit: 3, color: 0x7fe3ff, accent: 0xe6fbff,
        style: "taiji-sword", anim: "slash",
      },
      {
        id: "xianren", name: "仙人指路", kind: "active",
        desc: "短距直线突刺，倍率 1.4，轻微击退。",
        cd: 3.5, qi: 10, pattern: "dash", mult: 1.4,
        shape: { kind: "rect", range: 4.6, width: 0.8 },
        dash: 3.4, dashDur: 0.12, dashMode: "forward", hitAt: "path",
        knock: 6, poise: 18, color: 0x8fe8ff, accent: 0xffffff,
        style: "taiji-sword", anim: "thrust",
      },
      {
        id: "shizi", name: "狮子摇头", kind: "active",
        desc: "原地 360° 环形剑气横扫，倍率 1.6，附带 1.5 秒迟缓。",
        cd: 5, qi: 15, pattern: "strike", mult: 1.6,
        shape: { kind: "circle", range: 3.4 },
        knock: 7, poise: 16, slow: 1.5, color: 0x7fe3ff, accent: 0xdff8ff,
        style: "taiji-sword", anim: "swipe",
      },
      {
        id: "qingting", name: "蜻蜓点水", kind: "active",
        desc: "轻功向前跃出并下劈，倍率 1.5，命中击飞 0.8 秒。",
        cd: 6, qi: 15, pattern: "leap", mult: 1.5,
        shape: { kind: "circle", range: 2.8 },
        dash: 5.5, dashDur: 0.44, knock: 3, poise: 22, knockup: 6.4,
        color: 0x9fe9ff, accent: 0xffffff, style: "taiji-sword", anim: "slam",
      },
      {
        id: "fengsao", name: "风扫梅花", kind: "active",
        desc: "连续三次扇形剑风斩击，每段 0.7，附加流血。",
        cd: 7, qi: 20, pattern: "strike", mult: 0.7, hits: 3, interval: 0.17,
        shape: { kind: "sector", range: 4.0, arc: 1.85 },
        knock: 4, poise: 9, bleed: 1, color: 0x8fe8ff, accent: 0xfff1c2,
        style: "taiji-sword", anim: "slash",
      },
      {
        id: "lanquewei", name: "揽雀尾", kind: "active",
        desc: "周身化出淡青太极气罩 2.5 秒：减伤 40%，并震开近身敌人。",
        cd: 12, qi: 25, pattern: "buff", mult: 0,
        shape: { kind: "circle", range: 3.2 },
        guard: { dur: 2.5, dr: 0.4 }, shove: 13,
        color: 0x9fe8ff, accent: 0xdff8ff, style: "taiji", anim: "cast",
      },
      {
        id: "tianma", name: "天马行空", kind: "ultimate",
        desc: "凝聚剑意放出巨大月牙剑气波，倍率 2.6，附带破甲。",
        cd: 14, qi: 35, pattern: "wave", mult: 2.6, travel: 16,
        shape: { kind: "circle", range: 2.5 },
        knock: 10, poise: 55, armorBreak: 8, forceCrit: true,
        color: 0x6fdcff, accent: 0xffffff, style: "taiji-sword", anim: "swipe",
        shake: 0.5, hitstop: 0.05, banner: "天 马 行 空",
      },
    ],
  },
  {
    id: "wudang_taijiquan",
    schoolId: "wudang",
    name: "太极拳",
    tier: "supreme",
    requiredWeaponTypes: ["knuckles"],
    motto: "一羽不能加，蝇虫不能落",
    style: "taiji",
    color: 0x9fe8ff,
    skills: [
      {
        id: "qishi", name: "起势", kind: "basic",
        desc: "双掌前推气劲，倍率 1.1。",
        cd: 0.6, qi: 0, pattern: "strike", mult: 1.1,
        shape: { kind: "sector", range: 3.1, arc: 1.35 },
        knock: 5, poise: 12, color: 0x9fe8ff, accent: 0xf2f6f2,
        style: "taiji", anim: "thrust",
      },
      {
        id: "yema", name: "野马分鬃", kind: "active",
        desc: "侧身突进贴靠，倍率 1.5，高韧性削减。",
        cd: 4, qi: 12, pattern: "dash", mult: 1.5,
        shape: { kind: "sector", range: 3.2, arc: 1.4 },
        dash: 3.0, dashDur: 0.12, dashMode: "forward", hitAt: "dest",
        knock: 7, poise: 42, color: 0x9fe8ff, accent: 0xffffff,
        style: "taiji", anim: "thrust",
      },
      {
        id: "baihe", name: "白鹤亮翅", kind: "active",
        desc: "双臂上扬震击，倍率 1.6，击飞 1.0 秒。",
        cd: 5.5, qi: 18, pattern: "strike", mult: 1.6,
        shape: { kind: "sector", range: 3.2, arc: 2.4 },
        knock: 3, poise: 20, knockup: 8.0, color: 0xaef0ff, accent: 0xffffff,
        style: "taiji", anim: "slash",
      },
      {
        id: "yunshou", name: "云手", kind: "active",
        desc: "周身旋转气劲 1.8 秒，将周围敌人轻微牵引并造成四段伤害（每段 0.5）。",
        cd: 7, qi: 22, pattern: "field", mult: 0.5, hits: 4, interval: 0.45,
        shape: { kind: "circle", range: 3.6 },
        knock: 2, poise: 6, pull: 4, color: 0x9fe8ff, accent: 0xdff8ff,
        style: "taiji", anim: "swipe",
      },
      {
        id: "banlan", name: "搬拦捶", kind: "active",
        desc: "重拳蓄力直击，倍率 2.2，眩晕 1.5 秒并附带破甲。",
        cd: 8, qi: 25, pattern: "strike", mult: 2.2,
        shape: { kind: "rect", range: 4.2, width: 0.95 },
        knock: 9, poise: 65, stun: 1.5, armorBreak: 6, hitstop: 0.06, shake: 0.35,
        color: 0x8fe4ff, accent: 0xffffff, style: "taiji", anim: "thrust",
      },
      {
        id: "rufeng", name: "如封似闭", kind: "active",
        desc: "凝聚太极劲力护体 3 秒：回复 10% 气血，减伤 30%（韧性 +30%）。",
        cd: 14, qi: 30, pattern: "buff", mult: 0,
        shape: { kind: "circle", range: 2.6 },
        healPct: 0.1, guard: { dur: 3, dr: 0.3 },
        color: 0xbff3ff, accent: 0xffffff, style: "taiji", anim: "cast",
      },
      {
        id: "yinyang", name: "阴阳太极", kind: "ultimate",
        desc: "脚下展开巨大太极阵，短延迟后冲天震击：倍率 3.2，眩晕 1.8 秒，极高破韧。",
        cd: 18, qi: 45, pattern: "delayed", mult: 3.2, delay: 0.55,
        shape: { kind: "circle", range: 5.6 },
        knock: 12, poise: 120, stun: 1.8, armorBreak: 8, forceCrit: true,
        shake: 1.0, hitstop: 0.08, color: 0x8fe4ff, accent: 0xf6f3e6,
        style: "taiji", anim: "cast", banner: "阴 阳 太 极",
      },
    ],
  },

  /* =====================================================================
   *  少林派
   * ===================================================================== */
  {
    id: "shaolin_weituogun",
    schoolId: "shaolin",
    name: "韦陀棍法",
    tier: "advanced",
    requiredWeaponTypes: ["spear"],
    motto: "棍如韦陀，镇守山门",
    style: "staff",
    color: 0xffd166,
    skills: [
      {
        id: "bocao", name: "拨草寻蛇", kind: "basic",
        desc: "横扫接前刺两段，总倍率 1.2。",
        cd: 0.65, qi: 0, pattern: "strike", mult: 0.6, hits: 2, interval: 0.12,
        shape: { kind: "sector", range: 3.6, arc: 1.9 },
        knock: 3, poise: 7, color: 0xffd166, accent: 0xfff0c0,
        style: "staff", anim: "slash",
      },
      {
        id: "hengsao", name: "横扫千军", kind: "active",
        desc: "前方 220° 大范围棍风横扫，倍率 1.7，击退敌人。",
        cd: 4.5, qi: 14, pattern: "strike", mult: 1.7,
        shape: { kind: "sector", range: 4.1, arc: 3.8397 },
        knock: 11, poise: 24, color: 0xffc94a, accent: 0xfff1c2,
        style: "staff", anim: "swipe",
      },
      {
        id: "lipi", name: "力劈华山", kind: "active",
        desc: "纵身跃起双手重砸地面，倍率 2.0，附带破甲与高破韧。",
        cd: 6, qi: 20, pattern: "leap", mult: 2.0,
        shape: { kind: "circle", range: 3.2 },
        dash: 6.5, dashDur: 0.46, knock: 10, poise: 75, armorBreak: 7, shake: 0.5,
        color: 0xffcf5a, accent: 0xfff3cc, style: "staff", anim: "slam",
      },
      {
        id: "tiaolian", name: "挑帘式", kind: "active",
        desc: "自下而上猛力挑棍，倍率 1.5，击飞 1.2 秒。",
        cd: 5.5, qi: 16, pattern: "strike", mult: 1.5,
        shape: { kind: "sector", range: 3.4, arc: 1.0 },
        knock: 2, poise: 22, knockup: 9.6, color: 0xffd166, accent: 0xfff0c0,
        style: "staff", anim: "slash",
      },
      {
        id: "kuangfeng", name: "狂风扫叶", kind: "active",
        desc: "原地高速旋棍 1.6 秒，四段伤害（每段 0.65）。",
        cd: 8, qi: 24, pattern: "field", mult: 0.65, hits: 4, interval: 0.4,
        shape: { kind: "circle", range: 3.3 },
        knock: 4, poise: 10, color: 0xffc94a, accent: 0xfff1c2,
        style: "staff", anim: "swipe",
      },
      {
        id: "foguang", name: "佛光普照", kind: "ultimate",
        desc: "金光重击砸地形成环形冲击波，倍率 2.8，眩晕 1.5 秒。",
        cd: 15, qi: 35, pattern: "strike", mult: 2.8,
        shape: { kind: "circle", range: 5.2 },
        knock: 12, poise: 90, stun: 1.5, shake: 0.8, hitstop: 0.06,
        color: 0xffd166, accent: 0xfff6d6, style: "staff", anim: "slam",
        banner: "佛 光 普 照",
      },
    ],
  },
  {
    id: "shaolin_longzhua",
    schoolId: "shaolin",
    name: "龙爪手",
    tier: "supreme",
    requiredWeaponTypes: ["knuckles", "claw"],
    motto: "擒龙控鹤，爪裂金石",
    style: "claw",
    color: 0xffc04a,
    skills: [
      {
        id: "nayun", name: "拿云式", kind: "basic",
        desc: "快速双爪挥击，倍率 1.15，有概率叠加流血。",
        cd: 0.55, qi: 0, pattern: "strike", mult: 0.575, hits: 2, interval: 0.08,
        shape: { kind: "sector", range: 2.9, arc: 1.25 },
        knock: 2, poise: 6, bleed: 1, bleedChance: 0.5, color: 0xffc04a, accent: 0xffe9a8,
        style: "claw", anim: "swipe",
      },
      {
        id: "pikang", name: "批亢捣虚", kind: "active",
        desc: "向前突进爪击，倍率 1.6，附加破甲。",
        cd: 4, qi: 12, pattern: "dash", mult: 1.6,
        shape: { kind: "sector", range: 3.0, arc: 1.35 },
        dash: 3.2, dashDur: 0.11, dashMode: "forward", hitAt: "dest",
        knock: 6, poise: 32, armorBreak: 6, color: 0xffc04a, accent: 0xffe9a8,
        style: "claw", anim: "swipe",
      },
      {
        id: "qinlong", name: "擒龙控鹤", kind: "active",
        desc: "金色爪影将前方远处敌人拉至身前，倍率 1.3，眩晕 0.8 秒。",
        cd: 6, qi: 18, pattern: "pull", mult: 1.3,
        shape: { kind: "rect", range: 9.0, width: 2.4 },
        pull: 18, stun: 0.8, poise: 24, knock: 0,
        color: 0xffd166, accent: 0xfff1c2, style: "claw", anim: "cast",
      },
      {
        id: "fengjuan", name: "风卷残云", kind: "active",
        desc: "原地抓击并带起暗金气旋，倍率 1.8，叠加 2 层流血。",
        cd: 6.5, qi: 20, pattern: "strike", mult: 1.8,
        shape: { kind: "circle", range: 3.1 },
        knock: 6, poise: 20, bleed: 2, color: 0xd9a23a, accent: 0xffe9a8,
        style: "claw", anim: "swipe",
      },
      {
        id: "queyue", name: "缺月式", kind: "active",
        desc: "短距闪烁至目标侧面重爪下劈，倍率 2.1，高暴击加成。",
        cd: 7.5, qi: 24, pattern: "blink", mult: 2.1,
        shape: { kind: "sector", range: 3.0, arc: 1.5 },
        dash: 1.4, dashMode: "side", forceCrit: true,
        knock: 6, poise: 30, color: 0xffc04a, accent: 0xfff1c2,
        style: "claw", anim: "slash",
      },
      {
        id: "baocan", name: "抱残守缺", kind: "active",
        desc: "双爪锁喉式重击，倍率 2.4，对流血目标额外造成 30% 伤害。",
        cd: 10, qi: 28, pattern: "strike", mult: 2.4,
        shape: { kind: "sector", range: 3.0, arc: 1.1 },
        knock: 8, poise: 36, bonusVsBleed: 1.3, color: 0xffb03a, accent: 0xffe9a8,
        style: "claw", anim: "slash", shake: 0.25,
      },
      {
        id: "shenlong", name: "神龙摆尾", kind: "ultimate",
        desc: "连续三道金色巨爪撕裂前方大范围区域，总倍率 3.4，强力破韧并击飞 1.5 秒。",
        cd: 18, qi: 45, pattern: "strike", mult: 3.4 / 3, hits: 3, interval: 0.14,
        shape: { kind: "sector", range: 5.0, arc: 2.5 },
        knock: 8, poise: 42, knockup: 12, endControl: true,
        color: 0xffd166, accent: 0xfff6d6, style: "claw", anim: "swipe",
        shake: 0.6, hitstop: 0.05, banner: "神 龙 摆 尾",
      },
    ],
  },

  /* =====================================================================
   *  峨眉派
   * ===================================================================== */
  {
    id: "emei_libieci",
    schoolId: "emei",
    name: "离别刺",
    tier: "advanced",
    requiredWeaponTypes: ["dagger"],
    motto: "一寸相思一寸灰",
    style: "dagger",
    color: 0xff7aa8,
    skills: [
      {
        id: "xiangsi", name: "相思无尽", kind: "basic",
        desc: "极速双刺连击，总倍率 1.1。",
        cd: 0.45, qi: 0, pattern: "strike", mult: 0.55, hits: 2, interval: 0.06,
        shape: { kind: "sector", range: 2.7, arc: 1.15 },
        knock: 1, poise: 5, color: 0xff7aa8, accent: 0xffd0dc,
        style: "dagger", anim: "swipe",
      },
      {
        id: "lige", name: "离歌轻唱", kind: "active",
        desc: "向前滑步突刺并穿透敌人，倍率 1.5，附加流血。",
        cd: 3.5, qi: 10, pattern: "dash", mult: 1.5,
        shape: { kind: "rect", range: 4.6, width: 0.75 },
        dash: 4.2, dashDur: 0.12, dashMode: "forward", hitAt: "path",
        knock: 3, poise: 14, bleed: 1, color: 0xff6a9a, accent: 0xffdce6,
        style: "dagger", anim: "thrust",
      },
      {
        id: "cuncun", name: "寸寸断肠", kind: "active",
        desc: "连续四段高频短刺，总倍率 2.0，每段刷新流血时间。",
        cd: 5.5, qi: 18, pattern: "strike", mult: 0.5, hits: 4, interval: 0.085,
        shape: { kind: "sector", range: 2.8, arc: 1.05 },
        knock: 1, poise: 5, bleed: 1, color: 0xff7aa8, accent: 0xffe0e8,
        style: "dagger", anim: "thrust",
      },
      {
        id: "huimou", name: "回眸一笑", kind: "active",
        desc: "向后轻盈翻滚，并在原地留下粉色花瓣爆裂，倍率 1.4，迟缓 2 秒。",
        cd: 6, qi: 15, pattern: "dash", mult: 1.4,
        shape: { kind: "circle", range: 3.0 },
        dash: 4.0, dashDur: 0.2, dashMode: "back", hitAt: "origin",
        knock: 6, poise: 18, slow: 2.0, color: 0xff8fb8, accent: 0xffe4ee,
        style: "petal", anim: "cast",
      },
      {
        id: "henbie", name: "恨别离", kind: "active",
        desc: "瞬步至目标背后背刺一击，倍率 2.2，必定暴击。",
        cd: 8, qi: 22, pattern: "blink", mult: 2.2,
        shape: { kind: "sector", range: 2.8, arc: 1.3 },
        dash: 1.2, dashMode: "behind", forceCrit: true,
        knock: 4, poise: 26, bleed: 2, color: 0xff5a8a, accent: 0xffdce6,
        style: "dagger", anim: "thrust", hitstop: 0.05,
      },
      {
        id: "anran", name: "黯然销魂", kind: "ultimate",
        desc: "十字交叉疾风双刃斩，总倍率 2.7，引爆目标流血造成额外爆发伤害。",
        cd: 13, qi: 30, pattern: "strike", mult: 1.35, hits: 2, interval: 0.12,
        shape: { kind: "sector", range: 4.4, arc: 2.3 },
        knock: 9, poise: 34, detonateBleed: 1.0, color: 0xff5a78, accent: 0xffe0e0,
        style: "petal", anim: "slash", shake: 0.45, hitstop: 0.05, banner: "黯 然 销 魂",
      },
    ],
  },
  {
    id: "emei_yunvjian",
    schoolId: "emei",
    name: "玉女剑法",
    tier: "supreme",
    requiredWeaponTypes: ["sword"],
    motto: "冰心素影，剑雨无声",
    style: "ice",
    color: 0x9fe6ff,
    skills: [
      {
        id: "qingyin", name: "清音绝响", kind: "basic",
        desc: "轻盈斜劈两段，总倍率 1.15。",
        cd: 0.5, qi: 0, pattern: "strike", mult: 0.575, hits: 2, interval: 0.07,
        shape: { kind: "sector", range: 3.2, arc: 1.5 },
        knock: 2, poise: 6, color: 0x9fe6ff, accent: 0xffffff,
        style: "ice", anim: "slash",
      },
      {
        id: "xueluo", name: "雪落无声", kind: "active",
        desc: "冰蓝剑气扇形散射，倍率 1.5，迟缓 2.5 秒。",
        cd: 4, qi: 14, pattern: "strike", mult: 1.5,
        shape: { kind: "sector", range: 4.4, arc: 1.7 },
        knock: 4, poise: 16, slow: 2.5, color: 0xaeeaff, accent: 0xffffff,
        style: "ice", anim: "slash",
      },
      {
        id: "jinghong", name: "惊鸿照影", kind: "active",
        desc: "瞬移突进并向上挑剑，倍率 1.6，击飞 1.1 秒。",
        cd: 5.5, qi: 16, pattern: "blink", mult: 1.6,
        shape: { kind: "sector", range: 3.2, arc: 1.3 },
        dash: 4.0, dashMode: "forward", knock: 2, poise: 22, knockup: 8.8,
        color: 0xbff1ff, accent: 0xffffff, style: "ice", anim: "slash",
      },
      {
        id: "mantian", name: "漫天花雨", kind: "active",
        desc: "周身降下剑雨持续 2 秒，五段范围伤害（每段 0.55）。",
        cd: 7.5, qi: 24, pattern: "field", mult: 0.55, hits: 5, interval: 0.4,
        shape: { kind: "circle", range: 4.2 },
        knock: 2, poise: 7, color: 0x9fe6ff, accent: 0xffffff,
        style: "ice", anim: "cast",
      },
      {
        id: "yushu", name: "玉树临风", kind: "active",
        desc: "腾空连斩，倍率 2.1，对浮空目标伤害提升 30%。",
        cd: 8.5, qi: 25, pattern: "leap", mult: 2.1,
        shape: { kind: "circle", range: 3.2 },
        dash: 3.5, dashDur: 0.34, knock: 7, poise: 30, bonusVsAir: 1.3,
        color: 0xaeeaff, accent: 0xffffff, style: "ice", anim: "slash",
      },
      {
        id: "bingxin", name: "冰心玉壶", kind: "active",
        desc: "净化自身减速等异常状态，并立即回复 15% 气血。",
        cd: 15, qi: 25, pattern: "buff", mult: 0,
        shape: { kind: "circle", range: 2.4 },
        healPct: 0.15, cleanse: true, color: 0xcdf4ff, accent: 0xffffff,
        style: "ice", anim: "cast",
      },
      {
        id: "suxin", name: "素心剑影", kind: "ultimate",
        desc: "召唤多道飞剑环绕自身并齐射前方区域，总倍率 3.3，眩晕 1.2 秒并附迟缓。",
        cd: 18, qi: 45, pattern: "swords", mult: 1.1, hits: 3, interval: 0.12, delay: 0.45,
        shape: { kind: "sector", range: 6.4, arc: 0.95 },
        knock: 6, poise: 35, stun: 1.2, slow: 2.0,
        color: 0x9fe6ff, accent: 0xffffff, style: "ice", anim: "cast",
        shake: 0.5, hitstop: 0.05, banner: "素 心 剑 影",
      },
    ],
  },

  /* =====================================================================
   *  丐帮
   * ===================================================================== */
  {
    id: "gaibang_lianhuazhang",
    schoolId: "gaibang",
    name: "莲花掌",
    tier: "advanced",
    requiredWeaponTypes: ["knuckles"],
    motto: "掌出如莲，刚猛无俦",
    style: "lotus",
    color: 0xffb347,
    skills: [
      {
        id: "bubu", name: "步步生莲", kind: "basic",
        desc: "刚猛直拳接摆拳，总倍率 1.2。",
        cd: 0.6, qi: 0, pattern: "strike", mult: 0.6, hits: 2, interval: 0.1,
        shape: { kind: "sector", range: 3.0, arc: 1.3 },
        knock: 3, poise: 7, color: 0xffb347, accent: 0xffe08a,
        style: "lotus", anim: "thrust",
      },
      {
        id: "shuangfeng", name: "双峰贯耳", kind: "active",
        desc: "双手合击前方小范围，倍率 1.6，眩晕 1.0 秒。",
        cd: 4.5, qi: 14, pattern: "strike", mult: 1.6,
        shape: { kind: "sector", range: 2.8, arc: 1.2 },
        knock: 5, poise: 34, stun: 1.0, color: 0xffb347, accent: 0xfff0c0,
        style: "lotus", anim: "slam",
      },
      {
        id: "jiuhou", name: "酒后吐真", kind: "active",
        desc: "短暂蓄力向前喷出气浪掌风，倍率 1.7，附带破甲。",
        cd: 5.5, qi: 16, pattern: "strike", mult: 1.7,
        shape: { kind: "rect", range: 5.5, width: 1.3 },
        knock: 9, poise: 26, armorBreak: 7, color: 0xffa83a, accent: 0xffe8b0,
        style: "lotus", anim: "thrust",
      },
      {
        id: "daota", name: "倒踏莲花", kind: "active",
        desc: "低身扫堂腿接震击，倍率 1.5，击飞 1.0 秒。",
        cd: 6, qi: 18, pattern: "strike", mult: 1.5,
        shape: { kind: "circle", range: 3.0 },
        knock: 3, poise: 20, knockup: 8.0, color: 0xffb347, accent: 0xffe08a,
        style: "lotus", anim: "swipe",
      },
      {
        id: "jiaohua", name: "叫花睡梦", kind: "active",
        desc: "原地饮酒运功 1 秒：回复 18% 气血，攻击提升 20%，持续 5 秒。",
        cd: 16, qi: 20, pattern: "buff", mult: 0, delay: 1.0,
        shape: { kind: "circle", range: 1.6 },
        healPct: 0.18, atkBuff: { dur: 5, mul: 0.2 },
        color: 0xffc76a, accent: 0xfff0c0, style: "lotus", anim: "cast",
      },
      {
        id: "liandong", name: "莲动四方", kind: "ultimate",
        desc: "猛烈拍地激起多朵金色莲花气波，倍率 2.6，高破韧与击退。",
        cd: 14, qi: 32, pattern: "strike", mult: 2.6,
        shape: { kind: "circle", range: 4.6 },
        knock: 13, poise: 85, shake: 0.7, hitstop: 0.06,
        color: 0xffb347, accent: 0xfff3cc, style: "lotus", anim: "slam",
        banner: "莲 动 四 方",
      },
    ],
  },
  {
    id: "gaibang_dagoubang",
    schoolId: "gaibang",
    name: "打狗棒法",
    tier: "supreme",
    requiredWeaponTypes: ["spear"],
    motto: "棒影天下无狗",
    style: "bamboo",
    color: 0x6ee08a,
    skills: [
      {
        id: "bangda", name: "棒打双犬", kind: "basic",
        desc: "灵动左右点刺两段，总倍率 1.15。",
        cd: 0.55, qi: 0, pattern: "strike", mult: 0.575, hits: 2, interval: 0.08,
        shape: { kind: "rect", range: 3.6, width: 0.5 },
        knock: 3, poise: 6, color: 0x6ee08a, accent: 0xd8ffb0,
        style: "bamboo", anim: "thrust",
      },
      {
        id: "bodogou", name: "拨狗朝天", kind: "active",
        desc: "快速上挑击打，倍率 1.5，击飞 1.2 秒。",
        cd: 4, qi: 12, pattern: "strike", mult: 1.5,
        shape: { kind: "rect", range: 3.8, width: 0.75 },
        knock: 2, poise: 22, knockup: 9.6, color: 0x7de895, accent: 0xd8ffb0,
        style: "bamboo", anim: "slash",
      },
      {
        id: "hengda", name: "横打双狗", kind: "active",
        desc: "大弧度横向扫棒，倍率 1.7，击退前方群敌。",
        cd: 5, qi: 16, pattern: "strike", mult: 1.7,
        shape: { kind: "sector", range: 4.2, arc: 3.14 },
        knock: 11, poise: 22, color: 0x6ee08a, accent: 0xd8ffb0,
        style: "bamboo", anim: "swipe",
      },
      {
        id: "fanjie", name: "反截狗臀", kind: "active",
        desc: "灵活后撤再反身突刺，倍率 1.6，附带破甲。",
        cd: 5.5, qi: 16, pattern: "feint", mult: 1.6,
        shape: { kind: "rect", range: 5.4, width: 0.85 },
        dash: 5.4, knock: 6, poise: 34, armorBreak: 7,
        color: 0x6ee08a, accent: 0xd8ffb0, style: "bamboo", anim: "thrust",
      },
      {
        id: "egou", name: "恶狗拦路", kind: "active",
        desc: "前方连续挥棒形成棍墙 1.5 秒，拦截震退接近的敌人，每段 0.7。",
        cd: 8, qi: 24, pattern: "field", mult: 0.7, hits: 4, interval: 0.375,
        shape: { kind: "sector", range: 4.2, arc: 1.75 },
        knock: 9, poise: 9, color: 0x6ee08a, accent: 0xd8ffb0,
        style: "bamboo", anim: "swipe",
      },
      {
        id: "yabian", name: "压扁狗背", kind: "active",
        desc: "纵跃下压重砸，倍率 2.2，对浮空目标额外增伤并眩晕 1.2 秒。",
        cd: 8.5, qi: 26, pattern: "leap", mult: 2.2,
        shape: { kind: "circle", range: 3.0 },
        dash: 5.0, dashDur: 0.4, knock: 8, poise: 55, stun: 1.2, bonusVsAir: 1.3,
        color: 0x7de895, accent: 0xe4ffc6, style: "bamboo", anim: "slam",
      },
      {
        id: "bandogou", name: "绊狗脚", kind: "active",
        desc: "低位横扫大范围绊击，倍率 1.8，迟缓 3 秒。",
        cd: 9, qi: 24, pattern: "strike", mult: 1.8,
        shape: { kind: "sector", range: 4.2, arc: 3.5 },
        knock: 5, poise: 20, slow: 3.0, color: 0x6ee08a, accent: 0xd8ffb0,
        style: "bamboo", anim: "swipe",
      },
      {
        id: "tianxia", name: "天下无狗", kind: "ultimate",
        desc: "高速旋转挥舞翠绿竹棒，向四周迸发大量棒影气浪，总倍率 3.6，极高韧性削减并眩晕 1.5 秒。",
        cd: 18, qi: 45, pattern: "field", mult: 0.6, hits: 6, interval: 0.12,
        shape: { kind: "circle", range: 5.0 },
        knock: 8, poise: 26, stun: 1.5,
        color: 0x6ee08a, accent: 0xe4ffc6, style: "bamboo", anim: "swipe",
        shake: 0.55, hitstop: 0.05, banner: "天 下 无 狗",
      },
    ],
  },
];

/* =====================================================================
 *  散人入门套路（无门派默认赠送，适配全部兵器）
 * ===================================================================== */
const NEW_ARTS: ArtDef[] = [
  {
    id: "jianghu_cuqian",
    schoolId: "none",
    name: "江湖粗浅功",
    tier: "basic",
    requiredWeaponTypes: ["greatsword", "sword", "odachi", "katana", "spear", "bow", "claw", "shuriken", "knuckles", "dagger"],
    motto: "行走江湖，先求自保",
    style: "basic",
    color: 0xcfd6d8,
    hint: "散人入门功法，人人皆可修习",
    skills: [
      {
        id: "caokou", name: "粗浅砍击", kind: "basic",
        desc: "顺手持械一击，倍率 1.0，不耗真气。",
        cd: 0.65, qi: 0, pattern: "strike", mult: 1.0,
        shape: { kind: "sector", range: 3.2, arc: 1.5 },
        knock: 3, poise: 6, color: 0xd8dee0, accent: 0xf2ecde,
        style: "basic", anim: "slash",
      },
      {
        id: "zhongji", name: "沉肩重击", kind: "active",
        desc: "沉肩递出重招，倍率 1.6，击退并削减韧性。",
        cd: 4, qi: 8, pattern: "strike", mult: 1.6,
        shape: { kind: "rect", range: 3.8, width: 0.75 },
        knock: 6, poise: 24, color: 0xd8dee0, accent: 0xffffff,
        style: "basic", anim: "thrust",
      },
      {
        id: "saoye", name: "扫叶式", kind: "active",
        desc: "回身横扫周身，倍率 1.35，击退近身敌人。",
        cd: 5, qi: 10, pattern: "strike", mult: 1.35,
        shape: { kind: "circle", range: 3.0 },
        knock: 8, poise: 10, color: 0xcfd6d8, accent: 0xf2ecde,
        style: "basic", anim: "swipe",
      },
      {
        id: "tubu", name: "突步刺击", kind: "active",
        desc: "垫步前冲突刺，倍率 1.45，附带破甲。",
        cd: 4.5, qi: 10, pattern: "dash", mult: 1.45,
        shape: { kind: "rect", range: 4.2, width: 0.7 },
        dash: 3.2, dashDur: 0.12, dashMode: "forward", hitAt: "path",
        knock: 4, poise: 16, armorBreak: 4, color: 0xd8dee0, accent: 0xffffff,
        style: "basic", anim: "thrust",
      },
      {
        id: "huti", name: "护体架势", kind: "active",
        desc: "收招护身 2.2 秒：减伤 30%，并震开近身敌人。",
        cd: 10, qi: 12, pattern: "buff", mult: 0,
        shape: { kind: "circle", range: 2.8 },
        guard: { dur: 2.2, dr: 0.3 }, shove: 9,
        color: 0xcfd6d8, accent: 0xf2ecde, style: "basic", anim: "cast",
      },
      {
        id: "pinming", name: "拼命一击", kind: "ultimate",
        desc: "倾力一击，倍率 2.4，眩晕 1.0 秒并大幅击退。",
        cd: 12, qi: 24, pattern: "strike", mult: 2.4,
        shape: { kind: "sector", range: 4.2, arc: 2.1 },
        knock: 11, poise: 50, stun: 1.0, shake: 0.5, hitstop: 0.05,
        color: 0xe8e2d2, accent: 0xffffff, style: "basic", anim: "slash",
        banner: "拼 命 一 击",
      },
    ],
  },

  /* =====================================================================
   *  唐门
   * ===================================================================== */
  {
    id: "tangmen_mihunbiao",
    schoolId: "tangmen",
    name: "迷魂镖",
    tier: "advanced",
    requiredWeaponTypes: ["shuriken"],
    motto: "一镖迷魂，见血封喉",
    style: "dart",
    color: 0x9a7ad8,
    hint: "拜入唐门修习",
    skills: [
      {
        id: "liuyun", name: "流云飞星", kind: "basic",
        desc: "连续掷出两枚暗器飞镖，总倍率 1.15，不耗真气。",
        cd: 0.5, qi: 0, pattern: "shoot", mult: 0.575, hits: 2, interval: 0.06,
        spread: 0.02, speed: 38, shape: { kind: "rect", range: 12, width: 0.3 },
        knock: 2, poise: 4, color: 0x9a7ad8, accent: 0xb8ffd0,
        style: "dart", anim: "shoot",
      },
      {
        id: "tougu", name: "暗影透骨", kind: "active",
        desc: "直线高速穿透镖，倍率 1.5，可穿透多名敌人并附加流血。",
        cd: 3.5, qi: 10, pattern: "shoot", mult: 1.5,
        speed: 54, pierce: 4, shape: { kind: "rect", range: 15, width: 0.3 },
        knock: 3, poise: 14, bleed: 2, color: 0x7a5ad0, accent: 0xc8ffb0,
        style: "dart", anim: "shoot",
      },
      {
        id: "sanhua", name: "天女散花", kind: "active",
        desc: "前方扇形同时射出 5 枚飞镖，每枚倍率 0.55，附带 1.8 秒迟缓。",
        cd: 5, qi: 16, pattern: "shoot", mult: 0.55, hits: 5, interval: 0.02,
        spread: 0.17, speed: 36, shape: { kind: "rect", range: 12, width: 0.3 },
        knock: 2, poise: 5, slow: 1.8, color: 0xa88ae8, accent: 0xd0ffe0,
        style: "dart", anim: "shoot",
      },
      {
        id: "huima", name: "回马一镖", kind: "active",
        desc: "向后跃出拉开距离，同时朝原位置掷出一枚爆裂镖，倍率 1.4 并击退。",
        cd: 6, qi: 15, pattern: "shoot", mult: 1.4,
        dash: 4.2, dashDur: 0.18, dashMode: "back", speed: 46, pierce: 1,
        shape: { kind: "rect", range: 13, width: 0.4 },
        knock: 9, poise: 24, color: 0x8f6ad8, accent: 0xffe08a,
        style: "dart", anim: "shoot",
      },
      {
        id: "hansha", name: "含沙射影", kind: "active",
        desc: "在目标区域落下暗器雨持续 2 秒（4 段，每段 0.5），刷新流血与迟缓。",
        cd: 8, qi: 22, pattern: "field", mult: 0.5, hits: 4, interval: 0.5,
        atAim: true, aimRange: 6.0,
        shape: { kind: "circle", range: 3.0 },
        knock: 2, poise: 6, bleed: 1, slow: 1.4,
        color: 0x7a5ad0, accent: 0xc8ffb0, style: "dart", anim: "cast",
      },
      {
        id: "zhuihunbiao", name: "夺命追魂镖", kind: "ultimate",
        desc: "蓄力掷出巨大旋风飞镖，命中目标后短暂滞留并造成多段切割，总倍率 2.7，附带破甲。",
        cd: 13, qi: 32, pattern: "shoot", mult: 0.45, hits: 1, whirl: 5, interval: 0.11,
        speed: 30, shape: { kind: "rect", range: 14, width: 0.45 },
        knock: 4, poise: 12, armorBreak: 8,
        color: 0x6a4ad0, accent: 0xe0ffcc, style: "dart", anim: "shoot",
        shake: 0.5, hitstop: 0.05, banner: "夺 命 追 魂 镖",
      },
    ],
  },
  {
    id: "tangmen_jinsheci",
    schoolId: "tangmen",
    name: "金蛇刺",
    tier: "supreme",
    requiredWeaponTypes: ["dagger"],
    motto: "金蛇吐信，见血无痕",
    style: "dagger",
    color: 0xf2c14e,
    hint: "唐门镇派武学 · 声望 100 解锁",
    skills: [
      {
        id: "shexin", name: "蛇信微吐", kind: "basic",
        desc: "极速双刺连击，倍率 1.1，不耗真气，有概率叠加流血。",
        cd: 0.45, qi: 0, pattern: "strike", mult: 0.55, hits: 2, interval: 0.06,
        shape: { kind: "sector", range: 2.7, arc: 1.15 },
        knock: 1, poise: 5, bleed: 1, bleedChance: 0.45,
        color: 0xf2c14e, accent: 0x8dff9a, style: "dagger", anim: "swipe",
      },
      {
        id: "baiwei", name: "金蛇摆尾", kind: "active",
        desc: "滑步绕至目标侧面横斩，倍率 1.5，附加流血。",
        cd: 3.5, qi: 12, pattern: "blink", mult: 1.5,
        shape: { kind: "sector", range: 3.2, arc: 2.3 },
        dash: 1.5, dashMode: "side",
        knock: 4, poise: 16, bleed: 2, color: 0xf2c14e, accent: 0xc8ffb0,
        style: "dagger", anim: "slash",
      },
      {
        id: "duya", name: "毒牙穿心", kind: "active",
        desc: "短距闪烁突刺，倍率 1.9，对流血目标额外造成 25% 伤害。",
        cd: 5.5, qi: 18, pattern: "blink", mult: 1.9,
        shape: { kind: "rect", range: 4.2, width: 0.8 },
        dash: 2.8, dashMode: "forward",
        knock: 5, poise: 28, bleed: 1, bonusVsBleed: 1.25,
        color: 0xf7d06a, accent: 0xa8ffb8, style: "dagger", anim: "thrust",
        hitstop: 0.04,
      },
      {
        id: "panshe", name: "盘蛇缠绕", kind: "active",
        desc: "原地高速旋身双刃切割 3 次，每次倍率 0.65，附带 1.5 秒迟缓。",
        cd: 6.5, qi: 20, pattern: "strike", mult: 0.65, hits: 3, interval: 0.12,
        shape: { kind: "circle", range: 3.1 },
        knock: 3, poise: 8, slow: 1.5, bleed: 1,
        color: 0xe8b43a, accent: 0xc8ffb0, style: "dagger", anim: "swipe",
      },
      {
        id: "kuangwu", name: "金蛇狂舞", kind: "active",
        desc: "腾空连续刺击前方目标，倍率 2.1，附带 0.9 秒击飞。",
        cd: 8, qi: 24, pattern: "leap", mult: 2.1,
        shape: { kind: "circle", range: 3.2 },
        dash: 4.6, dashDur: 0.4, knock: 3, poise: 34, knockup: 7.5, bleed: 1,
        color: 0xffd166, accent: 0xfff0b0, style: "dagger", anim: "thrust",
      },
      {
        id: "qianzhu", name: "千蛛万毒", kind: "active",
        desc: "自身进入 4 秒淬毒状态：所有攻击附加流血，暴击率提升 20%。",
        cd: 14, qi: 25, pattern: "buff", mult: 0,
        shape: { kind: "circle", range: 2.4 },
        envenom: { dur: 4, crit: 0.2 },
        color: 0x6ad86a, accent: 0xe0ffb0, style: "dagger", anim: "cast",
      },
      {
        id: "jueming", name: "绝命金蛇", kind: "ultimate",
        desc: "引爆周围所有敌人身上的流血并发动终结十字刺，总倍率 3.4，附带 1.2 秒眩晕。",
        cd: 18, qi: 45, pattern: "strike", mult: 1.7, hits: 2, interval: 0.14,
        shape: { kind: "circle", range: 4.2 },
        knock: 6, poise: 45, stun: 1.2, endControl: true, detonateBleed: 1.0,
        color: 0xffd166, accent: 0xfff6d6, style: "dagger", anim: "slash",
        shake: 0.6, hitstop: 0.06, banner: "绝 命 金 蛇",
      },
    ],
  },

  /* =====================================================================
   *  锦衣卫
   * ===================================================================== */
  {
    id: "jinyiwei_yingzhua",
    schoolId: "jinyiwei",
    name: "鹰爪功",
    tier: "advanced",
    requiredWeaponTypes: ["claw"],
    motto: "鹰击长空，爪裂咽喉",
    style: "claw",
    color: 0xffb84a,
    hint: "拜入锦衣卫修习",
    skills: [
      {
        id: "cangying", name: "苍鹰搏兔", kind: "basic",
        desc: "快速挥爪两段，总倍率 1.15，不耗真气。",
        cd: 0.55, qi: 0, pattern: "strike", mult: 0.575, hits: 2, interval: 0.08,
        shape: { kind: "sector", range: 2.9, arc: 1.25 },
        knock: 2, poise: 6, color: 0xffb84a, accent: 0xfff0c0,
        style: "claw", anim: "swipe",
      },
      {
        id: "feizhua", name: "飞爪锁魂", kind: "active",
        desc: "射出铁爪将远处敌人拉扯至身前，倍率 1.3，附带 0.7 秒眩晕。",
        cd: 5, qi: 15, pattern: "pull", mult: 1.3,
        shape: { kind: "rect", range: 9.5, width: 2.3 },
        pull: 18, stun: 0.7, poise: 24, knock: 0,
        color: 0xffc95a, accent: 0xfff1c2, style: "claw", anim: "cast",
      },
      {
        id: "sifeng", name: "撕风裂云", kind: "active",
        desc: "前方宽幅三道暗红爪痕挥击，倍率 1.6，附带流血。",
        cd: 4.5, qi: 14, pattern: "strike", mult: 1.6,
        shape: { kind: "sector", range: 4.2, arc: 2.2 },
        knock: 6, poise: 20, bleed: 2, color: 0xd94a3a, accent: 0xffd0a0,
        style: "claw", anim: "swipe",
      },
      {
        id: "tiexue", name: "铁血擒拿", kind: "active",
        desc: "突进抓击并猛摔地面，倍率 1.9，附带破甲与高破韧。",
        cd: 6.5, qi: 20, pattern: "dash", mult: 1.9,
        shape: { kind: "sector", range: 2.8, arc: 1.4 },
        dash: 3.0, dashDur: 0.12, dashMode: "forward", hitAt: "dest",
        knock: 12, poise: 70, armorBreak: 7,
        color: 0xffa83a, accent: 0xfff0c0, style: "claw", anim: "slam",
        shake: 0.3, hitstop: 0.05,
      },
      {
        id: "xueyu", name: "血雨腥风", kind: "active",
        desc: "原地旋转铁链横扫四周，倍率 1.7，击退近身敌人并撕出伤口。",
        cd: 7, qi: 22, pattern: "strike", mult: 1.7,
        shape: { kind: "circle", range: 3.6 },
        knock: 13, poise: 26, bleed: 1, color: 0xe0613a, accent: 0xffe0b0,
        style: "claw", anim: "swipe",
      },
      {
        id: "yingji", name: "鹰击长空", kind: "active",
        desc: "跃起向目标重爪扑击，倍率 2.2，对眩晕 / 拉扯目标伤害 +30%。",
        cd: 8.5, qi: 25, pattern: "leap", mult: 2.2,
        shape: { kind: "circle", range: 3.2 },
        dash: 5.5, dashDur: 0.38, knock: 7, poise: 40, bonusVsControl: 1.3,
        color: 0xffc04a, accent: 0xfff3cc, style: "claw", anim: "slam",
      },
      {
        id: "tianluo", name: "天罗地网", kind: "ultimate",
        desc: "向四周发射多道锁链，将范围内所有敌人拉至身前，倍率 2.6，眩晕 1.5 秒。",
        cd: 16, qi: 40, pattern: "pull", mult: 2.6,
        shape: { kind: "circle", range: 8.5 },
        pull: 18, stun: 1.5, poise: 60, knock: 0,
        color: 0xffb03a, accent: 0xfff6d6, style: "claw", anim: "cast",
        shake: 0.5, hitstop: 0.05, banner: "天 罗 地 网",
      },
    ],
  },
  {
    id: "jinyiwei_zhuihunzhua",
    schoolId: "jinyiwei",
    name: "追魂爪",
    tier: "supreme",
    requiredWeaponTypes: ["claw"],
    motto: "追魂夺命，爪不留人",
    style: "claw",
    color: 0xff7a4a,
    hint: "锦衣卫镇派武学 · 声望 100 解锁",
    skills: [
      {
        id: "gouhun", name: "勾魂爪", kind: "basic",
        desc: "双爪连环撕抓两段，总倍率 1.16，有概率叠加流血。",
        cd: 0.5, qi: 0, pattern: "strike", mult: 0.58, hits: 2, interval: 0.07,
        shape: { kind: "sector", range: 2.9, arc: 1.2 },
        knock: 2, poise: 5, bleed: 1, bleedChance: 0.4,
        color: 0xff7a4a, accent: 0xffd0a8, style: "claw", anim: "swipe",
      },
      {
        id: "zhuihun", name: "追魂夺魄", kind: "active",
        desc: "疾扑向前连抓三爪，总倍率 1.8，每段叠加流血。",
        cd: 4.5, qi: 15, pattern: "strike", mult: 0.6, hits: 3, interval: 0.09,
        shape: { kind: "sector", range: 3.6, arc: 1.9 },
        knock: 4, poise: 8, bleed: 1, color: 0xff6a3a, accent: 0xffd0a8,
        style: "claw", anim: "swipe",
      },
      {
        id: "suohou", name: "锁喉擒拿", kind: "active",
        desc: "铁爪锁喉将前方敌人拉扯至身前，倍率 1.4，附带 0.8 秒眩晕。",
        cd: 5.5, qi: 16, pattern: "pull", mult: 1.4,
        shape: { kind: "rect", range: 8.5, width: 2.2 },
        pull: 17, stun: 0.8, poise: 24, knock: 0,
        color: 0xff8a5a, accent: 0xffe0b8, style: "claw", anim: "cast",
      },
      {
        id: "yinfeng", name: "阴风透骨", kind: "active",
        desc: "周身卷起阴风爪影 1.6 秒（4 段，每段 0.55），附带流血与迟缓。",
        cd: 8, qi: 22, pattern: "field", mult: 0.55, hits: 4, interval: 0.4,
        shape: { kind: "circle", range: 3.6 },
        knock: 2, poise: 8, bleed: 1, slow: 1.5,
        color: 0xd05a4a, accent: 0xffc0a0, style: "claw", anim: "swipe",
      },
      {
        id: "suoming", name: "追魂索命", kind: "active",
        desc: "闪至目标身后一爪穿心，倍率 2.1，对流血目标 +30%，并叠 2 层流血。",
        cd: 7, qi: 24, pattern: "blink", mult: 2.1,
        shape: { kind: "sector", range: 3.0, arc: 1.4 },
        dash: 1.3, dashMode: "behind",
        knock: 5, poise: 30, bleed: 2, bonusVsBleed: 1.3,
        color: 0xff5a3a, accent: 0xffe0c0, style: "claw", anim: "thrust",
        hitstop: 0.05,
      },
      {
        id: "youming", name: "幽冥鬼爪", kind: "active",
        desc: "腾空下扑，倍率 2.0，击飞 1.0 秒并撕出伤口。",
        cd: 8, qi: 24, pattern: "leap", mult: 2.0,
        shape: { kind: "circle", range: 3.2 },
        dash: 4.8, dashDur: 0.38, knock: 3, poise: 36, knockup: 8.0, bleed: 1,
        color: 0xff7040, accent: 0xffd8b8, style: "claw", anim: "slam",
      },
      {
        id: "lianyu", name: "炼狱追魂", kind: "ultimate",
        desc: "脚下展开血狱爪阵，短暂延迟后万爪齐发：倍率 3.2，引爆流血，眩晕 1.6 秒并破甲。",
        cd: 18, qi: 45, pattern: "delayed", mult: 3.2, delay: 0.5,
        shape: { kind: "circle", range: 5.2 },
        knock: 10, poise: 90, stun: 1.6, armorBreak: 8, detonateBleed: 1.2, forceCrit: true,
        color: 0xff5a3a, accent: 0xffd8b8, style: "claw", anim: "cast",
        shake: 0.8, hitstop: 0.06, banner: "炼 狱 追 魂",
      },
    ],
  },

  /* =====================================================================
   *  君子堂
   * ===================================================================== */
  {
    id: "junzitang_luoyingfeihua",
    schoolId: "junzitang",
    name: "落英飞花剑",
    tier: "advanced",
    requiredWeaponTypes: ["sword"],
    motto: "落英缤纷，剑意飞花",
    style: "petal",
    color: 0xff9ec4,
    hint: "拜入君子堂修习",
    skills: [
      {
        id: "luoying", name: "落英三叠", kind: "basic",
        desc: "轻灵三连剑斩，总倍率 1.2。",
        cd: 0.55, qi: 0, pattern: "strike", mult: 0.4, hits: 3, interval: 0.08,
        shape: { kind: "sector", range: 3.2, arc: 1.5 },
        knock: 2, poise: 5, color: 0xff9ec4, accent: 0xd8ffc8,
        style: "petal", anim: "slash",
      },
      {
        id: "feihua", name: "飞花逐月", kind: "active",
        desc: "踏花前冲一刺，倍率 1.5，迟缓 1.5 秒。",
        cd: 4, qi: 12, pattern: "dash", mult: 1.5,
        shape: { kind: "rect", range: 4.6, width: 0.75 },
        dash: 3.6, dashDur: 0.12, dashMode: "forward", hitAt: "path",
        knock: 4, poise: 16, slow: 1.5, color: 0xff8fb8, accent: 0xffe4ee,
        style: "petal", anim: "thrust",
      },
      {
        id: "huajian", name: "花间独舞", kind: "active",
        desc: "旋身一剑扫开周身，倍率 1.6，迟缓 1.2 秒。",
        cd: 5, qi: 15, pattern: "strike", mult: 1.6,
        shape: { kind: "circle", range: 3.3 },
        knock: 7, poise: 16, slow: 1.2, color: 0xff9ec4, accent: 0xffe4ee,
        style: "petal", anim: "swipe",
      },
      {
        id: "luohong", name: "落红护体", kind: "active",
        desc: "飞花绕身 2.5 秒：减伤 35%，回复 8% 气血，震开近身敌人。",
        cd: 12, qi: 22, pattern: "buff", mult: 0,
        shape: { kind: "circle", range: 3.0 },
        guard: { dur: 2.5, dr: 0.35 }, healPct: 0.08, shove: 10,
        color: 0xffb0d0, accent: 0xe8ffd8, style: "petal", anim: "cast",
      },
      {
        id: "mantianhuayu", name: "漫天飞花", kind: "active",
        desc: "剑风卷起花雨 1.9 秒，五段伤害（每段 0.52），附迟缓 1 秒。",
        cd: 8, qi: 24, pattern: "field", mult: 0.52, hits: 5, interval: 0.36,
        shape: { kind: "circle", range: 4.0 },
        knock: 2, poise: 6, slow: 1.0, color: 0xff9ec4, accent: 0xd8ffc8,
        style: "petal", anim: "cast",
      },
      {
        id: "luohua", name: "落花有意", kind: "active",
        desc: "踏花瞬至目标身后轻斩，倍率 1.9，迟缓 1.5 秒。",
        cd: 6.5, qi: 20, pattern: "blink", mult: 1.9,
        shape: { kind: "sector", range: 3.0, arc: 1.5 },
        dash: 1.3, dashMode: "behind",
        knock: 4, poise: 28, slow: 1.5, color: 0xff7aa8, accent: 0xfff0f4,
        style: "petal", anim: "slash", hitstop: 0.04,
      },
      {
        id: "yijianfeixian", name: "一剑飞仙", kind: "ultimate",
        desc: "飞花凝成一道月牙剑气，倍率 2.7，迟缓 2 秒并破甲。",
        cd: 15, qi: 36, pattern: "wave", mult: 2.7, travel: 15,
        shape: { kind: "circle", range: 2.3 },
        knock: 9, poise: 50, slow: 2.0, armorBreak: 6, forceCrit: true,
        shake: 0.5, hitstop: 0.05, color: 0xff8fb8, accent: 0xf0ffd8,
        style: "petal", anim: "swipe", banner: "一 剑 飞 仙",
      },
    ],
  },
  {
    id: "junzitang_xiaoyaotui",
    schoolId: "junzitang",
    name: "逍遥腿法",
    tier: "supreme",
    requiredWeaponTypes: ["knuckles"],
    motto: "御风逍遥，腿扫落叶",
    style: "wind",
    color: 0x8fe0a8,
    hint: "君子堂镇派武学 · 声望 100 解锁",
    skills: [
      {
        id: "qingfeng", name: "清风拂柳", kind: "basic",
        desc: "连环三腿快踢，总倍率 1.14，不耗真气。",
        cd: 0.48, qi: 0, pattern: "strike", mult: 0.38, hits: 3, interval: 0.07,
        shape: { kind: "sector", range: 2.9, arc: 1.6 },
        knock: 1, poise: 4, color: 0x8fe0a8, accent: 0xf2ffe0,
        style: "wind", anim: "swipe",
      },
      {
        id: "liuyun", name: "流云踢", kind: "active",
        desc: "滑步前冲一记挑踢，倍率 1.6，将敌人踢飞 0.9 秒。",
        cd: 3.8, qi: 12, pattern: "dash", mult: 1.6,
        shape: { kind: "sector", range: 2.9, arc: 1.5 },
        dash: 3.0, dashDur: 0.16, dashMode: "forward", hitAt: "dest",
        knock: 2, poise: 24, knockup: 7.6, color: 0x8fe0a8, accent: 0xffffff,
        style: "wind", anim: "thrust",
      },
      {
        id: "huifeng", name: "回风扫叶", kind: "active",
        desc: "旋身横扫一圈，倍率 1.6，击退并迟缓 1.2 秒。",
        cd: 5, qi: 15, pattern: "strike", mult: 1.6,
        shape: { kind: "circle", range: 3.4 },
        knock: 8, poise: 18, slow: 1.2, color: 0x7ed899, accent: 0xf2ffe0,
        style: "wind", anim: "swipe",
      },
      {
        id: "lingbo", name: "凌波微步", kind: "active",
        desc: "踏波绕至目标身后一记回旋踢，倍率 1.75。",
        cd: 5.5, qi: 16, pattern: "blink", mult: 1.75,
        shape: { kind: "sector", range: 3.0, arc: 1.6 },
        dash: 1.4, dashMode: "behind",
        knock: 4, poise: 22, color: 0x9fe8b8, accent: 0xffffff,
        style: "wind", anim: "swipe",
      },
      {
        id: "tashan", name: "踏山裂石", kind: "active",
        desc: "腾空重踏落地，倍率 2.15，破甲并高削韧。",
        cd: 8, qi: 24, pattern: "leap", mult: 2.15,
        shape: { kind: "circle", range: 3.0 },
        dash: 5.0, dashDur: 0.4, knock: 10, poise: 60, armorBreak: 6,
        color: 0x6ed08a, accent: 0xf2ffe0, style: "wind", anim: "slam",
        shake: 0.4, hitstop: 0.05,
      },
      {
        id: "fengjuan", name: "风卷残云", kind: "active",
        desc: "旋身连环扫腿 1.6 秒（5 段，每段 0.55），将周围敌人卷入腿风。",
        cd: 8.5, qi: 25, pattern: "field", mult: 0.55, hits: 5, interval: 0.32,
        shape: { kind: "circle", range: 3.6 },
        knock: 2, poise: 8, pull: 5, color: 0x7ed899, accent: 0xffffff,
        style: "wind", anim: "swipe",
      },
      {
        id: "xiaoyao", name: "逍遥游", kind: "ultimate",
        desc: "御风腾空连环四腿（总倍率 3.4），末段将敌人击飞 1.2 秒。",
        cd: 18, qi: 45, pattern: "strike", mult: 0.85, hits: 4, interval: 0.11,
        shape: { kind: "sector", range: 4.6, arc: 2.6 },
        knock: 6, poise: 30, knockup: 10, endControl: true,
        color: 0x7fd8a0, accent: 0xffffff, style: "wind", anim: "swipe",
        shake: 0.55, hitstop: 0.05, banner: "逍 遥 游",
      },
    ],
  },

  /* =====================================================================
   *  极乐谷
   * ===================================================================== */
  {
    id: "jilegu_zhuifengdao",
    schoolId: "jilegu",
    name: "追风刀",
    tier: "advanced",
    requiredWeaponTypes: ["katana"],
    motto: "刀快如风，血不归鞘",
    style: "blade",
    color: 0xff6a4a,
    hint: "拜入极乐谷修习",
    skills: [
      {
        id: "zhuifeng", name: "追风三刀", kind: "basic",
        desc: "疾风三连斩，总倍率 1.14，不耗真气。",
        cd: 0.48, qi: 0, pattern: "strike", mult: 0.38, hits: 3, interval: 0.06,
        shape: { kind: "sector", range: 3.0, arc: 1.3 },
        knock: 1, poise: 4, color: 0xff6a4a, accent: 0xffd6a0,
        style: "blade", anim: "slash",
      },
      {
        id: "jifeng", name: "疾风斩", kind: "active",
        desc: "疾掠而过，倍率 1.5，附加流血。",
        cd: 3.8, qi: 10, pattern: "dash", mult: 1.5,
        shape: { kind: "rect", range: 4.8, width: 0.8 },
        dash: 4.2, dashDur: 0.11, dashMode: "forward", hitAt: "path",
        knock: 3, poise: 14, bleed: 1, color: 0xff5a3a, accent: 0xffd0a0,
        style: "blade", anim: "thrust",
      },
      {
        id: "xuanfeng", name: "旋风刀", kind: "active",
        desc: "旋身横扫，倍率 1.6，击退周围敌人。",
        cd: 5, qi: 14, pattern: "strike", mult: 1.6,
        shape: { kind: "circle", range: 3.2 },
        knock: 7, poise: 16, color: 0xff6a4a, accent: 0xffd6a0,
        style: "blade", anim: "swipe",
      },
      {
        id: "pofeng", name: "破风式", kind: "active",
        desc: "蓄势重劈，倍率 1.9，附带破甲并高削韧。",
        cd: 6.5, qi: 20, pattern: "strike", mult: 1.9,
        shape: { kind: "sector", range: 3.8, arc: 1.8 },
        knock: 8, poise: 36, armorBreak: 7, color: 0xff7a4a, accent: 0xffe0b0,
        style: "blade", anim: "slash",
      },
      {
        id: "xuefeng", name: "血风刀", kind: "active",
        desc: "刀风绕身 1.44 秒，四段伤害（每段 0.6），每段叠流血。",
        cd: 8, qi: 22, pattern: "field", mult: 0.6, hits: 4, interval: 0.36,
        shape: { kind: "circle", range: 3.3 },
        knock: 3, poise: 8, bleed: 1, color: 0xff5a4a, accent: 0xffc8a0,
        style: "blade", anim: "swipe",
      },
      {
        id: "kuangxue", name: "狂血刀意", kind: "active",
        desc: "刀意狂涌 5 秒：攻击提升 25%，并回复 8% 气血。",
        cd: 15, qi: 20, pattern: "buff", mult: 0,
        shape: { kind: "circle", range: 2.4 },
        atkBuff: { dur: 5, mul: 0.25 }, healPct: 0.08,
        color: 0xff5a3a, accent: 0xffc8a0, style: "blade", anim: "cast",
      },
      {
        id: "zhuifengzhuyue", name: "追风逐月", kind: "ultimate",
        desc: "连环四刀追魂，每段倍率 0.85（总 3.4），叠加流血并眩晕 1.2 秒。",
        cd: 17, qi: 42, pattern: "strike", mult: 0.85, hits: 4, interval: 0.1,
        shape: { kind: "sector", range: 4.6, arc: 2.2 },
        knock: 8, poise: 30, bleed: 2, stun: 1.2, endControl: true,
        shake: 0.55, hitstop: 0.05, color: 0xff4a3a, accent: 0xffe0c0,
        style: "blade", anim: "slash", banner: "追 风 逐 月",
      },
    ],
  },
  {
    id: "jilegu_duoming13",
    schoolId: "jilegu",
    name: "夺命十三剑",
    tier: "supreme",
    requiredWeaponTypes: ["sword"],
    motto: "十三剑出，夺命无悔",
    style: "blade",
    color: 0xff3a2a,
    hint: "极乐谷镇派武学 · 声望 100 解锁",
    skills: [
      {
        id: "duoming", name: "夺命连环", kind: "basic",
        desc: "夺命三剑连环递出，总倍率 1.2，有概率叠加流血。",
        cd: 0.46, qi: 0, pattern: "strike", mult: 0.4, hits: 3, interval: 0.06,
        shape: { kind: "sector", range: 3.2, arc: 1.4 },
        knock: 1, poise: 5, bleed: 1, bleedChance: 0.35,
        color: 0xff3a2a, accent: 0xffe0c0, style: "blade", anim: "slash",
      },
      {
        id: "zhuihun", name: "追魂一剑", kind: "active",
        desc: "疾步前刺，倍率 1.55，附加流血。",
        cd: 3.6, qi: 10, pattern: "dash", mult: 1.55,
        shape: { kind: "rect", range: 4.8, width: 0.8 },
        dash: 4.0, dashDur: 0.11, dashMode: "forward", hitAt: "path",
        knock: 3, poise: 14, bleed: 1, color: 0xff4a30, accent: 0xffd8b0,
        style: "blade", anim: "thrust",
      },
      {
        id: "suoming", name: "索命三连", kind: "active",
        desc: "回身三剑连斩，总倍率 1.86，每段叠加流血。",
        cd: 5, qi: 16, pattern: "strike", mult: 0.62, hits: 3, interval: 0.08,
        shape: { kind: "sector", range: 3.4, arc: 1.6 },
        knock: 4, poise: 10, bleed: 1, color: 0xff4630, accent: 0xffd8b0,
        style: "blade", anim: "slash",
      },
      {
        id: "xuejian", name: "血剑回环", kind: "active",
        desc: "旋身回环一剑，倍率 1.75，击退并叠 2 层流血。",
        cd: 6, qi: 18, pattern: "strike", mult: 1.75,
        shape: { kind: "circle", range: 3.5 },
        knock: 8, poise: 20, bleed: 2, color: 0xe83a2a, accent: 0xffc8a8,
        style: "blade", anim: "swipe",
      },
      {
        id: "renjian", name: "人剑合一", kind: "active",
        desc: "剑意护体 2.5 秒（减伤 30%），5 秒内攻击提升 20%，并震开近身敌人。",
        cd: 14, qi: 24, pattern: "buff", mult: 0,
        shape: { kind: "circle", range: 2.6 },
        guard: { dur: 2.5, dr: 0.3 }, atkBuff: { dur: 5, mul: 0.2 }, shove: 10,
        color: 0xff5a4a, accent: 0xffd0a8, style: "blade", anim: "cast",
      },
      {
        id: "juesha", name: "十三绝杀", kind: "active",
        desc: "纵身跃斩，倍率 2.2，附带破甲与流血。",
        cd: 8.5, qi: 26, pattern: "leap", mult: 2.2,
        shape: { kind: "circle", range: 3.2 },
        dash: 5.2, dashDur: 0.38, knock: 8, poise: 50, bleed: 2, armorBreak: 6,
        color: 0xff4a3a, accent: 0xffe0c0, style: "blade", anim: "slam",
        shake: 0.4, hitstop: 0.05,
      },
      {
        id: "shisanjian", name: "夺命十三剑", kind: "ultimate",
        desc: "十三道夺命剑影连环斩落（4 段，总倍率 3.2），必定暴击，末段眩晕 1.2 秒并破甲。",
        cd: 18, qi: 45, pattern: "strike", mult: 0.8, hits: 4, interval: 0.08,
        shape: { kind: "sector", range: 4.8, arc: 2.4 },
        knock: 8, poise: 35, bleed: 2, armorBreak: 8, stun: 1.2, endControl: true,
        forceCrit: true, color: 0xff2a1a, accent: 0xffe8d0, style: "blade", anim: "slash",
        shake: 0.6, hitstop: 0.05, banner: "夺 命 十 三 剑",
      },
    ],
  },

  /* =====================================================================
   *  古谱武学（奇遇 / 首领残卷合成）
   * ===================================================================== */
  {
    id: "ancient_xuezhai",
    schoolId: "none",
    name: "雪斋剑法",
    tier: "ancient",
    requiredWeaponTypes: ["sword"],
    motto: "雪落寒斋，一剑清绝",
    style: "ice",
    color: 0xbfefff,
    scrollNeed: 3,
    hint: "集齐 3 张《雪斋剑法》残卷（野外奇遇 / 黑风寨主 / 枯荣禅师）",
    skills: [
      {
        id: "xuezhao", name: "雪照寒梅", kind: "basic",
        desc: "寒光双剑，总倍率 1.16。",
        cd: 0.5, qi: 0, pattern: "strike", mult: 0.58, hits: 2, interval: 0.07,
        shape: { kind: "sector", range: 3.2, arc: 1.4 },
        knock: 2, poise: 6, color: 0xbfefff, accent: 0xffffff,
        style: "ice", anim: "slash",
      },
      {
        id: "taxue", name: "踏雪寻梅", kind: "active",
        desc: "踏雪前刺，倍率 1.55，迟缓 2 秒。",
        cd: 4, qi: 12, pattern: "dash", mult: 1.55,
        shape: { kind: "rect", range: 4.4, width: 0.75 },
        dash: 3.8, dashDur: 0.12, dashMode: "forward", hitAt: "path",
        knock: 4, poise: 18, slow: 2.0, color: 0xb6ecff, accent: 0xffffff,
        style: "ice", anim: "thrust",
      },
      {
        id: "hanmei", name: "寒梅吐蕊", kind: "active",
        desc: "剑气绽开，倍率 1.65，击飞 1.0 秒并迟缓 1.5 秒。",
        cd: 5.5, qi: 16, pattern: "strike", mult: 1.65,
        shape: { kind: "circle", range: 3.4 },
        knock: 3, poise: 22, knockup: 8.4, slow: 1.5, color: 0xcdefff, accent: 0xffffff,
        style: "ice", anim: "slash",
      },
      {
        id: "hanfeng", name: "寒锋掠影", kind: "active",
        desc: "瞬至目标身后一剑封脉，倍率 1.9，破甲并迟缓 1.5 秒。",
        cd: 6.5, qi: 20, pattern: "blink", mult: 1.9,
        shape: { kind: "sector", range: 3.0, arc: 1.5 },
        dash: 1.3, dashMode: "behind",
        knock: 5, poise: 30, armorBreak: 6, slow: 1.5,
        color: 0xaee8ff, accent: 0xffffff, style: "ice", anim: "slash", hitstop: 0.04,
      },
      {
        id: "bingfeng", name: "冰封三尺", kind: "active",
        desc: "周身凝出冰霜剑域 1.8 秒，五段伤害（每段 0.5），迟缓 2.5 秒。",
        cd: 8, qi: 24, pattern: "field", mult: 0.5, hits: 5, interval: 0.36,
        shape: { kind: "circle", range: 3.9 },
        knock: 2, poise: 6, slow: 2.5, color: 0x9fe6ff, accent: 0xffffff,
        style: "ice", anim: "cast",
      },
      {
        id: "guxue", name: "孤雪护心", kind: "active",
        desc: "雪气护体 3 秒：减伤 35%，回复 10% 气血并净化异常。",
        cd: 14, qi: 26, pattern: "buff", mult: 0,
        shape: { kind: "circle", range: 2.6 },
        guard: { dur: 3, dr: 0.35 }, healPct: 0.1, cleanse: true,
        color: 0xcdf4ff, accent: 0xffffff, style: "ice", anim: "cast",
      },
      {
        id: "xuehai", name: "雪海无涯", kind: "ultimate",
        desc: "雪浪剑气横扫前方，倍率 2.8，眩晕 1.2 秒、迟缓 2.5 秒并破甲。",
        cd: 16, qi: 40, pattern: "wave", mult: 2.8, travel: 16,
        shape: { kind: "circle", range: 2.6 },
        knock: 9, poise: 60, stun: 1.2, slow: 2.5, armorBreak: 7, forceCrit: true,
        shake: 0.55, hitstop: 0.05, color: 0x9fe6ff, accent: 0xffffff,
        style: "ice", anim: "swipe", banner: "雪 海 无 涯",
      },
    ],
  },
  {
    id: "ancient_canhe",
    schoolId: "none",
    name: "参合指",
    tier: "ancient",
    requiredWeaponTypes: ["knuckles"],
    motto: "一指点出，参合万象",
    style: "claw",
    color: 0xffd166,
    scrollNeed: 3,
    hint: "集齐 3 张《参合指》残卷（野外奇遇 / 黑风寨主 / 枯荣禅师）",
    skills: [
      {
        id: "yizhi", name: "一指禅", kind: "basic",
        desc: "双指连点，总倍率 1.16。",
        cd: 0.55, qi: 0, pattern: "strike", mult: 0.58, hits: 2, interval: 0.08,
        shape: { kind: "sector", range: 3.0, arc: 1.15 },
        knock: 2, poise: 8, color: 0xffd166, accent: 0xfff6d6,
        style: "claw", anim: "thrust",
      },
      {
        id: "dianmai", name: "点脉截气", kind: "active",
        desc: "一指点出，倍率 1.6，眩晕 0.8 秒并高削韧。",
        cd: 4, qi: 12, pattern: "strike", mult: 1.6,
        shape: { kind: "rect", range: 4.0, width: 0.55 },
        knock: 3, poise: 34, stun: 0.8, color: 0xffd166, accent: 0xfff6d6,
        style: "claw", anim: "thrust",
      },
      {
        id: "canhezhi", name: "参合指劲", kind: "active",
        desc: "隔空一指凝成气劲，倍率 1.8，破甲击退。",
        cd: 5.5, qi: 16, pattern: "wave", mult: 1.8, travel: 14,
        shape: { kind: "circle", range: 1.8 },
        knock: 7, poise: 30, armorBreak: 6, color: 0xffcf5a, accent: 0xfff3cc,
        style: "claw", anim: "swipe",
      },
      {
        id: "qiguan", name: "气贯长虹", kind: "active",
        desc: "气劲贯体震荡周身，倍率 1.8，击退敌人。",
        cd: 6, qi: 18, pattern: "strike", mult: 1.8,
        shape: { kind: "circle", range: 3.4 },
        knock: 8, poise: 20, color: 0xffd166, accent: 0xfff6d6,
        style: "claw", anim: "swipe",
      },
      {
        id: "guixi", name: "龟息养气", kind: "active",
        desc: "伏气养元 2.5 秒：回复 16% 气血，减伤 30%。",
        cd: 14, qi: 24, pattern: "buff", mult: 0,
        shape: { kind: "circle", range: 2.4 },
        guard: { dur: 2.5, dr: 0.3 }, healPct: 0.16,
        color: 0xffe08a, accent: 0xfff6d6, style: "claw", anim: "cast",
      },
      {
        id: "qianjun", name: "千钧指", kind: "active",
        desc: "凌空下压一指点落，倍率 2.1，破甲并高削韧。",
        cd: 8, qi: 24, pattern: "leap", mult: 2.1,
        shape: { kind: "circle", range: 3.0 },
        dash: 4.8, dashDur: 0.38, knock: 9, poise: 55, armorBreak: 6,
        color: 0xffc94a, accent: 0xfff3cc, style: "claw", anim: "slam",
        shake: 0.4, hitstop: 0.05,
      },
      {
        id: "wanzhi", name: "万指朝宗", kind: "ultimate",
        desc: "五道指劲齐发，每段倍率 0.68（总 3.4），末段眩晕 1.6 秒并破甲。",
        cd: 18, qi: 44, pattern: "strike", mult: 0.68, hits: 5, interval: 0.08,
        shape: { kind: "sector", range: 4.8, arc: 2.4 },
        knock: 8, poise: 26, stun: 1.6, armorBreak: 8, endControl: true,
        shake: 0.6, hitstop: 0.05, color: 0xffd166, accent: 0xfff6d6,
        style: "claw", anim: "thrust", banner: "万 指 朝 宗",
      },
    ],
  },
];

/* =====================================================================
 *  预留套路：结构已录入、招式待后续批次实装
 * ===================================================================== */
const RESERVED_ARTS: ArtDef[] = [
  {
    id: "shaolin_taizuchangquan", schoolId: "shaolin", name: "太祖长拳", tier: "advanced",
    requiredWeaponTypes: ["knuckles"], motto: "百拳之祖，堂皇正大", style: "claw", color: 0xffd166,
    playable: false, hint: "少林代表拳法 · 招式将在后续批次开放（可先修《韦陀棍法》）", skills: [],
  },
  {
    id: "emei_jindingmianzhang", schoolId: "emei", name: "金顶绵掌", tier: "advanced",
    requiredWeaponTypes: ["knuckles"], motto: "绵绵不绝，暗劲透骨", style: "lotus", color: 0xffb347,
    playable: false, hint: "峨眉代表掌法 · 招式将在后续批次开放（可先修《离别刺》）", skills: [],
  },
  {
    id: "gaibang_kusangbang", schoolId: "gaibang", name: "哭丧棒", tier: "advanced",
    requiredWeaponTypes: ["spear"], motto: "棒起哭丧，招式诡奇", style: "bamboo", color: 0x6ee08a,
    playable: false, hint: "丐帮代表棒法 · 招式将在后续批次开放（可先修《莲花掌》）", skills: [],
  },
];

export const ARTS: ArtDef[] = [...LEGACY_ARTS, ...NEW_ARTS, ...RESERVED_ARTS];

export const ART_BY_ID: Record<string, MartialArtSet> = Object.fromEntries(ARTS.map((a) => [a.id, a]));

/** 旧版套路 id → 现行 id（读档迁移用：鹰爪功在第二批实装时规范为 jinyiwei_yingzhua） */
export const LEGACY_ART_ALIASES: Record<string, ArtId> = {
  jinyiwei_yingzhuagong: "jinyiwei_yingzhua",
};

export const ALL_ART_IDS: ArtId[] = ARTS.map((a) => a.id);

/** 已实装可战斗招式的套路 */
export const PLAYABLE_ART_IDS: ArtId[] = ARTS.filter((a) => a.playable !== false && a.skills.length > 0).map((a) => a.id);

/** 散人入门套路（适配所有兵器，旧档兜底） */
export const ENTRY_ART_ID: ArtId = "jianghu_cuqian";

/** 武学套路重数上限（1~9 重） */
export const ART_LEVEL_MAX = 9;

/** 八大门派（散人 none 不在其列） */
export const SCHOOL_IDS: SchoolId[] = ["wudang", "shaolin", "emei", "gaibang", "tangmen", "jinyiwei", "junzitang", "jilegu"];

export const SCHOOLS: SchoolDef[] = [
  {
    id: "wudang", name: "武当", motto: "以柔克刚，后发先至", color: 0x7fe3ff,
    starterArtIds: ["wudang_taijijian"], supremeArtId: "wudang_taijiquan", repThreshold: 100,
  },
  {
    id: "shaolin", name: "少林", motto: "刚猛沉雄，一力降十会", color: 0xffd166,
    starterArtIds: ["shaolin_weituogun"], supremeArtId: "shaolin_longzhua", repThreshold: 100,
    reservedArtIds: ["shaolin_taizuchangquan"],
  },
  {
    id: "emei", name: "峨眉", motto: "轻灵迅捷，剑出如鸿", color: 0x9fe6ff,
    starterArtIds: ["emei_libieci"], supremeArtId: "emei_yunvjian", repThreshold: 100,
    reservedArtIds: ["emei_jindingmianzhang"],
  },
  {
    id: "gaibang", name: "丐帮", motto: "刚柔并济，棒扫群雄", color: 0x6ee08a,
    starterArtIds: ["gaibang_lianhuazhang"], supremeArtId: "gaibang_dagoubang", repThreshold: 100,
    reservedArtIds: ["gaibang_kusangbang"],
  },
  {
    id: "tangmen", name: "唐门", motto: "暗器无形，见血封喉", color: 0x9a7ad8,
    starterArtIds: ["tangmen_mihunbiao"], supremeArtId: "tangmen_jinsheci", repThreshold: 100,
  },
  {
    id: "jinyiwei", name: "锦衣卫", motto: "鹰犬天下，诏狱森然", color: 0xffb84a,
    starterArtIds: ["jinyiwei_yingzhua"], supremeArtId: "jinyiwei_zhuihunzhua", repThreshold: 100,
  },
  {
    id: "junzitang", name: "君子堂", motto: "落英飞花，剑胆琴心", color: 0xff9ec4,
    starterArtIds: ["junzitang_luoyingfeihua"], supremeArtId: "junzitang_xiaoyaotui", repThreshold: 100,
  },
  {
    id: "jilegu", name: "极乐谷", motto: "刀出无回，极乐往生", color: 0xff6a4a,
    starterArtIds: ["jilegu_zhuifengdao"], supremeArtId: "jilegu_duoming13", repThreshold: 100,
  },
];

export const SCHOOL_BY_ID: Record<string, SchoolDef> = Object.fromEntries(SCHOOLS.map((x) => [x.id, x]));

export const SCHOOL_NAME: Record<string, string> = {
  none: "无门派",
  wudang: "武当派",
  shaolin: "少林派",
  emei: "峨眉派",
  gaibang: "丐帮",
  tangmen: "唐门",
  jinyiwei: "锦衣卫",
  junzitang: "君子堂",
  jilegu: "极乐谷",
};

export const TIER_NAME: Record<ArtTier, string> = {
  basic: "基础",
  advanced: "进阶",
  supreme: "镇派",
  ancient: "古谱",
};

/** 古谱残卷：集齐后可习得的套路 */
export interface ScrollArtDef {
  artId: ArtId;
  name: string;
  need: number;
  source: string;
}

export const SCROLL_ARTS: ScrollArtDef[] = [
  { artId: "ancient_xuezhai", name: "雪斋剑法残卷", need: 3, source: "野外奇遇 / 黑风寨主 / 枯荣禅师" },
  { artId: "ancient_canhe", name: "参合指残卷", need: 3, source: "野外奇遇 / 黑风寨主 / 枯荣禅师" },
];

export const SCROLL_BY_ART: Record<string, ScrollArtDef> = Object.fromEntries(SCROLL_ARTS.map((x) => [x.artId, x]));

/** 某门派的套路 */
export const artsOfSchool = (school: SchoolId): MartialArtSet[] => ARTS.filter((a) => a.schoolId === school);

/** 某套路的全部技能（未实装返回空数组） */
export const skillsOf = (art: MartialArtSet): MartialArtSkill[] => art.skills ?? [];

export const basicMove = (art: MartialArtSet): MartialArtSkill =>
  art.skills.find((m) => m.kind === "basic") ?? art.skills[0];
export const ultimateMove = (art: MartialArtSet): MartialArtSkill =>
  art.skills.find((m) => m.kind === "ultimate") ?? art.skills[art.skills.length - 1];
export const activeMoves = (art: MartialArtSet): MartialArtSkill[] => art.skills.filter((m) => m.kind === "active");

/** 招式唯一键（冷却表用） */
export const moveKey = (art: MartialArtSet, move: MartialArtSkill) => `${art.id}:${move.id}`;

/**
 * 招式在武学栏里的按键：
 * basic → LMB，ultimate → RMB，中间招式按顺序 Q / E / G / X / Z / V
 */
export function moveHotkey(art: MartialArtSet, move: MartialArtSkill): string {
  if (move.kind === "basic") return "LMB";
  if (move.kind === "ultimate") return "RMB";
  const idx = activeMoves(art).findIndex((m) => m.id === move.id);
  return ART_ACTIVE_KEYS[idx] ?? "?";
}

/** 适用兵器名（界面展示用） */
export const WEAPON_LABEL_TEXT: Record<WeaponId, string> = {
  greatsword: "双手剑",
  sword: "单手剑",
  odachi: "双手刀",
  katana: "单手刀",
  spear: "长枪",
  bow: "长弓",
  claw: "飞爪",
  shuriken: "飞镖",
  knuckles: "指虎",
  dagger: "匕首",
};

export const weaponNames = (art: MartialArtSet): string =>
  art.requiredWeaponTypes.map((w) => WEAPON_LABEL_TEXT[w] ?? w).join(" / ");
