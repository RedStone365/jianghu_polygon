import type { Game } from "../core/game";
import {
  addMaterial, canUpgrade, claimQuest, currentQuest, expToNext, fmtTime, learnXinfa, maxHpOf, maxQiOf,
  rpgStore, sceneName, spendPoint, upgradeCost, upgradeWeapon, type SceneId,
} from "../core/rpg";
import { XINFA, XINFA_MAX, xinfaLevel } from "../core/xinfa";
import {
  ART_BY_ID, SCHOOLS, SCHOOL_NAME, TIER_NAME, artsOfSchool, moveHotkey, weaponNames,
  type ArtId, type SchoolId, type MartialArtSet, type MartialArtSkill,
} from "../core/SchoolsAndArtsConfig";
import {
  ART_LEVEL_MAX, artCdMul, artCritBonus, artDmgMul, artLevelOf, artLevelUp, artQiMul, artStatusMul,
  artUpgradeCost, artForSlot, bindArtToSlot, boundArtId, type Slot,
} from "../core/arts";
import {
  INTERNAL_ARTS, INTERNAL_MAX, activeInternal, internalBonusLines, internalLayer, internalUpgradeCost,
  schoolInternalArtId, type InternalArtDef,
} from "../core/InternalArtsConfig";
import { activateInternalArt, isInternalLearned, upgradeInternalArt } from "../core/internal";
import {
  BETRAY_COST, REP_BOUNTY, joinSchool, leaveSchool, schoolDef, addSchoolRep, scrollState,
} from "../core/school";
import { api } from "../core/api";
import { WEAPONS, type WeaponId } from "../core/palette";
import {
  BOUNTIES, MAX_ACTIVE_BOUNTIES, acceptBounty, bountyEvent, canClaim, claimBounty, claimableCount,
  isAccepted, isClaimed, progressOf,
} from "../core/bounty";
import {
  CODEX_MILESTONES, KILL_LABEL, affixName, canClaimCodex, claimCodex, codexClaimed, codexProgress,
} from "../core/codex";
import { BUFFS, activeBuff, addBuff, buffTime } from "../core/buff";
import { spentInsight } from "../core/xinfa";
import { PALETTES, type PaletteKey } from "../core/WuxiaCharacterBuilder";
import { gameStore, itemCrit, itemDps, rerollAffixes, rerollCost, type WeaponItem } from "../core/items";

const $ = (id: string) => document.getElementById(id)!;

export interface DlgOption {
  label: string;
  onClick?: () => void;
  primary?: boolean;
}

export class RPCPanels {
  game: Game;
  private fadeEl: HTMLElement;
  private dlgEl: HTMLElement;
  private attrEl: HTMLElement;
  private forgeEl: HTMLElement;
  private menuEl: HTMLElement;
  private xinfaEl: HTMLElement;
  private bountyEl: HTMLElement;
  private codexEl: HTMLElement;
  private shopEl: HTMLElement;
  private travelEl: HTMLElement;
  private mapEl: HTMLElement;
  private artsEl: HTMLElement;
  private schoolNameEl: HTMLElement;
  private schoolRepText: HTMLElement;
  private schoolRepFill: HTMLElement;
  private artsSchool: SchoolId = "none";
  /** K 面板视图：武学套路 / 内功心法 */
  private artsMode: "arts" | "internal" = "arts";
  private internalLineEl: HTMLElement;
  private shopKind: "peddler" | "doctor" = "peddler";
  private questBox: HTMLElement;
  private sceneName: HTMLElement;
  private lvBadge: HTMLElement;
  private expFill: HTMLElement;
  private expText: HTMLElement;
  private copperText: HTMLElement;
  private stoneText: HTMLElement;
  private qNow: HTMLElement;
  private qNeed: HTMLElement;
  private qTitle: HTMLElement;
  private qDesc: HTMLElement;
  private lastHud = "";
  /** 锻造台页签：强化 / 词缀重铸 */
  private forgeTab: "upgrade" | "reroll" = "upgrade";

  constructor(game: Game) {
    this.game = game;
    this.fadeEl = $("fade");
    this.dlgEl = $("dialogue");
    this.attrEl = $("attr-panel");
    this.forgeEl = $("forge-panel");
    this.menuEl = $("menu");
    this.xinfaEl = $("xinfa-panel");
    this.bountyEl = $("bounty-panel");
    this.codexEl = $("codex-panel");
    this.shopEl = $("shop-panel");
    this.travelEl = $("travel-panel");
    this.mapEl = $("map-panel");
    this.artsEl = $("arts-panel");
    this.schoolNameEl = $("school-name");
    this.schoolRepText = $("school-rep-text");
    this.schoolRepFill = $("school-rep-fill");
    this.internalLineEl = $("internal-line");
    this.questBox = $("quest-box");
    this.sceneName = $("scene-name");
    this.lvBadge = $("lv-badge");
    this.expFill = $("exp-fill");
    this.expText = $("exp-text");
    this.copperText = $("copper-text");
    this.stoneText = $("stone-text");
    this.qNow = $("q-now");
    this.qNeed = $("q-need");
    this.qTitle = document.querySelector("#quest-box .q-title")!;
    this.qDesc = document.querySelector("#quest-box .q-desc")!;

    rpgStore.subscribe(() => this.syncHud());
    gameStore.subscribe(() => {
      if (!this.forgeEl.classList.contains("hidden")) this.renderForge();
    });
    this.syncHud();
  }

  /* ---------------- HUD ---------------- */
  syncHud() {
    const s = rpgStore.getState();
    const q = currentQuest();
    const ia = activeInternal(s);
    const key = `${s.level}|${s.exp}|${s.copper}|${s.stones}|${s.questIndex}|${s.questProgress}|${s.scene}|${q?.id}|${s.schoolId}|${s.schoolReputation}|${s.cultivationExp}|${s.activeInternalArtId}|${s.internalArtLevels?.[s.activeInternalArtId]}`;
    if (key === this.lastHud) return;
    this.lastHud = key;
    if (this.internalLineEl) {
      this.internalLineEl.innerHTML = `修为 <b>${Math.floor(s.cultivationExp ?? 0)}</b> · ${ia ? `运行：${ia.def.name} (${ia.layer}层)` : "未运行内功"}`;
    }

    this.lvBadge.textContent = `LV.${s.level}`;
    const need = expToNext(s.level);
    this.expFill.style.transform = `scaleX(${Math.min(1, s.exp / need)})`;
    this.expText.textContent = `${Math.floor(s.exp)} / ${need}`;
    this.copperText.textContent = `${s.copper}`;
    this.stoneText.textContent = `${s.stones}`;
    this.sceneName.textContent = sceneName(s.scene);

    // 门派 / 声望条
    const sc = schoolDef(s.schoolId);
    if (this.schoolNameEl) {
      this.schoolNameEl.textContent = sc ? `${sc.name}弟子` : "无门派 · 散人";
      const need = sc?.repThreshold ?? 100;
      const rep = s.schoolReputation ?? 0;
      if (this.schoolRepText) this.schoolRepText.textContent = sc ? `声望 ${rep} / ${need}` : "未拜师";
      if (this.schoolRepFill) this.schoolRepFill.style.transform = `scaleX(${sc ? Math.min(1, rep / need) : 0})`;
    }

    if (q) {
      this.qTitle.textContent = `【${q.name}】`;
      this.qDesc.textContent = q.desc;
      this.qNow.textContent = `${Math.min(s.questProgress, q.need)}`;
      this.qNeed.textContent = `${q.need}`;
      this.questBox.classList.toggle("done", s.questProgress >= q.need);
      if (s.questProgress >= q.need) this.qDesc.textContent = "已达成 · 回村向村长复命";
    } else {
      this.qTitle.textContent = "【江湖事了】";
      this.qDesc.textContent = "暂无新的委托";
      this.qNow.textContent = "—";
      this.qNeed.textContent = "—";
      this.questBox.classList.remove("done");
    }
    if (this.menuEl && !this.menuEl.classList.contains("hidden")) this.renderMenu();
  }

  /* ---------------- 淡入淡出 ---------------- */
  async fadeOut() {
    this.fadeEl.classList.add("show");
    await new Promise((r) => setTimeout(r, 420));
  }
  async fadeIn() {
    this.fadeEl.classList.remove("show");
    await new Promise((r) => setTimeout(r, 100));
  }

  /* ---------------- 通用开关 ---------------- */
  get anyOpen() {
    return [this.dlgEl, this.attrEl, this.forgeEl, this.menuEl, this.xinfaEl, this.bountyEl, this.codexEl, this.shopEl, this.travelEl, this.mapEl, this.artsEl, $("inventory")]
      .some((el) => el && !el.classList.contains("hidden"));
  }

  isXinfaOpen() {
    return !this.xinfaEl.classList.contains("hidden");
  }

  isArtsOpen() {
    return !this.artsEl.classList.contains("hidden");
  }

  open(el: HTMLElement) {
    el.classList.remove("hidden");
    this.game.paused = true;
  }

  close(el: HTMLElement) {
    el.classList.add("hidden");
    if (!this.anyOpen && !this.game.player.dead) {
      this.game.paused = false;
      this.game.clock.getDelta();
    }
  }

