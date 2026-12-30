/**
 * 门派与武学套路配置（第一批：武当 / 少林 / 峨眉 / 丐帮，共 8 套武学 54 招）
 *
 * 纯数据模块，不依赖 store / THREE / DOM，供存档清洗、技能执行器与界面共用。
 * 战斗为纯 ARPG 判定：冷却 + 真气 + 倍率 + 攻击形状/位移 + 状态（STUN / KNOCKUP /
 * BLEED / ARMOR_BREAK / PULL / SLOW）+ 削韧，没有虚招/架招克制。
 */
import type { WeaponId } from "./palette";

export type SchoolId = "wudang" | "shaolin" | "emei" | "gaibang";

export type ArtId =
  | "wudang_taijijian"
  | "wudang_taijiquan"
  | "shaolin_weituogun"
  | "shaolin_longzhua"
  | "emei_libieci"
  | "emei_yunvjian"
  | "gaibang_lianhuazhang"
  | "gaibang_dagoubang";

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
  | "wave" | "buff" | "delayed" | "feint" | "swords";

export type FxStyle =
  | "taiji-sword" | "taiji" | "staff" | "claw" | "dagger" | "petal" | "ice" | "lotus" | "bamboo";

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

export interface ArtMove {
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
}

export interface ArtDef {
  id: ArtId;
  school: SchoolId;
  name: string;
  /** advanced = 进阶；ultimate = 镇派 */
  tier: "advanced" | "ultimate";
  /** 适用兵器 */
  weapons: WeaponId[];
  motto: string;
  style: FxStyle;
  color: number;
  moves: ArtMove[];
}

/** 套路招式的按键：普攻 LMB / 收尾 RMB / 中间招式依次 Q E G X Z V */
export const ART_ACTIVE_KEYS = ["Q", "E", "G", "X", "Z", "V"] as const;

export const SCHOOLS: SchoolDef[] = [
  { id: "wudang", name: "武当", motto: "以柔克刚，后发先至", color: 0x7fe3ff },
  { id: "shaolin", name: "少林", motto: "刚猛沉雄，一力降十会", color: 0xffd166 },
  { id: "emei", name: "峨眉", motto: "轻灵迅捷，剑出如鸿", color: 0x9fe6ff },
  { id: "gaibang", name: "丐帮", motto: "刚柔并济，棒扫群雄", color: 0x6ee08a },
];

export const ARTS: ArtDef[] = [
  /* =====================================================================
   *  武当派
   * ===================================================================== */
  {
    id: "wudang_taijijian",
    school: "wudang",
    name: "太极剑法",
    tier: "advanced",
    weapons: ["sword"],
    motto: "剑走轻灵，圆转如意",
    style: "taiji-sword",
    color: 0x7fe3ff,
    moves: [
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
    school: "wudang",
    name: "太极拳",
    tier: "ultimate",
    weapons: ["knuckles"],
    motto: "一羽不能加，蝇虫不能落",
    style: "taiji",
    color: 0x9fe8ff,
    moves: [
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
    school: "shaolin",
    name: "韦陀棍法",
    tier: "advanced",
    weapons: ["spear"],
    motto: "棍如韦陀，镇守山门",
    style: "staff",
    color: 0xffd166,
    moves: [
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
    school: "shaolin",
    name: "龙爪手",
    tier: "ultimate",
    weapons: ["knuckles", "claw"],
    motto: "擒龙控鹤，爪裂金石",
    style: "claw",
    color: 0xffc04a,
    moves: [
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
    school: "emei",
    name: "离别刺",
    tier: "advanced",
    weapons: ["dagger"],
    motto: "一寸相思一寸灰",
    style: "dagger",
    color: 0xff7aa8,
    moves: [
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
    school: "emei",
    name: "玉女剑法",
    tier: "ultimate",
    weapons: ["sword"],
    motto: "冰心素影，剑雨无声",
    style: "ice",
    color: 0x9fe6ff,
    moves: [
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
    school: "gaibang",
    name: "莲花掌",
    tier: "advanced",
    weapons: ["knuckles"],
    motto: "掌出如莲，刚猛无俦",
    style: "lotus",
    color: 0xffb347,
    moves: [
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
    school: "gaibang",
    name: "打狗棒法",
    tier: "ultimate",
    weapons: ["spear"],
    motto: "棒影天下无狗",
    style: "bamboo",
    color: 0x6ee08a,
    moves: [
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

export const ART_BY_ID: Record<string, ArtDef> = Object.fromEntries(ARTS.map((a) => [a.id, a]));

export const ALL_ART_IDS: ArtId[] = ARTS.map((a) => a.id);

export const SCHOOL_NAME: Record<SchoolId, string> = {
  wudang: "武当派",
  shaolin: "少林派",
  emei: "峨眉派",
  gaibang: "丐帮",
};

export const TIER_NAME: Record<ArtDef["tier"], string> = {
  advanced: "进阶",
  ultimate: "镇派",
};

/** 某门派的套路 */
export const artsOfSchool = (school: SchoolId): ArtDef[] => ARTS.filter((a) => a.school === school);

export const basicMove = (art: ArtDef): ArtMove => art.moves.find((m) => m.kind === "basic")!;
export const ultimateMove = (art: ArtDef): ArtMove => art.moves.find((m) => m.kind === "ultimate")!;
export const activeMoves = (art: ArtDef): ArtMove[] => art.moves.filter((m) => m.kind === "active");

/** 招式唯一键（冷却表用） */
export const moveKey = (art: ArtDef, move: ArtMove) => `${art.id}:${move.id}`;

/**
 * 招式在武学栏里的按键：
 * basic → LMB，ultimate → RMB，中间招式按顺序 Q / E / G / X / Z / V
 */
export function moveHotkey(art: ArtDef, move: ArtMove): string {
  if (move.kind === "basic") return "LMB";
  if (move.kind === "ultimate") return "RMB";
  const idx = activeMoves(art).findIndex((m) => m.id === move.id);
  return ART_ACTIVE_KEYS[idx] ?? "?";
}

/** 适用兵器名（界面展示用） */
export const WEAPON_LABEL_TEXT: Partial<Record<WeaponId, string>> = {
  sword: "单手剑",
  knuckles: "指虎",
  spear: "长枪",
  claw: "飞爪",
  dagger: "匕首",
};
