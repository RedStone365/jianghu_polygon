import * as THREE from "three";
import type { Game } from "../core/game";
import { RARITY, WEAPONS, type WeaponId } from "../core/palette";
import { addToInventory, equipItem, gameStore, itemCrit, itemDps, removeFromInventory, type WeaponItem } from "../core/items";
import { rpgStore } from "../core/rpg";
import { artCdLeft, artForWeapon, equippedArtDef } from "../core/arts";
import { SCHOOL_NAME, activeMoves, basicMove, moveHotkey, ultimateMove, type ArtDef } from "../core/SchoolsAndArtsConfig";

const ICONS: Record<WeaponId, string> = {
  greatsword: `<path d="M12 2.5l2.2 3.4v10.4H9.8V5.9z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6.6 16.3h10.8M10.4 18.2h3.2M12 18.2v3.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>`,
  sword: `<path d="M12 3l1.6 2.6v9.1h-3.2V5.6z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M7.5 15.6l4.5-1.4 4.5 1.4M12 16v4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>`,
  odachi: `<path d="M7.4 20.6c-1.6-4.6-.4-10 3.4-14.6C12.6 4 14.8 3 17.4 2.4c-1.2 2.6-2 5.4-3.4 7.8-1.8 3.2-3.8 6-6.6 10.4z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 20.4l-2.2 1.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
  katana: `<path d="M8.6 19.8c-.8-4 2.2-9.2 8.8-13.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M7.6 15.4h5.2" stroke="currentColor" stroke-width="1.4"/><path d="M9.4 16v4.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
  spear: `<path d="M12 21V7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M12 2.2l2.2 4.6h-4.4z" fill="currentColor"/><path d="M9.4 7.4c1 1.4 4.2 1.4 5.2 0" stroke="currentColor" stroke-width="1.4"/>`,
  bow: `<path d="M8 3c5 2.6 5 15.4 0 18" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 3l7.4 9-7.4 9" fill="none" stroke="currentColor" stroke-width="1"/><path d="M4.6 12h6.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>`,
  claw: `<circle cx="12" cy="9" r="2.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M9.4 10.4L7 15.4M12 11.6V16.6M14.6 10.4l2.4 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>`,
  shuriken: `<path d="M12 2.2l2.4 7.4 7.4 2.4-7.4 2.4L12 21.8 9.6 14.4 2.2 12l7.4-2.4z" fill="none" stroke="currentColor" stroke-width="1.4"/>`,
  knuckles: `<path d="M7.4 14.6a4.8 4.8 0 019.2 0" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M7.6 14.4l-.6-3M10.7 13.2V9.8M13.6 13.2V9.8M16.6 14.4l.6-3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>`,
  dagger: `<path d="M12 3.2l1.5 2.6v7.6h-3V5.8z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8.6 13.4h6.8M12 14v6.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>`,
};

const SKILL_ICONS = {
  basic: `<path d="M5 19L19 5M15 4l5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
  ult: `<path d="M12 2.5l2 6.2 6.5 2-6.5 2-2 6.2-2-6.2-6.5-2 6.5-2z" fill="none" stroke="currentColor" stroke-width="1.6"/>`,
  dash: `<path d="M4 8h9M2.5 12h10M5 16h8.5M16 4.5l5 7.5-5 7.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
  swap: `<path d="M4 8.5h12l-3-3M20 15.5H8l3 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
  xinfa: `<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 4v4M12 16v4M4 12h4M16 12h4" stroke="currentColor" stroke-width="1.4"/><circle cx="12" cy="12" r="2" fill="currentColor"/>`,
  art: `<path d="M4.5 16.5C8 8.5 13.5 6 20 4.8c-2.6 6-6.4 10-13.2 12.2z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M4.5 16.5c2.4 1.6 4.6 2.2 6.6 2.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>`,
};

const RARITY_CLASS = ["r0", "r1", "r2", "r3", "r4"];