  closeAll() {
    for (const el of [this.dlgEl, this.attrEl, this.forgeEl, this.menuEl, this.xinfaEl, this.bountyEl, this.codexEl, this.shopEl, this.travelEl, this.mapEl, this.artsEl, $("inventory")]) {
      el.classList.add("hidden");
    }
    if (!this.game.player.dead) {
      this.game.paused = false;
      this.game.clock.getDelta();
    }
  }

  /* ---------------- 对话 ---------------- */
  dialogue(name: string, text: string, options: DlgOption[]) {
    this.dlgEl.innerHTML = `
      <div class="dlg-name">${name}</div>
      <div class="dlg-text">${text}</div>
      <div class="dlg-actions"></div>`;
    const actions = this.dlgEl.querySelector(".dlg-actions") as HTMLElement;
    options.forEach((opt) => {
      const b = document.createElement("button");
      b.className = "ink-btn" + (opt.primary ? "" : " ghost");
      b.style.padding = "7px 20px";
      b.style.fontSize = "14px";
      b.style.letterSpacing = "3px";
      b.textContent = opt.label;
      b.addEventListener("click", () => {
        this.close(this.dlgEl);
        opt.onClick?.();
      });
      actions.appendChild(b);
    });
    this.open(this.dlgEl);
  }

  /* ---------------- 属性面板 ---------------- */
  openAttr() {
    this.renderAttr();
    this.open(this.attrEl);
  }