export class WuxiaUI {
  game: Game;
  hintEl: HTMLElement;
  private hpFill: HTMLElement;
  private qiFill: HTMLElement;
  private rageFill: HTMLElement;
  private rageText: HTMLElement;
  private rageBar: HTMLElement;
  private hpText: HTMLElement;
  private qiText: HTMLElement;
  private bannerEl: HTMLElement;
  private toastsEl: HTMLElement;
  private floatersEl: HTMLElement;
  inventoryEl: HTMLElement;
  private weaponSlotsEl: HTMLElement;
  private skillSlotsEl: HTMLElement;
  private hud: HTMLElement;
  private statusRow: HTMLElement;
  private targetEl: HTMLElement;
  private tbName: HTMLElement;
  private tbHp: HTMLElement;
  private tbPoise: HTMLElement;
  private tbPoiseWrap: HTMLElement;
  private encNote: HTMLElement;
  private encTitle: HTMLElement;
  private encSub: HTMLElement;
  private encMarker: HTMLElement;
  private encTimer = 0;
  private artBadge: HTMLElement;
  private artBarKey = "";
  private unsubRpg: () => void;
  private comboEl: HTMLElement;
  private comboPips: HTMLElement[] = [];
  private comboBarFill: HTMLElement;
  private lastStatusKey = "";
  private bannerTimer = 0;
  private flashSlot: 0 | 1 | -1 = -1;
  private flashUntil = 0;
  private unsub: () => void;
  private floaters: { el: HTMLElement; t: number }[] = [];

  constructor(game: Game) {
    this.game = game;
    const $ = (id: string) => document.getElementById(id)!;
    this.hud = $("hud");
    this.hpFill = $("hp-fill");
    this.qiFill = $("qi-fill");
    this.rageFill = $("rage-fill");
    this.rageText = $("rage-text");
    this.rageBar = this.rageFill?.parentElement ?? this.hud;
    this.hpText = $("hp-text");
    this.qiText = $("qi-text");
    this.bannerEl = $("banner");
    this.toastsEl = $("toasts");
    this.floatersEl = $("floaters");
    this.inventoryEl = $("inventory");
    this.weaponSlotsEl = $("weapon-slots");
    this.skillSlotsEl = $("skill-slots");
    this.hintEl = $("loot-hint");
    this.statusRow = $("status-row");
    this.targetEl = $("target");
    this.tbName = $("tb-name");
    this.tbHp = $("tb-hp-fill");
    this.tbPoise = $("tb-poise-fill");
    this.tbPoiseWrap = document.querySelector("#target .tb-poise") as HTMLElement;
    this.encNote = $("encounter-note");
    this.encTitle = this.encNote.querySelector(".en-title") as HTMLElement;
    this.encSub = this.encNote.querySelector(".en-sub") as HTMLElement;
    this.encMarker = $("encounter-marker");
    this.comboEl = $("combo-hud");
    this.comboPips = Array.from(this.comboEl?.querySelectorAll<HTMLElement>(".combo-pips i") ?? []);
    this.comboBarFill = this.comboEl?.querySelector(".combo-bar b") as HTMLElement;

    this.artBadge = $("art-badge");
    this.unsub = gameStore.subscribe(() => {
      this.renderWeaponSlots();
      if (!this.inventoryEl.classList.contains("hidden")) this.renderInventory();
    });
    this.unsubRpg = rpgStore.subscribe(() => this.syncArtBar());
    this.artBarKey = this.barKey();
    this.renderWeaponSlots();
  }

  destroy() { this.unsub(); this.unsubRpg(); }

  /** 套路相关状态（当前兵器 / 已启用套路 / 已学列表）变化时才重绘武学栏 */
  private barKey() {
    const s = rpgStore.getState();
    return `${this.game.weaponId}|${s.equippedArt ?? ""}|${(s.learnedArts ?? []).join(",")}`;
  }

  /** 面板里启用/卸下套路后调用 */
  syncArtBar() {
    const key = this.barKey();
    if (key === this.artBarKey) return;
    this.artBarKey = key;
    this.renderWeaponSlots();
  }

  /** 武学栏上方：当前生效套路名 */
  private renderArtBadge() {
    if (!this.artBadge) return;
    const active = artForWeapon(this.game.weaponId);
    const eq = equippedArtDef();
    if (active) {
      const hex = `#${active.color.toString(16).padStart(6, "0")}`;
      this.artBadge.classList.remove("hidden");
      this.artBadge.innerHTML = `<i style="background:${hex}"></i>${SCHOOL_NAME[active.school]} · 《${active.name}》<small>T 更换套路</small>`;
    } else if (eq) {
      this.artBadge.classList.remove("hidden");
      this.artBadge.innerHTML = `已启用《${eq.name}》<small>当前兵器不适用</small>`;
    } else {
      this.artBadge.classList.add("hidden");
      this.artBadge.innerHTML = "";
    }
  }

  /** 当前套路在武学栏里的按键（供提示/测试） */
  artSlotKey(art: ArtDef, kind: "basic" | "ultimate" | number): string {
    if (kind === "basic") return "LMB";
    if (kind === "ultimate") return "RMB";
    return moveHotkey(art, activeMoves(art)[kind]);
  }

  /* ---------------- 兵器栏 ---------------- */
  pulseSlot(slot: 0 | 1) {
    this.flashSlot = slot;
    this.flashUntil = performance.now() + 760;
    this.renderWeaponSlots();
  }

  renderWeaponSlots() {
    const st = gameStore.getState();
    const now = performance.now();
    const slots = st.slots.map((it, i) => {
      const active = st.active === i;
      const flash = this.flashSlot === i && now < this.flashUntil ? "flash" : "";
      if (!it) {
        return `<div class="slot ${active ? "active" : ""} ${flash}">
          <span class="key">${i + 1}</span>
          <svg viewBox="0 0 24 24" style="opacity:.25"><path d="M12 4v16M4 12h16" stroke="currentColor" stroke-width="1.4"/></svg>
          <span class="nm">空 槽</span></div>`;
      }
      const rc = `rarity-${it.rarity}`;
      const crit = Math.round(itemCrit(it) * 100);
      const plus = it.plus ? ` +${it.plus}` : "";
      return `<div class="slot ${rc} ${active ? "active" : ""} ${flash}" title="${it.name}${plus}｜暴击 ${crit}%">
        <span class="key">${i + 1}</span>
        <svg viewBox="0 0 24 24" style="color:${RARITY[it.rarity].css}">${ICONS[it.weaponId]}</svg>
        <span class="nm">${it.name.replace("·", "")}${plus}</span></div>`;
    }).join("");
    this.weaponSlotsEl.innerHTML = slots;

    const def = WEAPONS[this.game.weaponId];
    const ultCd = Math.max(0, this.game.ultCd);
    const ultReady = ultCd <= 0;
    const art = artForWeapon(this.game.weaponId);
    this.renderArtBadge();

    if (art) {
      // 套路生效：LMB 基础招 / RMB 收尾大招 / Q E G X Z V 中间招式
      const color = `#${art.color.toString(16).padStart(6, "0")}`;
      const acts = activeMoves(art);
      const list: { key: string; move: typeof art.moves[number]; kind: "basic" | "active" | "ultimate"; icon: string }[] = [
        { key: "LMB", move: basicMove(art), kind: "basic", icon: SKILL_ICONS.basic },
        { key: "RMB", move: ultimateMove(art), kind: "ultimate", icon: SKILL_ICONS.ult },
        ...acts.map((m, i) => ({ key: moveHotkey(art, m), move: m, kind: "active" as const, icon: SKILL_ICONS.art })),
      ];
      const artHtml = list.map((it) => {
        const keyId = `${art.id}:${it.move.id}`;
        const isUlt = it.kind === "ultimate";
        const left = artCdLeft(this.game, keyId);
        const total = it.move.cd || 1;
        return `<div class="slot art-slot ${isUlt ? "ult-slot" : ""} ${it.kind === "basic" ? "active" : ""}"
            data-artmove="${keyId}" data-total="${total}" data-qi="${it.move.qi}">
          <span class="key">${it.key}</span>
          <svg viewBox="0 0 24 24" style="color:${isUlt ? "var(--gold)" : color}">${it.icon}</svg>
          <span class="nm">${it.move.name}</span>
          ${isUlt && left <= 0 ? `<span class="art-qi">${it.move.qi}</span>` : ""}
          <div class="cd" style="transform:scaleY(${Math.min(1, left / total)});display:${left > 0 ? "block" : "none"}"></div>
        </div>`;
      }).join("");
      const tail = [
        { key: "SPC", icon: SKILL_ICONS.dash, name: "轻功", cd: 0 },
        { key: "R", icon: SKILL_ICONS.ult, name: "江湖绝学", cd: this.game.artCd, total: 9 },
        { key: "TAB", icon: SKILL_ICONS.swap, name: "易武", cd: 0 },
      ];
      this.skillSlotsEl.innerHTML = artHtml + tail.map((s2) => `
        <div class="slot">
          <span class="key">${s2.key}</span>
          <svg viewBox="0 0 24 24" style="color:var(--paper)">${s2.icon}</svg>
          <span class="nm">${s2.name}</span>
          ${s2.cd > 0 ? `<div class="cd" data-cd="art" style="transform:scaleY(${Math.min(1, s2.cd / (s2.total || 1))})"></div>` : ""}
        </div>`).join("");
    } else {
      const skills = [
        { key: "LMB", icon: SKILL_ICONS.basic, name: def.basicName, cd: 0 },
        { key: "RMB", icon: SKILL_ICONS.ult, name: def.ultName, cd: ultCd, total: def.cd },
        { key: "SPC", icon: SKILL_ICONS.dash, name: "轻功", cd: 0 },
        { key: "⇧", icon: SKILL_ICONS.dash, name: "掠影步", cd: 0 },
        { key: "R", icon: SKILL_ICONS.ult, name: "江湖绝学", cd: this.game.artCd, total: 9 },
        { key: "TAB", icon: SKILL_ICONS.swap, name: "易武", cd: 0 },
        { key: "K", icon: SKILL_ICONS.xinfa, name: "心法", cd: 0 },
      ];
      this.skillSlotsEl.innerHTML = skills.map((s2) => `
        <div class="slot ${s2.key === "RMB" && ultReady ? "active" : ""}">
          <span class="key">${s2.key}</span>
          <svg viewBox="0 0 24 24" style="color:${s2.key === "RMB" ? "var(--gold)" : "var(--paper)"}">${s2.icon}</svg>
          <span class="nm">${s2.name}</span>
          ${s2.cd > 0 ? `<div class="cd" data-cd="${s2.key === "R" ? "art" : "ult"}" style="transform:scaleY(${Math.min(1, s2.cd / (s2.total || 1))})"></div>` : ""}
        </div>`).join("");
    }
  }