  renderAttr() {
    const s = rpgStore.getState();
    const need = expToNext(s.level);
    const ia = activeInternal(s);
    const row = (key: "str" | "vit" | "end" | "agi", name: string, eff: string) => `
      <div class="attr-row">
        <div class="name">${name}</div>
        <div class="eff">${eff}</div>
        <div style="display:flex;align-items:center;gap:8px">
          <span class="val">${s[key]}</span>
          <button class="attr-plus" data-attr="${key}" ${s.attrPoints <= 0 ? "disabled" : ""}>+</button>
        </div>
      </div>`;

    this.attrEl.innerHTML = `
      <h2>侠 客 属 性 <small>C 关闭</small></h2>
      <div class="attr-head">
        <div class="attr-lv">LV.${s.level}<small>经验 ${Math.floor(s.exp)} / ${need}</small></div>
        <div class="attr-free">属性点 <b>${s.attrPoints}</b>　悟性 <b>${s.insightPoints}</b></div>
        <div class="attr-free">修为 <b>${Math.floor(s.cultivationExp ?? 0)}</b>　运行内功 <b>${ia ? `《${ia.def.name}》第 ${ia.layer} 层` : "无"}</b></div>
      </div>
      <div class="attr-list">
        ${row("str", "力量", `外功伤害 +${s.str * 3}（每点 +3 攻击）`)}
        ${row("vit", "体魄", `气血 ${maxHpOf(s)}（每点 +25）· 防御 ${s.vit}`)}
        ${row("end", "耐力", `真气 ${maxQiOf(s)}（每点 +10）· 回复 +${(s.end * 0.08).toFixed(1)}/s`)}
        ${row("agi", "敏捷", `暴击 +${(s.agi * 0.8).toFixed(1)}% · 移速 +${(s.agi * 0.25).toFixed(1)}%`)}
      </div>
      <div class="derived">
        <div>外功攻击<b>${this.game.player.stats.flatAtk + 24}</b></div>
        <div>暴击率<b>${(this.game.player.stats.crit * 100).toFixed(1)}%</b></div>
        <div>外功防御<b>${this.game.player.stats.defense}</b></div>
        <div>气血上限<b>${this.game.player.maxHp}</b></div>
        <div>真气上限<b>${this.game.player.maxQi}</b></div>
        <div>移动速度<b>${(this.game.player.baseSpeed * (1 + this.game.player.stats.mspeed)).toFixed(1)}</b></div>
      </div>
      <div class="hintline">击败荒郊敌人与完成任务可获得经验与修为；修为在 K 面板用于武学升重与内功修炼</div>`;

    this.attrEl.querySelectorAll<HTMLButtonElement>("[data-attr]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.attr as "str" | "vit" | "end" | "agi";
        if (!spendPoint(key)) return;
        this.game.syncPlayerStats(true);
        this.game.audio.pickup(1);
        this.renderAttr();
        this.game.autosave();
      });
    });
  }

  /* ---------------- 锻造 ---------------- */
  openForge() {
    this.renderForge();
    this.open(this.forgeEl);
  }

  renderForge() {
    const st = gameStore.getState();
    const s = rpgStore.getState();
    const items = [st.slots[0], st.slots[1]].filter(Boolean) as WeaponItem[];
    const rows = items.map((item) => {
      const def = WEAPONS[item.weaponId];
      const plus = item.plus ?? 0;
      const cost = upgradeCost(plus);
      const ok = canUpgrade(item, s.stones, s.copper);
      const atk = Math.round(def.dmg * (1 + plus * 0.15));
      const afx = item.affixes.map((a) => `「${a.name}」${a.text}`).join("　") || "无词缀";
      return `<div class="forge-wpn" data-uid="${item.uid}">
        <div style="flex:1">
          <div class="nm">${item.name} <span class="plus">+${plus}</span></div>
          <div style="font-size:11px;color:#6a6459;margin-top:2px">
            基础攻击 ${atk} · 暴击 ${Math.round(itemCrit(item) * 100)}% · DPS ${Math.round(itemDps(item))}
          </div>
          <div style="font-size:11px;color:#7a5a3c;margin-top:1px">${afx}</div>
        </div>
        <div class="cost">${plus >= 9 ? "已至极限" : `玄铁 ×${cost.stones}　铜钱 ×${cost.copper}`}</div>
        <button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" data-forge="${item.uid}" ${ok ? "" : "disabled"}>
          ${plus >= 9 ? "满" : "强化"}
        </button>
      </div>`;
    }).join("");

    // 当前主兵的词缀重铸
    const activeItem = st.slots[st.active];
    let rerollBlock = `<div class="inv-empty">尚未装备主兵</div>`;
    if (activeItem) {
      const c = rerollCost(activeItem);
      const ok = s.stones >= c.stones && s.copper >= c.copper;
      const afx = activeItem.affixes.map((a) => `「${a.name}」${a.text}`).join("<br>") || "<span style='opacity:.5'>无词缀</span>";
      rerollBlock = `<div class="forge-wpn">
        <div style="flex:1">
          <div class="nm">${activeItem.name} <span class="plus">+${activeItem.plus ?? 0}</span></div>
          <div style="font-size:11px;color:#7a5a3c;margin-top:3px;line-height:1.7">${afx}</div>
          <div style="font-size:11px;color:#6a6459;margin-top:3px">重铸只刷新词缀，强化等级保留</div>
        </div>
        <div class="cost">玄铁 ×${c.stones}　铜钱 ×${c.copper}</div>
        <button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" data-reroll="${activeItem.uid}" ${ok ? "" : "disabled"}>重铸</button>
      </div>`;
    }

    const tab = this.forgeTab;
    this.forgeEl.innerHTML = `
      <h2>神 兵 锻 造 <small>Esc 关闭</small></h2>
      <div class="mat-row">
        <span>玄铁强化石 <b>${s.stones}</b></span>
        <span>铜钱 <b>${s.copper}</b></span>
        <span style="margin-left:auto;opacity:.7">强化 +15% 基础攻击 · +3 / +6 起附剑气</span>
      </div>
      <div style="display:flex;gap:8px;margin:0 0 12px">
        <button class="ink-btn tiny ${tab === "upgrade" ? "on" : ""}" data-ftab="upgrade" style="letter-spacing:2px">神兵强化</button>
        <button class="ink-btn tiny ${tab === "reroll" ? "on" : ""}" data-ftab="reroll" style="letter-spacing:2px">词缀重铸</button>
      </div>
      ${tab === "upgrade" ? rows : rerollBlock}
      ${tab === "upgrade" ? "" : `<div class="hintline">词缀重铸随机生成 1~2 条（史诗以上 2 条），失败不消耗</div>`}
      <div class="hintline">强化与重铸均自动记录「江湖录」</div>`;

    this.forgeEl.querySelectorAll<HTMLButtonElement>("[data-ftab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.forgeTab = btn.dataset.ftab === "reroll" ? "reroll" : "upgrade";
        this.renderForge();
      });
    });

    this.forgeEl.querySelectorAll<HTMLButtonElement>("[data-forge]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const uid = Number(btn.dataset.forge);
        const item = [st.slots[0], st.slots[1]].find((i) => i?.uid === uid);
        if (!item) return;
        if (!upgradeWeapon(item)) {
          this.game.toast("材料不足");
          return;
        }
        this.game.player.refreshStats();
        if (this.game.player.activeSlot === (st.slots[0]?.uid === uid ? 0 : 1)) {
          this.game.player.equip(this.game.player.activeSlot, true, true);
        }
        this.game.audio.metal();
        this.game.effects.spark(this.game.player.pos.clone().setY(1.1), 18, 0xffd166, 6, 0.9);
        this.game.toast(`${item.name} 强化至 +${item.plus}`);
        bountyEvent("forge");
        this.renderForge();
        this.game.autosave();
      });
    });

    this.forgeEl.querySelectorAll<HTMLButtonElement>("[data-reroll]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cur = gameStore.getState();
        const item = cur.slots[cur.active];
        if (!item || item.uid !== Number(btn.dataset.reroll)) return;
        const c = rerollCost(item);
        const now = rpgStore.getState();
        if (now.stones < c.stones || now.copper < c.copper) {
          this.game.toast("材料不足");
          return;
        }
        rpgStore.setState({ stones: now.stones - c.stones, copper: now.copper - c.copper });
        const got = rerollAffixes(item);
        this.game.player.refreshStats();
        this.game.player.equip(this.game.player.activeSlot, true, true);
        this.game.audio.metal();
        this.game.effects.spark(this.game.player.pos.clone().setY(1.1), 20, 0xb06a3c, 6, 0.9);
        this.game.toast(got.length ? `词缀已重铸 · ${got.map((a) => a.name).join(" / ")}` : "这件兵器不接受词缀");
        this.renderForge();
        this.game.autosave();
      });
    });
  }

  /* ---------------- 武学心法 ---------------- */
  openXinfa() {
    this.renderXinfa();
    this.open(this.xinfaEl);
  }

  renderXinfa() {
    const s = rpgStore.getState();
    const rows = XINFA.map((x) => {
      const lv = xinfaLevel(s, x.id);
      const maxed = lv >= XINFA_MAX;
      const can = !maxed && s.insightPoints > 0;
      const cur = lv > 0 ? `<span class="cur">当前：${x.tiers[lv - 1]}</span>` : `<span class="next">未修习</span>`;
      const next = maxed ? "" : `<br><span class="next">下一级：${x.tiers[lv]}</span>`;
      return `<div class="xinfa-row ${maxed ? "maxed" : ""} ${can ? "can" : ""}">
        <div class="ic"><svg viewBox="0 0 24 24">${x.path.startsWith("M") || x.path.startsWith("m") || x.path.startsWith("c") || x.path.startsWith("a") ? `<path d="${x.path}" fill="none" stroke="currentColor" stroke-width="1.6"/>` : x.path}</svg></div>
        <div>
          <div class="nm">《${x.name}》</div>
          <div class="motto">${x.motto}</div>
          <div class="eff">${cur}${next}</div>
          <div class="xinfa-pips">${[0, 1, 2].map((i) => `<i class="${i < lv ? "on" : ""}"></i>`).join("")}</div>
        </div>
        <div class="side">
          <span class="lv">${lv} / ${XINFA_MAX}</span>
          <button data-x="${x.id}" ${maxed || s.insightPoints <= 0 ? "disabled" : ""}>${maxed ? "已圆满" : "领悟"}</button>
        </div>
      </div>`;
    }).join("");

    this.xinfaEl.innerHTML = `
      <h2>武 学 心 法 <small>T 关闭</small></h2>
      <div class="xinfa-head">
        <div class="ip">剩余悟性 <b>${s.insightPoints}</b> · 每级消耗 1 点</div>
        <div class="ip" style="opacity:.7">升级 +1 悟性 · 剑碑奇遇亦可参悟</div>
      </div>
      <div class="xinfa-list">${rows}</div>
      <div class="hintline">心法为被动，点亮后立即生效</div>`;

    this.xinfaEl.querySelectorAll<HTMLButtonElement>("[data-x]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.x!;
        if (!learnXinfa(id)) {
          this.game.toast("悟性不足");
          return;
        }
        // 归元诀影响真气上限，重新计算
        this.game.player.refreshStats();
        this.game.audio.pickup(3);
        this.game.effects.ring(this.game.player.pos, 0.4, 2.4, 0xffd166, 0.6);
        this.game.toast(`心法精进 · ${XINFA.find((x) => x.id === id)?.name} ${xinfaLevel(rpgStore.getState(), id)} 级`);
        this.renderXinfa();
        this.game.autosave();
      });
    });
  }

  /* ---------------- 系统菜单 ---------------- */
  openMenu() {
    this.renderMenu();
    this.open(this.menuEl);
  }

  renderMenu() {
    const s = rpgStore.getState();
    const who = this.game.accountEmail ?? "未登录";
    this.menuEl.innerHTML = `
      <h2>系 统 <small>Esc 关闭</small></h2>
      <div class="summary">
        角色 LV.${s.level} · ${sceneName(s.scene)}<br>
        名籍：${who}<br>
        上次存档：${s.savedAt ? fmtTime(s.savedAt) : "尚未存档"}
      </div>
      <button class="ink-btn" data-act="save">保 存 进 度</button>
      <button class="ink-btn ghost" data-act="load">读 取 进 度</button>
      <button class="ink-btn ghost" data-act="arts">武 学 套 路</button>
      <button class="ink-btn ghost" data-act="bounty">江 湖 悬 赏</button>
      <button class="ink-btn ghost" data-act="codex">江 湖 录 · 图 鉴</button>
      <button class="ink-btn danger" data-act="reset">重 置 存 档（新游戏）</button>
      <button class="ink-btn ghost small" data-act="logout" style="margin-top:8px">退 出 登 录</button>
      <div style="margin-top:14px;padding-top:10px;border-top:1px dashed rgba(36,33,29,.25)">
        <div style="font-size:11px;letter-spacing:2px;color:#8b8375;margin-bottom:6px">角色配色</div>
        <div style="display:flex;gap:6px;justify-content:center;flex-wrap:wrap">
          ${(Object.keys(PALETTES) as PaletteKey[]).map((k) => `
            <button class="ink-btn ghost small" style="width:auto;flex:0 0 auto;padding:5px 12px" data-pal="${k}">${PALETTES[k].name}</button>
          `).join("")}
        </div>
        <button class="ink-btn ghost small" data-act="outline" style="margin-top:8px">描边：${this.game.outlineOn ? "开" : "关"}</button>
      </div>`;

    this.menuEl.querySelectorAll<HTMLElement>("[data-act]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.dataset.act;
        if (act === "save") {
          this.game.saveNow(true);
          this.renderMenu();
        } else if (act === "load") {
          this.closeAll();
          void this.game.loadNow();
        } else if (act === "reset") {
          if (confirm("确定重置名籍中的存档并重新开始？当前进度将丢失。")) {
            void this.game.resetGame();
          }
        } else if (act === "logout") {
          if (confirm("退出登录后需重新验证邮箱密码，确定吗？")) {
            void api.logout().finally(() => location.reload());
          }
        } else if (act === "bounty") {
          this.menuEl.classList.add("hidden");
          this.openBounty();
        } else if (act === "codex") {
          this.menuEl.classList.add("hidden");
          this.openCodex();
        } else if (act === "arts") {
          this.closeAll();
          this.openArts();
        } else if (act === "outline") {
          this.game.toggleOutline();
          this.renderMenu();
        }
      });
    });
    this.menuEl.querySelectorAll<HTMLElement>("[data-pal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.game.player.setPalette(btn.dataset.pal as PaletteKey);
        this.game.toast(`配色 · ${PALETTES[btn.dataset.pal as PaletteKey].name}`);
      });
    });
  }

  /* ---------------- 村长 / 铁匠对话 ---------------- */
  talkElder() {
    const s = rpgStore.getState();
    const q = currentQuest();
    if (!q) {
      this.dialogue("村长", "荒郊已定，江湖再无恶徒。少侠可安心游历山水。", [{ label: "告辞", primary: true }]);
      return;
    }
    if (s.questProgress >= q.need) {
      this.dialogue(
        "村长",
        `【${q.name}】已完成！<br>这是答应你的酬劳：${q.exp} 点经验、${q.stones} 颗玄铁强化石、${q.copper} 枚铜钱、${q.cultivation ?? 0} 点修为。`,
        [{
          label: "领取酬劳",
          primary: true,
          onClick: () => {
            const next = claimQuest();
            this.game.player.refreshStats();
            this.game.audio.pickup(3);
            this.game.toast(`任务完成 · 获得 ${q.exp} 经验 · 修为 +${q.cultivation ?? 0}`);
            if (next) this.game.toast(`新委托：【${next.name}】${next.desc}`);
            this.game.autosave();
          },
        }, { label: "再说", onClick: () => {} }]
      );
      return;
    }
    this.dialogue(
      "村长",
      `【${q.name}】<br>${q.desc}。<br>眼下已完成 ${s.questProgress} / ${q.need}，少侠多加小心。`,
      [{ label: "这就去", primary: true }, {
        label: "问些别的",
        onClick: () => this.dialogue("村长", "村口凉亭可歇息，铁匠老张能替你强化兵器。荒郊东侧有叛逃刀客，不可轻敌。", [{ label: "多谢指点", primary: true }]),
      }]
    );
  }

  talkSmith() {
    this.dialogue("铁匠 老张", "刀剑要趁手，也得常磨。拿玄铁强化石来，我替你把兵器再炼一炼。", [
      { label: "打开锻造台", primary: true, onClick: () => this.openForge() },
      { label: "以后再说" },
    ]);
  }

  talkRest() {
    this.dialogue("竹亭", "青石微凉，竹影摇风。在此小憩可回复气血与真气。", [
      {
        label: "歇息片刻",
        primary: true,
        onClick: () => {
          const p = this.game.player;
          p.hp = p.maxHp;
          p.qi = p.maxQi;
          this.game.effects.ring(p.pos, 0.4, 3.2, 0x9fe8b0, 0.8);
          this.game.toast("气血与真气已复");
          this.game.autosave();
        },
      },
      { label: "不必了" },
    ]);
  }

  talkPortal(to: SceneId) {
    if (to === "canyon") {
      const s = rpgStore.getState();
      if (s.level < 3) {
        this.dialogue("古栈道 · 界碑", "碑上刻着「黑风峡谷」四字，字缝间尽是干涸血痕。<br>你此刻的境界尚浅，贸然入谷恐有去无回 —— <b>建议 LV.4 再来</b>。", [
          { label: "还是回去吧", primary: true },
          {
            label: `执意前往（LV.${s.level}）`,
            onClick: () => void this.game.travelTo("canyon"),
          },
        ]);
        return;
      }
      this.dialogue("古栈道 · 界碑", `碑上刻着「黑风峡谷」四字。<br>谷中悍匪成群，深处有铁面判官镇守祭坛。<br>你已 LV.${s.level}，尚可一战。`, [
        { label: "入谷", primary: true, onClick: () => void this.game.travelTo("canyon") },
        { label: "再作准备" },
      ]);
      return;
    }
    if (to === "wilderness") {
      this.dialogue("村口石碑", "碑上刻着「竹影荒郊」四字。<br>荒野多匪，少侠若要出村，务必带够伤药。", [
        { label: "出村", primary: true, onClick: () => void this.game.travelTo("wilderness") },
        { label: "暂不出村" },
      ]);
    } else {
      this.dialogue("荒郊界碑", "来路仍在。是否返回青溪村？", [
        { label: "回村", primary: true, onClick: () => void this.game.travelTo("village") },
        { label: "再战一会儿" },
      ]);
    }
  }

  /* ---------------- 江湖悬赏 ---------------- */
  openBounty() {
    this.renderBounty();
    this.open(this.bountyEl);
  }

  renderBounty() {
    const s = rpgStore.getState();
    const rows = BOUNTIES.map((b) => {
      const claimed = isClaimed(b.id);
      const accepted = isAccepted(b.id);
      const prog = Math.min(progressOf(b.id), b.need);
      const ready = canClaim(b);
      const reward = `铜钱 ${b.reward.copper} · 玄铁 ${b.reward.stones} · 经验 ${b.reward.exp}${b.reward.cultivation ? ` · 修为 ${b.reward.cultivation}` : ""}${b.reward.insight ? ` · 悟性 ${b.reward.insight}` : ""}`;
      const btn = claimed
        ? `<span class="cost">已领取</span>`
        : ready
          ? `<button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" data-claim="${b.id}">领取</button>`
          : accepted
            ? `<span class="cost">进行中 ${prog}/${b.need}</span>`
            : `<button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" data-accept="${b.id}">接下</button>`;
      return `<div class="forge-wpn">
        <div style="flex:1">
          <div class="nm">${b.name}${accepted && !claimed && !ready ? `<span class="plus" style="margin-left:6px">${prog}/${b.need}</span>` : ""}</div>
          <div style="font-size:11px;color:#6a6459">${b.desc}</div>
          <div style="font-size:11px;color:#7a5a3c;margin-top:2px">${reward}</div>
        </div>
        ${btn}
      </div>`;
    }).join("");

    this.bountyEl.innerHTML = `
      <h2>江 湖 悬 赏 <small>H 关闭 · 最多同时接 ${MAX_ACTIVE_BOUNTIES} 条</small></h2>
      <div class="mat-row">
        <span>已接 <b>${s.bountyActive.length}</b> / ${MAX_ACTIVE_BOUNTIES}</span>
        <span>可领取 <b>${claimableCount()}</b></span>
        <span style="margin-left:auto;opacity:.7">完成条件后回告示牌领取</span>
      </div>
      ${rows}
      <div class="hintline">悬赏进度随账号存档同步</div>`;

    this.bountyEl.querySelectorAll<HTMLButtonElement>("[data-accept]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!acceptBounty(btn.dataset.accept!)) {
          this.game.toast("最多同时接 3 条悬赏");
          return;
        }
        this.renderBounty();
        this.game.autosave();
      });
    });
    this.bountyEl.querySelectorAll<HTMLButtonElement>("[data-claim]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const got = claimBounty(btn.dataset.claim!);
        if (!got) return;
        const repRes = addSchoolRep(REP_BOUNTY);
        if (repRes.unlocked) {
          const art = ART_BY_ID[repRes.unlocked];
          this.game.ui.banner(`声 望 达 标 · 领 悟《${art?.name ?? repRes.unlocked}》`, 2.2);
          this.game.toast(`门派声望达标 · 习得镇派武学《${art?.name ?? repRes.unlocked}》`);
        } else if (rpgStore.getState().schoolId !== "none") {
          this.game.toast(`悬赏完成 · 门派声望 +${REP_BOUNTY}`);
        }
        this.game.audio.metal();
        this.game.toast(`悬赏完成 · ${got.name} · 修为 +${got.reward.cultivation ?? 0}`);
        this.game.effects.spark(this.game.player.pos.clone().setY(1.2), 16, 0xffd166, 6, 0.9);
        this.renderBounty();
        this.game.autosave();
      });
    });
  }

  /* ---------------- 江湖录（图鉴） ---------------- */
  openCodex() {
    this.renderCodex();
    this.open(this.codexEl);
  }

  renderCodex() {
    const c = rpgStore.getState().codex;
    const weapons = (Object.keys(WEAPONS) as WeaponId[]).map((id) => {
      const seen = c.weapons.includes(id);
      return `<span class="codex-tag ${seen ? "on" : ""}">${WEAPONS[id].name}</span>`;
    }).join("");
    const killRows = Object.entries(c.kills)
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `<span class="codex-tag on">${KILL_LABEL[k] ?? k} ×${n}</span>`)
      .join("") || `<span class="codex-tag">尚无战绩</span>`;
    const affixRows = c.affixes.map((k) => `<span class="codex-tag on">${affixName(k)}</span>`).join("")
      || `<span class="codex-tag">尚未收集</span>`;

    const milestones = CODEX_MILESTONES.map((m) => {
      const p = codexProgress(m);
      const claimed = codexClaimed(m.id);
      const ready = canClaimCodex(m);
      return `<div class="forge-wpn">
        <div style="flex:1">
          <div class="nm">${m.name}</div>
          <div style="font-size:11px;color:#6a6459">${m.desc}</div>
          <div style="font-size:11px;color:#7a5a3c;margin-top:2px">铜钱 ${m.reward.copper} · 玄铁 ${m.reward.stones} · 经验 ${m.reward.exp}${m.reward.insight ? ` · 悟性 ${m.reward.insight}` : ""}</div>
        </div>
        <div class="cost">${p.cur}/${p.max}</div>
        ${claimed
          ? `<span class="cost">已领取</span>`
          : ready
            ? `<button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" data-codex="${m.id}">领取</button>`
            : `<button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" disabled>未达成</button>`}
      </div>`;
    }).join("");

    this.codexEl.innerHTML = `
      <h2>江 湖 录 <small>L 关闭</small></h2>
      <div class="mat-row">
        <span>兵器 <b>${c.weapons.length}</b> / ${Object.keys(WEAPONS).length}</span>
        <span>奇遇 <b>${c.encounters.length}</b></span>
        <span>词缀 <b>${c.affixes.length}</b></span>
      </div>
      <div class="codex-block"><div class="codex-title">已识兵器</div>${weapons}</div>
      <div class="codex-block"><div class="codex-title">战绩</div>${killRows}</div>
      <div class="codex-block"><div class="codex-title">收集词缀</div>${affixRows}</div>
      <div class="codex-block"><div class="codex-title">里程碑</div></div>
      ${milestones}`;

    this.codexEl.querySelectorAll<HTMLButtonElement>("[data-codex]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const m = CODEX_MILESTONES.find((x) => x.id === btn.dataset.codex);
        if (!m || !claimCodex(m)) return;
        this.game.audio.metal();
        this.game.toast(`图鉴达成 · ${m.name}`);
        this.game.effects.spark(this.game.player.pos.clone().setY(1.2), 20, 0x9ad0ff, 7, 0.9);
        this.renderCodex();
        this.game.autosave();
      });
    });
  }

  /* ================= 天工城 · 商店 ================= */
  openShop(kind: "peddler" | "doctor") {
    this.shopKind = kind;
    this.renderShop();
    this.open(this.shopEl);
  }

  private renderShop() {
    const s = rpgStore.getState();
    const p = this.game.player;
    type Good = { id: string; name: string; desc: string; price: number; act: string };
    const goods: Good[] = this.shopKind === "peddler"
      ? [
          { id: "hp", name: "金创药", desc: "立刻回复 45% 气血", price: 60, act: "hp" },
          { id: "qi", name: "回气散", desc: "立刻回复 50 真气", price: 50, act: "qi" },
          { id: "stone", name: "玄铁强化石 ×1", desc: "兵器强化材料", price: 120, act: "stone" },
          { id: "stone5", name: "玄铁强化石 ×5", desc: "批量采购，省 60 铜钱", price: 540, act: "stone5" },
        ]
      : BUFFS.map((b) => ({
          id: b.id, name: b.name, desc: `${b.desc}，持续 ${b.dur} 秒`, price: b.price, act: `buff:${b.id}`,
        }));

    const rows = goods.map((g) => {
      const active = g.act.startsWith("buff:") ? activeBuff(g.act.slice(5)) : undefined;
      const ok = s.copper >= g.price;
      return `<div class="forge-wpn">
        <div style="flex:1">
          <div class="nm">${g.name}${active ? `<span style="font-size:11px;color:#8b8375;margin-left:8px">余 ${buffTime(active.t)}</span>` : ""}</div>
          <div style="font-size:11px;color:#6a6459">${g.desc}</div>
        </div>
        <div class="cost">${g.price} 铜钱</div>
        <button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" data-buy="${g.act}" data-price="${g.price}" ${ok ? "" : "disabled"}>购买</button>
      </div>`;
    }).join("");

    const title = this.shopKind === "peddler" ? "行 脚 货 郎" : "回 春 堂 · 郎 中";
    this.shopEl.innerHTML = `
      <h2>${title} <small>Esc 关闭</small></h2>
      <div class="mat-row">
        <span>铜钱 <b>${s.copper}</b></span>
        <span>气血 <b>${Math.ceil(p.hp)}/${p.maxHp}</b></span>
        <span>真气 <b>${Math.floor(p.qi)}/${p.maxQi}</b></span>
      </div>
      ${rows}
      <div class="hintline">丹药增益持续 300 秒，重复服用刷新时长</div>`;

    this.shopEl.querySelectorAll<HTMLButtonElement>("[data-buy]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.dataset.buy!;
        const price = Number(btn.dataset.price);
        const cur = rpgStore.getState();
        if (cur.copper < price) {
          this.game.toast("铜钱不足");
          return;
        }
        rpgStore.setState({ copper: cur.copper - price });
        const pl = this.game.player;
        if (act === "hp") pl.heal(pl.maxHp * 0.45);
        else if (act === "qi") pl.qi = Math.min(pl.maxQi, pl.qi + 50);
        else if (act === "stone") addMaterial(1);
        else if (act === "stone5") addMaterial(5);
        else if (act.startsWith("buff:")) {
          addBuff(act.slice(5));
          pl.refreshStats();
        }
        this.game.audio.pickup(1);
        this.renderShop();
        this.game.autosave();
      });
    });
  }

  /* ================= 江湖舆图 · 传送 ================= */
  openTravel() {
    this.renderTravel();
    this.open(this.travelEl);
  }

  private renderTravel() {
    const s = rpgStore.getState();
    const maps: { id: SceneId; name: string; desc: string; lv: string }[] = [
      { id: "village", name: "青溪村", desc: "稻香与炊烟，江湖起点", lv: "LV.1+" },
      { id: "wilderness", name: "竹影荒郊", desc: "山贼与恶狼出没", lv: "LV.1+" },
      { id: "canyon", name: "黑风峡谷", desc: "黑风寨盘踞，铁面判官镇守", lv: "LV.4+" },
      { id: "capital", name: "天工城", desc: "百工汇聚，武林中枢", lv: "安全区" },
      { id: "temple", name: "幽冥古刹", desc: "枯荣禅师坐化之地", lv: "LV.8+" },
    ];
    const rows = maps.map((m) => {
      // 主城永远对车马开放；其余需亲自抵达一次
      const open = m.id === "capital" || (s.discoveredMaps ?? []).includes(m.id);
      const here = s.scene === m.id;
      return `<div class="forge-wpn">
        <div style="flex:1">
          <div class="nm">${m.name}<span style="font-size:11px;color:#8b8375;margin-left:8px">${m.lv}</span></div>
          <div style="font-size:11px;color:#6a6459">${m.desc}</div>
        </div>
        ${here
          ? `<span class="cost">所在</span>`
          : open
            ? `<button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" data-go="${m.id}">出发</button>`
            : `<span class="cost">未探明</span>`}
      </div>`;
    }).join("");

    this.travelEl.innerHTML = `
      <h2>江 湖 舆 图 <small>Esc 关闭 · 车马免费</small></h2>
      <div class="mat-row">
        <span>已探明 <b>${s.discoveredMaps.length}</b> / 5</span>
        <span style="margin-left:auto;opacity:.7">步行仍可从原路进出</span>
      </div>
      ${rows}
      <div class="hintline">未探明的地点需亲自抵达一次才能解锁车马</div>`;

    this.travelEl.querySelectorAll<HTMLButtonElement>("[data-go]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.go as SceneId;
        this.closeAll();
        void this.game.travelTo(id);
      });
    });
  }

  /* ================= 主城导览 ================= */
  openMap() {
    const s = rpgStore.getState();
    const p = this.game.player.pos;
    const marks: { name: string; x: number; z: number; note: string }[] = s.scene === "capital"
      ? [
          { name: "天工锻造阁 · 欧冶子", x: -36, z: 40, note: "强化 / 重铸" },
          { name: "行脚货郎", x: -18, z: 22, note: "药与玄铁" },
          { name: "悦来酒楼 · 掌柜", x: 32, z: 38, note: "回满 · 设回城" },
          { name: "龙门镖局 · 总镖头", x: 48, z: 64, note: "悬赏" },
          { name: "文渊藏经阁 · 隐士", x: -38, z: -30, note: "洗髓易筋" },
          { name: "回春堂 · 郎中", x: -22, z: -46, note: "丹药增益" },
          { name: "正气武馆 · 总教头", x: 45, z: -36, note: "切磋 / 教学" },
          { name: "演武场 · 试炼木桩", x: 52, z: -22, note: "破韧 / 击飞" },
          { name: "江湖驿站 · 车夫", x: 4.6, z: -53, note: "舆图传送" },
          { name: "中央广场 · 青铜大鼎", x: 0, z: 0, note: "城中地标" },
        ]
      : [
          { name: "青溪村 · 铁匠", x: 10, z: -7, note: "强化 / 重铸" },
          { name: "青溪村 · 告示牌", x: 4.4, z: 6.4, note: "悬赏" },
          { name: "村口 · 荒郊界碑", x: 1.9, z: -16, note: "出村" },
          { name: "荒郊 · 古栈道", x: -22, z: -17, note: "去峡谷" },
          { name: "峡谷 · 祭坛", x: 0, z: -24, note: "铁面判官" },
          { name: "天工城 · 驿站", x: 0, z: -57, note: "舆图传送" },
        ];

    const rows = marks
      .map((m) => {
        const dx = m.x - p.x, dz = m.z - p.z;
        const d = Math.hypot(dx, dz);
        // 屏幕方向：+Z 向下，+X 向右
        const ang = Math.atan2(dx, -dz);
        const arrows = ["↑", "↗", "→", "↘", "↓", "↙", "←", "↖"];
        const idx = Math.round((ang / (Math.PI / 2)) * 2 + 8) % 8;
        return `<div class="forge-wpn">
          <div style="flex:1">
            <div class="nm">${m.name}</div>
            <div style="font-size:11px;color:#6a6459">${m.note}　(${m.x}, ${m.z})</div>
          </div>
          <div class="cost" style="font-size:15px;color:#8a6a3a">${arrows[idx]} ${Math.round(d)}m</div>
        </div>`;
      })
      .join("");

    this.mapEl.innerHTML = `
      <h2>城 中 导 览 <small>M 关闭</small></h2>
      <div class="mat-row">
        <span>${sceneName(s.scene)}</span>
        <span style="margin-left:auto;opacity:.7">箭头为屏幕方向</span>
      </div>
      ${rows}
      <div class="hintline">主城布局：北为驿站与武林盟牌坊，南为朱雀门，四坊分居四方</div>`;
    this.open(this.mapEl);
  }

  /* ================= 天工城 NPC ================= */
  talkMaster() {
    this.dialogue("神匠 · 欧冶子", "炉火未熄，兵刃待淬。<br>强化与词缀重铸，皆可交予老朽。", [
      { label: "打开锻造台", primary: true, onClick: () => this.openForge() },
      { label: "打听天工城", onClick: () => this.dialogue("神匠 · 欧冶子", "此城依八卦而建，四方坊市各司其职。<br>北面牌坊后便是驿站，车马可通各境。", [{ label: "受教" }]) },
    ]);
  }

  talkPeddler() {
    this.dialogue("行脚货郎", "客官，金创药、回气散、玄铁石，都是走江湖的硬通货。", [
      { label: "看看货", primary: true, onClick: () => this.openShop("peddler") },
      { label: "不必" },
    ]);
  }

  talkDoctor() {
    this.dialogue("回春堂 · 郎中", "猛虎丹壮气血，金刚丹固筋骨，灵犀丹开灵台。<br>一丹可撑三百息。", [
      { label: "抓药", primary: true, onClick: () => this.openShop("doctor") },
      { label: "告辞" },
    ]);
  }

  talkInnkeeper() {
    const cost = 20;
    this.dialogue("悦来酒楼 · 掌柜", `二十铜钱，热汤热饭，气血真气尽复。<br>另可将回城点设在天工城。`, [
      {
        label: `歇脚（${cost} 铜钱）`,
        primary: true,
        onClick: () => {
          const s = rpgStore.getState();
          if (s.copper < cost) {
            this.game.toast("铜钱不足");
            return;
          }
          const p = this.game.player;
          rpgStore.setState({ copper: s.copper - cost, homePoint: "capital" });
          p.hp = p.maxHp;
          p.qi = p.maxQi;
          this.game.audio.pickup(2);
          this.game.effects.spark(p.pos.clone().setY(1.2), 16, 0x9fe8ff, 6, 0.9);
          this.game.toast("气血真气已复 · 回城点设为天工城");
          this.closeAll();
          this.game.autosave();
        },
      },
      { label: "只是路过" },
    ]);
  }

  talkEscort() {
    this.dialogue("龙门总镖头", "镖行天下，也管不平事。<br>悬赏榜上有的是硬骨头，接了便去办。", [
      { label: "看悬赏榜", primary: true, onClick: () => this.openBounty() },
      { label: "问问幽冥古刹", onClick: () => this.dialogue("龙门总镖头", "古刹在峡谷更深处，枯荣禅师坐化于此。<br>他半血之后会起梵文护罩，音波难躲——记得用轻功。", [{ label: "记下了" }]) },
    ]);
  }

  talkSage() {
    const s = rpgStore.getState();
    const cost = 200 + s.level * 20;
    this.dialogue("藏经阁 · 隐士", `洗髓易筋可散尽四维与心法，重归白纸。<br>需 ${cost} 铜钱。`, [
      {
        label: `洗髓（${cost} 铜钱）`,
        primary: true,
        onClick: () => {
          const cur = rpgStore.getState();
          if (cur.copper < cost) {
            this.game.toast("铜钱不足");
            return;
          }
          const attr = cur.str + cur.vit + cur.end + cur.agi;
          const insight = spentInsight(cur);
          rpgStore.setState({
            copper: cur.copper - cost,
            str: 0, vit: 0, end: 0, agi: 0,
            attrPoints: cur.attrPoints + attr,
            unlockedXinfa: {},
            insightPoints: cur.insightPoints + insight,
          });
          this.game.player.refreshStats();
          this.game.player.hp = this.game.player.maxHp;
          this.game.player.qi = this.game.player.maxQi;
          this.game.toast(`洗髓完成 · 返还 ${attr} 属性点 / ${insight} 悟性`);
          this.closeAll();
          this.game.autosave();
        },
      },
      { label: "再想想" },
    ]);
  }

  talkCoach() {
    this.dialogue("武馆总教头", "连携要诀：换兵开窗，窗内出手，方能顺势 / 破防 / 凌空。<br>要不要下场切磋？", [
      {
        label: "切磋一场",
        primary: true,
        onClick: () => {
          const p = this.game.player;
          const at = p.pos.clone().addScaledVector(p.dir, 5.5);
          this.closeAll();
          const e = this.game.enemies.spawn("monk", at, Math.max(8, rpgStore.getState().level), "arena");
          if (e) {
            e.hp = e.maxHp = 240;
            e.aggro = true;
            e.aggroT = 999;
            e.home.copy(at);
            this.game.toast("切磋开始 · 点到为止");
            this.game.ui.banner("切 磋", 1.2);
          }
        },
      },
      {
        label: "连携教学",
        onClick: () => this.dialogue("武馆总教头",
          "① Tab / 数字键换兵，0.45 秒内出手触发连携。<br>② 目标浮空 → 凌空追击；眩晕/破韧 → 破防追击；无状态 → 顺势切招。<br>③ 连携叠「势」，最多三层，越打越痛。<br>④ 重甲铁木桩练破韧，轻身浮空桩练击飞。",
          [{ label: "受教" }]),
      },
    ]);
  }

  talkCarter() {
    this.dialogue("驿站车夫", "车马已备，客官要去何处？<br>已探明的地界，分文不取。", [
      { label: "展开舆图", primary: true, onClick: () => this.openTravel() },
      { label: "暂不出行" },
    ]);
  }

  talkArena() {
    this.dialogue("演武场", "三具试炼木桩：<br>普通桩 —— 测常规输出<br>重甲铁木桩 —— 高韧性，测破韧与眩晕<br>轻身浮空桩 —— 受击即飞，测凌空追击", [
      { label: "开始试招" },
    ]);
  }



  /* ================= 武学套路 ================= */
  openArts(school?: SchoolId) {
    const s = rpgStore.getState();
    const slot = (this.game.player?.activeSlot ?? 0) as Slot;
    const active = artForSlot(slot, this.game.weaponId);
    const fallbackTab: SchoolId = s.schoolId !== "none" ? (s.schoolId as SchoolId) : (active?.schoolId ?? "none");
    this.artsSchool = school ?? fallbackTab;
    if (school) this.artsMode = "arts";
    this.renderArts();
    this.open(this.artsEl);
  }

  /** 重数进度点 */
  private artLvPips(lv: number): string {
    return `<span class="lv-pips">${Array.from({ length: ART_LEVEL_MAX }, (_, i) => `<i class="${i < lv ? "on" : ""}"></i>`).join("")}</span>`;
  }

  /** 某套路当前重数的效果摘要（伤害 / 冷却 / 里程碑） */
  private artLevelSummary(lv: number): string {
    const parts = [
      `伤害 +${Math.round((artDmgMul(lv) - 1) * 100)}%`,
      `冷却 -${Math.round((1 - artCdMul(lv)) * 100)}%`,
    ];
    if (lv >= 3) parts.push(`真气 -${Math.round((1 - artQiMul(lv)) * 100)}%`);
    if (lv >= 6) parts.push(`状态 / 削韧 +${Math.round((artStatusMul(lv) - 1) * 100)}%`);
    if (lv >= 9) parts.push(`暴击 +${Math.round(artCritBonus(lv) * 100)}%`);
    return parts.join(" · ");
  }

  private artCardHtml(art: MartialArtSet, slot: Slot): string {
    const s = rpgStore.getState();
    const learned = (s.learnedArts ?? []).includes(art.id);
    const playable = art.playable !== false && art.skills.length > 0;
    const curArt = artForSlot(slot, this.game.weaponId);
    const isCurrent = curArt?.id === art.id;
    const boundHere = boundArtId(slot) === art.id;
    const otherHand = slot === 0 ? "副手" : "主手";
    const hand = slot === 0 ? "主手" : "副手";
    const tierName = TIER_NAME[art.tier] ?? art.tier;
    const lv = artLevelOf(art.id);
    const cult = Math.floor(s.cultivationExp ?? 0);

    const skills = art.skills.map((m) => {
      const hk = moveHotkey(art, m);
      const kindCls = m.kind === "ultimate" ? "ult" : m.kind === "basic" ? "basic" : "active";
      const total = (m.hits ?? 1) > 1 ? ` ×${m.hits} 段` : "";
      const head = m.mult > 0 ? `倍率 ${Number(m.mult.toFixed(2))}${total}` : "辅助";
      return `<div class="art-move ${kindCls}">
        <span class="mk">${hk}</span>
        <span class="mn">${m.name}</span>
        <span class="mc">${head} · 冷却 ${m.cd}s · 真气 ${m.qi}</span>
        <span class="md">${m.desc}</span>
      </div>`;
    }).join("");

    let stateTag = "";
    if (playable) {
      stateTag = learned
        ? `<span class="art-state on">已习得</span><span class="art-lv">第 ${lv}/${ART_LEVEL_MAX} 重</span>`
        : `<span class="art-state">未习得</span>`;
    } else stateTag = `<span class="art-state lock">预留 · 后续批次实装</span>`;

    let hint = "";
    let lvBox = "";
    let upBtn = "";
    if (!playable) {
      hint = art.hint ?? "招式将在后续批次实装";
    } else if (!learned) {
      if (art.tier === "ancient") {
        const st = scrollState(art.id);
        hint = `${art.hint ?? "集齐残卷可习得"}（残卷 ${st.count}/${st.need}）`;
      } else {
        hint = art.hint ?? "";
      }
    } else {
      const cost = artUpgradeCost(lv);
      const cur = this.artLevelSummary(lv);
      let next = "";
      if (cost) {
        const milestone = lv + 1 === 3 ? " · 解锁【真气消耗 -15%】"
          : lv + 1 === 6 ? " · 解锁【状态持续 / 削韧 +20%】"
            : lv + 1 === 9 ? " · 解锁【大圆满：暴击率 +10%】" : "";
        next = `下一重（第 ${lv + 1} 重）：${this.artLevelSummary(lv + 1)}${milestone}`;
      }
      const lackCult = cost ? cost.cultivation - cult : 0;
      const lackCopper = cost ? cost.copper - s.copper : 0;
      const afford = Boolean(cost && lackCult <= 0 && lackCopper <= 0);
      hint = cost
        ? (afford ? "" : lackCult > 0
          ? `修为不足：升重需 ${cost.cultivation} 修为，当前 ${cult}（还差 ${lackCult}）`
          : `铜钱不足：升重需 ${cost.copper} 铜钱，当前 ${s.copper}`)
        : "已至第 9 重 · 大圆满";
      lvBox = `<div class="art-level">
        <div class="art-lv-row">${this.artLvPips(lv)}<span class="art-lv-cur">当前：${cur}</span></div>
        ${next ? `<div class="art-lv-next">${next}</div>` : ""}
      </div>`;
      upBtn = `<button class="art-up" data-art-up="${art.id}" ${afford ? "" : "disabled"}>${cost ? `修炼升重（修为 ${cost.cultivation} · 铜钱 ${cost.copper}）` : "已至大圆满"}</button>`;
    }

    let actions = "";
    if (playable && learned) {
      actions = `<div class="art-btns">
        <button class="art-equip ${isCurrent ? "on" : ""}" data-art="${art.id}" data-bind="cur">${isCurrent ? "当前生效中" : `设为当前${hand}`}</button>
        <button class="art-mini ${boundHere && !isCurrent ? "on" : ""}" data-art="${art.id}" data-bind="other">绑到${otherHand}</button>
        ${upBtn}
      </div>`;
    } else if (playable) {
      actions = `<div class="art-btns"><span class="art-locked">未习得</span></div>`;
    } else {
      actions = `<div class="art-btns"><span class="art-locked">未开放</span></div>`;
    }

    return `<div class="art-card ${isCurrent ? "equipped usable" : ""} ${!playable ? "reserved" : ""}">
      <div class="art-top">
        <div>
          <div class="art-name">《${art.name}》<span class="tier ${art.tier}">${tierName}</span><span class="art-weapon">${weaponNames(art)}</span>${stateTag}</div>
          <div class="art-motto">${art.motto}${playable ? ` · 共 ${art.skills.length} 招` : ""}</div>
          ${hint ? `<div class="art-hint">${hint}</div>` : ""}
          ${lvBox}
        </div>
        ${actions}
      </div>
      ${playable ? `<div class="art-moves">${skills}</div>` : ""}
    </div>`;
  }

  /* ---------------- 内功心法卡片 ---------------- */
  private internalCardHtml(x: InternalArtDef, cult: number, activeId: string): string {
    const s = rpgStore.getState();
    const learned = internalLayer(s, x.id) > 0;
    const layer = learned ? internalLayer(s, x.id) : 0;
    const active = activeId === x.id;
    const cost = learned ? internalUpgradeCost(layer) : null;
    const lack = cost !== null ? cost - cult : 0;
    const afford = learned && cost !== null && lack <= 0;
    const schoolName = x.schoolId === "none" ? "通用" : (SCHOOL_NAME[x.schoolId] ?? x.schoolId);
    const bonus = internalBonusLines(x, layer).join("　");
    const hint = learned
      ? (cost !== null
        ? `下一层：第 ${layer + 1} 层需修为 ${cost}${lack > 0 ? `（修为不足，还差 ${lack}）` : ""}`
        : `已修至第 ${INTERNAL_MAX} 层 · 圆满`)
      : x.source;
    return `<div class="art-card internal-card ${active ? "equipped usable" : ""} ${learned ? "" : "reserved"}">
      <div class="art-top">
        <div>
          <div class="art-name">《${x.name}》<span class="tier ${x.schoolId === "none" ? "basic" : "advanced"}">${schoolName}</span>
            ${learned ? `<span class="art-state on">已习得</span><span class="art-lv">第 ${layer}/${INTERNAL_MAX} 层</span>` : `<span class="art-state">未习得</span>`}
            ${active ? `<span class="art-state on">运行中</span>` : ""}</div>
          <div class="art-motto">${x.motto}</div>
          <div class="art-bonus">常驻：${bonus}</div>
          <div class="art-passive">被动：${x.passive}</div>
          <div class="art-hint">${hint}</div>
          ${learned ? this.artLvPips(layer) : ""}
        </div>
        <div class="art-btns">
          ${learned
            ? `<button class="art-equip ${active ? "on" : ""}" data-internal-run="${x.id}" ${active ? "disabled" : ""}>${active ? "运行中" : "运行此内功"}</button>
               <button class="art-up" data-internal-up="${x.id}" ${afford ? "" : "disabled"}>${cost === null ? "已圆满" : `修炼提升（修为 ${cost}）`}</button>`
            : `<span class="art-locked">${x.schoolId === "none" ? "初始赠送" : `拜入${schoolName}习得`}</span>`}
        </div>
      </div>
    </div>`;
  }

  private internalListHtml(): string {
    const s = rpgStore.getState();
    const ia = activeInternal(s);
    const cult = Math.floor(s.cultivationExp ?? 0);
    const cards = INTERNAL_ARTS.map((x) => this.internalCardHtml(x, cult, ia?.def.id ?? "")).join("");
    return `
      <div class="arts-status">当前运行 <b>《${ia?.def.name ?? "无"}》</b>${ia ? ` · 第 ${ia.layer}/${INTERNAL_MAX} 层` : ""}　修为 <b>${cult}</b></div>
      <div class="arts-list">${cards}</div>`;
  }

  private bindInternalEvents() {
    this.artsEl.querySelectorAll<HTMLButtonElement>("[data-internal-run]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const res = activateInternalArt(btn.dataset.internalRun!);
        if (!res.ok) {
          this.game.toast(res.reason ?? "无法运行内功");
          return;
        }
        const def = INTERNAL_ARTS.find((x) => x.id === res.id);
        this.game.player.refreshStats();
        this.game.audio.pickup(3);
        this.game.toast(`运行内功 · 《${def?.name}》第 ${res.layer} 层`);
        this.game.effects.ring(this.game.player.pos, 0.4, 2.4, def?.color ?? 0xffd166, 0.6);
        this.renderArts();
        this.syncHud();
        this.game.autosave();
      });
    });
    this.artsEl.querySelectorAll<HTMLButtonElement>("[data-internal-up]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.internalUp!;
        const res = upgradeInternalArt(id);
        if (!res.ok) {
          this.game.toast(res.reason ?? "修炼失败");
          this.renderArts();
          return;
        }
        const def = INTERNAL_ARTS.find((x) => x.id === id);
        this.game.player.refreshStats();
        this.game.audio.pickup(4);
        this.game.toast(`内功精进 · 《${def?.name}》第 ${res.layer}/${INTERNAL_MAX} 层`);
        this.game.effects.ring(this.game.player.pos, 0.5, 3.0, def?.color ?? 0xffd166, 0.8);
        this.renderArts();
        this.syncHud();
        this.game.autosave();
      });
    });
  }

  renderArts() {
    const s = rpgStore.getState();
    const slot = (this.game.player?.activeSlot ?? 0) as Slot;
    const hand = slot === 0 ? "主手" : "副手";
    const weaponId = this.game.weaponId;
    const weaponKind = WEAPONS[weaponId]?.kind ?? "";
    const curArt = artForSlot(slot, weaponId);
    const sc = schoolDef(s.schoolId);

    const modeHtml = `<div class="art-modes">
      <button class="art-mode ${this.artsMode === "arts" ? "on" : ""}" data-mode="arts">武学套路</button>
      <button class="art-mode ${this.artsMode === "internal" ? "on" : ""}" data-mode="internal">内功心法</button>
    </div>`;

    let body = "";
    let foot = "";
    if (this.artsMode === "internal") {
      body = this.internalListHtml();
      foot = `<div class="hintline">内功同时只能运行 1 套：常驻加成随层数成长，被动效果立即生效；拜入八大门派可习得本门内功（判师后已学内功保留），晋升内功消耗修为。修为来源：击杀（敌人经验 60%）、任务 / 悬赏 / 奇遇、木桩练功。</div>`;
    } else {
      const tabs: { id: SchoolId; name: string; motto: string }[] = [
        { id: "none", name: "散人", motto: "无门派 / 古谱" },
        ...SCHOOLS.map((x) => ({ id: x.id as SchoolId, name: x.name, motto: x.motto })),
      ];
      const tabHtml = tabs.map((sc2) => `
        <button class="art-tab ${sc2.id === this.artsSchool ? "on" : ""}" data-school="${sc2.id}">
          ${sc2.name}<span>${sc2.motto}</span>
        </button>`).join("");

      const cards = artsOfSchool(this.artsSchool).map((art) => this.artCardHtml(art, slot)).join("");
      const schoolMeta = schoolDef(this.artsSchool);
      const schoolNote = schoolMeta
        ? `${SCHOOL_NAME[schoolMeta.id]}：入门《${schoolMeta.starterArtIds.map((id) => ART_BY_ID[id]?.name).join("》《")}》；镇派《${ART_BY_ID[schoolMeta.supremeArtId ?? ""]?.name ?? "—"}》${ART_BY_ID[schoolMeta.supremeArtId ?? ""]?.playable === false ? "（预留）" : `（声望 ${schoolMeta.repThreshold} 解锁）`}。在青溪村 / 天工城寻门派接引人拜师或判师。`
        : "散人无门无派，凭《江湖粗浅功》行走江湖；古谱武学需集齐残卷（野外奇遇 / 黑风寨主 / 枯荣禅师）。";

      const status = `当前${hand}「${weaponKind}」· 生效 <b>《${curArt?.name ?? "无"}》</b>` +
        (sc ? `　门派 <b>${sc.name}</b> · 声望 ${s.schoolReputation}/${sc.repThreshold}` : "　无门派散人") +
        `　修为 <b>${Math.floor(s.cultivationExp ?? 0)}</b>`;

      body = `
        <div class="art-tabs">${tabHtml}</div>
        <div class="arts-status">${status}</div>
        <div class="arts-schoolnote">${schoolNote}</div>
        <div class="arts-list">${cards || `<div class="art-empty">此门派暂无收录套路</div>`}</div>`;
      foot = `<div class="hintline">LMB 基础招 · RMB 收尾/镇派大招 · Q / E / G / X / Z / V 为中间招式；主副手各绑一套，兵器不符时自动回落《江湖粗浅功》。升重（1~9 重）：伤害 +8%/重 · 冷却 -2%/重（最多 -16%）· 3 重真气 -15% · 6 重状态持续与削韧 +20% · 9 重大圆满暴击 +10%。</div>`;
    }

    this.artsEl.innerHTML = `
      <h2>武 学 套 路 <small>K 关闭 · 武学套路 / 内功心法</small></h2>
      ${modeHtml}
      ${body}
      ${foot}`;

    this.artsEl.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.artsMode = btn.dataset.mode as "arts" | "internal";
        this.renderArts();
      });
    });

    if (this.artsMode === "internal") {
      this.bindInternalEvents();
      return;
    }

    this.artsEl.querySelectorAll<HTMLButtonElement>("[data-school]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.artsSchool = btn.dataset.school as SchoolId;
        this.renderArts();
      });
    });
    this.artsEl.querySelectorAll<HTMLButtonElement>("[data-art]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.art as ArtId;
        const targetSlot: Slot = btn.dataset.bind === "cur" ? slot : (slot === 0 ? 1 : 0);
        const res = bindArtToSlot(targetSlot, id);
        const art = ART_BY_ID[id];
        if (!res.ok) {
          this.closeAll();
          this.dialogue("无法启用套路", res.reason ?? "当前兵器无法施展此套路", [
            { label: "知道了", primary: true, onClick: () => this.openArts(this.artsSchool) },
          ]);
          return;
        }
        this.game.audio.pickup(3);
        this.game.toast(`已绑定${targetSlot === 0 ? "主手" : "副手"} · 《${art.name}》`);
        this.game.effects.ring(this.game.player.pos, 0.4, 2.4, art.color, 0.6);
        this.renderArts();
        this.game.ui.syncArtBar?.();
        this.game.autosave();
      });
    });
    this.artsEl.querySelectorAll<HTMLButtonElement>("[data-art-up]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.artUp as ArtId;
        const res = artLevelUp(id);
        const art = ART_BY_ID[id];
        if (!res.ok) {
          this.game.toast(res.reason ?? "升重失败");
          this.renderArts();
          return;
        }
        this.game.audio.pickup(4);
        this.game.toast(`武学精进 ·《${art?.name}》第 ${res.level}/${ART_LEVEL_MAX} 重`);
        this.game.effects.ring(this.game.player.pos, 0.5, 2.8, art?.color ?? 0xffd166, 0.8);
        this.renderArts();
        this.syncHud();
        this.game.autosave();
      });
    });
  }

  /* ================= 门派接引人：拜师 / 判师 ================= */
  talkRecruiter() {
    const s = rpgStore.getState();
    const cur = schoolDef(s.schoolId);
    if (!cur) {
      this.dialogue(
        "门派接引人",
        "江湖八大门派皆在此收徒。<br>拜入师门可习得本门代表武学、累积门派声望；声望达标后自动领悟镇派绝学。<br>少侠欲入何门？",
        [
          ...SCHOOLS.map((sc) => ({
            label: `${sc.name} · ${sc.motto}`,
            onClick: () => this.confirmJoin(sc.id),
          })),
          { label: "再考虑一下" },
        ]
      );
      return;
    }
    const sup = cur.supremeArtId ? ART_BY_ID[cur.supremeArtId] : null;
    this.dialogue(
      "门派接引人",
      `少侠现为 <b>${SCHOOL_NAME[cur.id]}</b> 弟子，门派声望 <b>${s.schoolReputation} / ${cur.repThreshold}</b>。<br>` +
        (sup
          ? (sup.playable === false
              ? `镇派《${sup.name}》尚在整理，后续批次开放。`
              : `声望达标可自动领悟镇派武学《${sup.name}》；完成江湖悬赏、击杀精英与首领均可累积声望。`)
          : ""),
      [
        { label: "改投他派（判师）", primary: true, onClick: () => this.confirmBetray(true) },
        { label: `判师归隐（${BETRAY_COST} 铜钱）`, onClick: () => this.confirmBetray(false) },
        { label: "查看本门武学", onClick: () => { this.closeAll(); this.openArts(cur.id as SchoolId); } },
        { label: "告辞" },
      ]
    );
  }

  private confirmJoin(schoolId: string) {
    const def = schoolDef(schoolId);
    if (!def) return;
    const starter = def.starterArtIds
      .map((id) => ART_BY_ID[id])
      .filter(Boolean)
      .map((a) => `《${a!.name}》（${weaponNames(a!)}）`)
      .join("、");
    const sup = def.supremeArtId ? ART_BY_ID[def.supremeArtId] : null;
    const internalDef = INTERNAL_ARTS.find((x) => x.id === schoolInternalArtId(schoolId));
    this.dialogue(
      `拜入 · ${def.name}`,
      `${def.name}：${def.motto}。<br>入门武学：${starter}<br>` +
        (sup ? `镇派武学：${sup.playable === false ? `《${sup.name}》（预留，后续开放）` : `《${sup.name}》（声望 ${def.repThreshold} 自动领悟）`}` : "") +
        (internalDef ? `<br>门派内功：《${internalDef.name}》（拜师即传授，可在 K 面板内功页签运行 / 修炼）` : "") +
        `<br>是否拜师？`,
      [
        {
          label: `拜入${def.name}`,
          primary: true,
          onClick: () => {
            const res = joinSchool(schoolId);
            if (!res.ok) {
              this.game.toast(res.reason ?? "拜师失败");
              return;
            }
            const learnedIds = res.learned ?? [];
            const names = learnedIds.map((id) => `《${ART_BY_ID[id]?.name ?? id}》`).join("、");
            this.game.audio.pickup(4);
            this.game.ui.banner(`拜 入 · ${def.name}`, 1.8);
            this.game.effects.ring(this.game.player.pos, 0.5, 3.2, def.color, 0.9);
            this.game.effects.spark(this.game.player.pos.clone().setY(1.3), 22, def.color, 7, 0.9, 1.3);
            let extra = "";
            if (learnedIds.length && !(res.bound ?? []).length) {
              const need = weaponNames(ART_BY_ID[learnedIds[0]]);
              extra = `（需持${need}施展，可在行囊换兵）`;
            }
            const internalName = res.internal ? INTERNAL_ARTS.find((x) => x.id === res.internal)?.name : null;
            this.game.toast(`拜入${def.name} · 习得${names || "本门武学"}${extra}${internalName ? ` · 内功《${internalName}》` : ""}（按 K 查看套路 / 内功）`);
            this.game.ui.syncArtBar?.();
            this.panelsSyncNow();
          },
        },
        { label: "改日再来" },
      ]
    );
  }

  private confirmBetray(directSwitch: boolean) {
    const s = rpgStore.getState();
    const cur = schoolDef(s.schoolId);
    if (!cur) return;
    if (s.copper < BETRAY_COST) {
      this.dialogue(
        "门派接引人",
        `判师需向师门缴纳 <b>${BETRAY_COST}</b> 铜钱安家费，少侠当前仅有 <b>${s.copper}</b> 铜钱。<br>去接几单悬赏再来吧。`,
        [{ label: "知道了", primary: true }]
      );
      return;
    }
    const supreme = s.learnedArts.filter((id) => ART_BY_ID[id]?.tier === "supreme");
    const supNames = supreme.map((id) => `《${ART_BY_ID[id]?.name ?? id}》`).join("、");
    this.dialogue(
      "判师",
      `脱离 <b>${cur.name}</b> 需缴纳 <b>${BETRAY_COST}</b> 铜钱安家费：<br>` +
        `· 门派声望清零；基础 / 进阶 / 古谱武学保留；<br>` +
        `· 镇派武学将被师门收回${supNames ? `（${supNames}）` : ""}，重归师门或他派需重新累积声望；<br>· 已学会的内功予以保留。` +
        (directSwitch ? "<br>判师后可直接改投他派。" : "") +
        `<br>确认判师？`,
      [
        {
          label: directSwitch ? "判师并改投他派" : "确认判师",
          primary: true,
          onClick: () => {
            const res = leaveSchool();
            if (!res.ok) {
              this.game.toast(res.reason ?? "判师失败");
              return;
            }
            const revoked = res.revoked.map((id) => `《${ART_BY_ID[id]?.name ?? id}》`).join("、");
            this.game.audio.pickup(1);
            this.game.toast(
              `已判师脱离${cur.name}（-${res.cost} 铜钱）` + (revoked ? ` · 收回镇派${revoked}` : " · 已学武学保留")
            );
            this.game.ui.syncArtBar?.();
            this.panelsSyncNow();
            if (directSwitch) this.talkRecruiter();
          },
        },
        { label: "再想想" },
      ]
    );
  }

  /** 声望/门派变化后强制刷新 HUD */
  private panelsSyncNow() {
    this.lastHud = "";
    this.syncHud();
  }

  talkTempleGate() {
    this.dialogue("幽冥古刹 · 山门", "匾额只剩半个「刹」字，石阶上落满纸灰。<br>此处已非活人地界。", [
      { label: "回黑风峡谷", primary: true, onClick: () => { this.closeAll(); void this.game.travelTo("canyon"); } },
      { label: "继续深入" },
    ]);
  }

  confirmToTemple() {
    this.dialogue("幽冥古刹 · 山门", "山门之后阴气森森，武僧执棍、妖道布阵，深处更有枯荣禅师坐化。<br>建议 LV.8 以上再入，是否踏入？", [
      { label: "入古刹", primary: true, onClick: () => { this.closeAll(); void this.game.travelTo("temple"); } },
      { label: "再作准备" },
    ]);
  }

}