  /** 兵器栏标题上显示当前双兵共鸣 */
  resonanceName(name: string) {
    const el = this.weaponSlotsEl.parentElement?.querySelector(".wb-title") as HTMLElement | null;
    if (el) el.innerHTML = `双兵 · 易武　<b class="resonance-tag">${name}</b>`;
  }

  /* ---------------- 每帧同步 ---------------- */
  update(dt: number) {    const p = this.game.player;
    const hpR = Math.max(0, p.hp / p.maxHp);
    const qiR = Math.max(0, p.qi / p.maxQi);
    this.hpFill.style.transform = `scaleX(${hpR})`;
    this.qiFill.style.transform = `scaleX(${qiR})`;
    this.hpText.textContent = `气血 ${Math.ceil(p.hp)} / ${p.maxHp}`;
    this.qiText.textContent = `真气 ${Math.floor(p.qi)} / ${p.maxQi}`;

    // 战意
    const rage = Math.round(this.game.rage);
    const rageR = Math.max(0, Math.min(1, rage / 100));
    if (this.rageFill) {
      this.rageFill.style.transform = `scaleX(${rageR})`;
      this.rageText.textContent = rage >= 100 ? "战意 满 · R 绝学" : `战意 ${rage} / 100`;
      this.rageBar.classList.toggle("full", rage >= 100);
    }

    // 套路生效时，兵器绝学的冷却不再显示，也不触发重绘
    if (!artForWeapon(this.game.weaponId)) {
      const cdEl = this.skillSlotsEl.querySelector('[data-cd="ult"]') as HTMLElement | null;
      if (cdEl) {
        const def = WEAPONS[this.game.weaponId];
        cdEl.style.transform = `scaleY(${Math.min(1, Math.max(0, this.game.ultCd / def.cd))})`;
      } else if (this.game.ultCd > 0) {
        this.renderWeaponSlots();
      }
    }
    // 套路招式：冷却遮罩 + 真气不足置灰
    this.skillSlotsEl.querySelectorAll<HTMLElement>("[data-artmove]").forEach((el) => {
      const key = el.dataset.artmove!;
      const total = Number(el.dataset.total || 1);
      const left = artCdLeft(this.game, key);
      const bar = el.querySelector<HTMLElement>(".cd");
      if (bar) {
        bar.style.display = left > 0 ? "block" : "none";
        if (left > 0) bar.style.transform = `scaleY(${Math.min(1, Math.max(0, left / total))})`;
      }
      el.classList.toggle("nomana", this.game.player.qi < Number(el.dataset.qi || 0));
    });

    const artEl = this.skillSlotsEl.querySelector('[data-cd="art"]') as HTMLElement | null;
    if (artEl) {
      artEl.style.transform = `scaleY(${Math.min(1, Math.max(0, this.game.artCd / 9))})`;
    } else if (this.game.artCd > 0) {
      this.renderWeaponSlots();
    }

    // 玩家状态小标
    const fx = p.status.fx;
    const tags: string[] = [];
    if (fx.STUN) tags.push(`<span class="st stun">眩 ${fx.STUN.t.toFixed(1)}</span>`);
    if (fx.KNOCKUP) tags.push(`<span class="st up">浮空</span>`);
    if (fx.SLOW) tags.push(`<span class="st slow">缓 ${fx.SLOW.t.toFixed(1)}</span>`);
    if (fx.BLEED) tags.push(`<span class="st bleed">血 ${fx.BLEED.t.toFixed(1)}</span>`);
    if (fx.ARMOR_BREAK) tags.push(`<span class="st break">破甲</span>`);
    if ((p.artGuardT ?? 0) > 0) tags.push(`<span class="st guard">护 ${p.artGuardT.toFixed(1)}</span>`);
    if ((p.artAtkT ?? 0) > 0) tags.push(`<span class="st buff">攻 +${Math.round((p.artAtkMul ?? 0) * 100)}%</span>`);
    const key = tags.join("");
    if (key !== this.lastStatusKey) {
      this.lastStatusKey = key;
      this.statusRow.innerHTML = key;
    } else if (tags.length) {
      // 剩余时间在变，轻量刷新数字
      this.statusRow.innerHTML = key;
    }

    if (this.encTimer > 0) {
      this.encTimer -= dt;
      if (this.encTimer <= 0) this.encNote.classList.remove("show");
    }

    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.bannerEl.classList.remove("show");
    }

    for (let i = this.floaters.length - 1; i >= 0; i--) {
      const f = this.floaters[i];
      f.t -= dt;
      if (f.t <= 0) {
        f.el.remove();
        this.floaters.splice(i, 1);
      }
    }
  }

  /* ---------------- 飘字 / 提示 ---------------- */
  spawnFloater(worldPos: THREE.Vector3, text: string, cls = "") {
    const v = worldPos.clone().project(this.game.camera);
    if (v.z > 1) return;
    const x = (v.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-v.y * 0.5 + 0.5) * window.innerHeight;
    const el = document.createElement("div");
    el.className = `floater ${cls}`;
    el.textContent = text;
    el.style.left = `${x + (Math.random() - 0.5) * 24}px`;
    el.style.top = `${y}px`;
    this.floatersEl.appendChild(el);
    this.floaters.push({ el, t: 1 });
    if (this.floaters.length > 40) this.floaters.shift()?.el.remove();
  }

  toast(msg: string) {
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    this.toastsEl.appendChild(el);
    setTimeout(() => el.remove(), 2700);
    while (this.toastsEl.children.length > 4) this.toastsEl.firstElementChild?.remove();
  }

  banner(text: string, dur = 1.6) {
    if (!text) { this.bannerEl.classList.remove("show"); return; }
    this.bannerEl.textContent = text;
    this.bannerEl.classList.add("show");
    this.bannerTimer = dur;
  }

  /** 切兵窗口倒计时 + 势层数 */
  comboHud(ratio: number, stacks: number, kind: string | null) {
    if (!this.comboEl) return;
    const on = ratio > 0.001 || stacks > 0;
    this.comboEl.classList.toggle("on", on);
    if (this.comboBarFill) {
      this.comboBarFill.style.width = `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
    }
    for (let i = 0; i < this.comboPips.length; i++) {
      this.comboPips[i].classList.toggle("lit", i < stacks);
    }
    if (kind) this.comboEl.dataset.kind = kind;
    else delete this.comboEl.dataset.kind;
  }

  flashHurt() {
    this.hud.classList.remove("damaged");
    void this.hud.offsetWidth;
    this.hud.classList.add("damaged");
  }

  bossHp(_ratio: number | null) { /* 目标血条改由 updateTarget 驱动 */ }

  /* ---------------- 精英 / 头目血条 ---------------- */
  updateTarget(name: string, hpRatio: number, poiseRatio: number, hasPoise: boolean) {
    if (this.targetEl.classList.contains("hidden")) this.targetEl.classList.remove("hidden");
    this.tbName.textContent = name;
    this.tbHp.style.transform = `scaleX(${Math.max(0, Math.min(1, hpRatio))})`;
    this.tbPoiseWrap.classList.toggle("empty", !hasPoise);
    if (hasPoise) this.tbPoise.style.transform = `scaleX(${Math.max(0, Math.min(1, poiseRatio))})`;
  }

  hideTarget() {
    if (!this.targetEl.classList.contains("hidden")) this.targetEl.classList.add("hidden");
  }

  /* ---------------- 奇遇 ---------------- */
  encounterNote(title: string, sub = "") {
    this.encTitle.textContent = title;
    this.encSub.textContent = sub;
    this.encNote.classList.add("show");
    this.encTimer = 5.2;
  }

  setEncounterMarker(text: string, dist: number) {
    if (!text) {
      this.encMarker.classList.add("hidden");
      return;
    }
    this.encMarker.classList.remove("hidden");
    this.encMarker.textContent = `${text} · ${Math.round(dist)}m`;
  }

  /* ---------------- 行囊 ---------------- */
  isBagOpen() {
    return !this.inventoryEl.classList.contains("hidden");
  }

  toggleInventory() {
    if (this.isBagOpen()) {
      this.closeInventory();
    } else {
      this.renderInventory();
      this.inventoryEl.classList.remove("hidden");
      this.game.paused = true;
      gameStore.setState({ inventoryOpen: true });
    }
  }

  closeInventory() {
    this.inventoryEl.classList.add("hidden");
    gameStore.setState({ inventoryOpen: false });
  }

  private cardHtml(item: WeaponItem, equippedSlot?: 0 | 1): string {
    const def = WEAPONS[item.weaponId];
    const active = gameStore.getState().slots[gameStore.getState().active];
    const diff = active ? item.power - active.power : 0;
    const plus = item.plus ? ` <span style="color:#b8863c">+${item.plus}</span>` : "";
    const atk = Math.round(def.dmg * (1 + (item.plus ?? 0) * 0.15));
    return `<div class="inv-card b-r${item.rarity} ${equippedSlot !== undefined ? "equipped" : ""}" data-uid="${item.uid}">
      <svg class="mini" viewBox="0 0 24 24" style="color:${RARITY[item.rarity].css}">${ICONS[item.weaponId]}</svg>
      <div class="info">
        <div class="nm ${RARITY_CLASS[item.rarity]}">${item.name}${plus}</div>
        <div class="tag">${RARITY[item.rarity].name} · ${def.kind} · 攻击 ${atk} · 暴击 ${Math.round(itemCrit(item) * 100)}% · DPS ${Math.round(itemDps(item))}${equippedSlot === undefined && active ? ` <b style="color:${diff >= 0 ? "#4f7f4a" : "#8f2f37"}">${diff >= 0 ? "+" : ""}${diff}</b>` : ""}</div>
        <div class="afx">${item.affixes.map((a) => `「${a.name}」${a.text}`).join("<br>") || "<span style='opacity:.5'>无词缀</span>"}</div>
      </div>
      ${equippedSlot !== undefined ? `<div class="slot-tag">${equippedSlot === 0 ? "主兵" : "副兵"}</div>` : `<div class="slot-tag" style="border-color:rgba(79,127,74,.5);color:#4f7f4a">点击装备</div>`}
    </div>`;
  }

  renderInventory() {
    const st = gameStore.getState();
    const r = rpgStore.getState();
    const cards = st.inventory.map((it) => this.cardHtml(it)).join("");
    const equipped = st.slots.map((it, i) => (it ? this.cardHtml(it, i as 0 | 1) : "")).join("");
    this.inventoryEl.innerHTML = `
      <h2>行 囊 <small>点击装备至当前主兵 · B 关闭</small></h2>
      <div class="mat-row">
        <span>玄铁强化石 <b>${r.stones}</b></span>
        <span>铜钱 <b>${r.copper}</b></span>
        <span style="margin-left:auto;opacity:.7">强化请找青溪村铁匠</span>
      </div>
      <div class="inv-grid">
        ${equipped}
        ${cards || `<div class="inv-empty">囊中空空，去荒郊斩敌夺兵</div>`}
      </div>`;
    this.inventoryEl.querySelectorAll<HTMLElement>(".inv-card[data-uid]").forEach((el) => {
      el.addEventListener("click", () => {
        const uid = Number(el.dataset.uid);
        const item = gameStore.getState().inventory.find((i) => i.uid === uid);
        if (!item) return;
        const slot = gameStore.getState().active;
        const old = gameStore.getState().slots[slot];
        equipItem(slot, item);
        removeFromInventory(uid);
        if (old) addToInventory(old);
        this.game.player.equip(slot);
        this.game.audio.pickup(item.rarity);
        this.game.toast(`已装备 ${item.name}`);
        this.game.autosave();
      });
    });
  }

  showDeath(_kills: number, _wave: number) {
    document.getElementById("death")!.classList.remove("hidden");
  }

  hideDeath() {
    document.getElementById("death")!.classList.add("hidden");
  }
}
