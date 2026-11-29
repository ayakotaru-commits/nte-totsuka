// 格闘ゲームの 3D キャラ。街で操作している 3D キャラ (character.js の makeCharacter。VRM・着せ替え・髪・肌・身長の設定つき) を、横から見た固定の平行投影で描く。
//   ・当たり判定・ルール (game.js) はそのまま。見た目だけ。姿勢は draw.js の poseOf (2D の姿勢の表) を character.js の fightPose が骨の角度に写す
//   ・描いた絵は canvas (this.cv) に入る。画面 (draw.js の Stage) が、背景と技の効果の間に drawImage で重ねる
//   ・WebGL が使えない・VRM が読めない間は ready が false のまま。画面は棒の骨組みの絵 (draw.js) で代わりに描く
import * as THREE from 'three';
import { makeCharacter } from '../character.js';
import { W, GROUND, STAND_H } from './game.js';
import { poseOf } from './draw.js';
import { BODY_HEIGHT, HEIGHT_BASE } from '../hairstyle.js';

const H = 540;
const PX_PER_M = STAND_H / 1.62;   // 1 m = 何 px か (体の高さを、当たり判定の高さに合わせる)。3D の場面は m で作る (キャラは大きさを変えると足の接地の計算が狂う)
const SLOTS = ['tops', 'bottoms', 'shoes', 'onepiece'];

export class Fighters3D {
  // cfg = { wardrobe, hairStyle } (どちらも街で使っているもの。自分の見た目をそのまま写す)
  constructor(cfg) {
    this.cfg = cfg; this.ready = false; this.failed = false; this.chars = [null, null]; this.dressed = [null, null];
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(0, W / PX_PER_M, GROUND / PX_PER_M, (GROUND - H) / PX_PER_M, 0.1, 60);
    this.cam.position.set(0, 0, 20);
    this.scene.add(new THREE.AmbientLight('#ffffff', 1.6));
    const sun = new THREE.DirectionalLight('#fff4e0', 1.4); sun.position.set(-3, 6, 9); this.scene.add(sun);
    this.fill = new THREE.DirectionalLight('#9fb4ff', 0.5); this.fill.position.set(4, 2, 6); this.scene.add(this.fill);
    try {
      this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    } catch (e) { console.warn('格闘: WebGL を作れなかったので、棒の骨組みの絵にします', e); this.failed = true; return; }
    this.cv = this.renderer.domElement;
    this.resize(W, H);
    this.last = 0;
    const p1 = this.make(0), p2 = this.make(1);
    this.loading = Promise.all([p1, p2]).then(() => { this.ready = true; }).catch((e) => { console.warn('格闘: 3D のキャラを作れなかったので、棒の骨組みの絵にします', e); this.failed = true; });
  }
  resize(w, h) { if (this.failed) return; this.renderer.setPixelRatio(1); this.renderer.setSize(Math.max(2, Math.round(w)), Math.max(2, Math.round(h)), false); }

  async make(i) {
    const c = makeCharacter();
    this.chars[i] = c;
    this.scene.add(c.root);
    await c.ready;
    if (i === 0) await this.dress(0, this.mine());
  }

  // 自分の見た目 (街で操作しているキャラと同じ設定)
  mine() {
    const { wardrobe, hairStyle } = this.cfg;
    return { body: hairStyle.body, outfits: wardrobe.urls(), hair: hairStyle.entry(), hairColor: hairStyle.color, eyeColor: hairStyle.eyeColor, skinColor: hairStyle.skinColor, face: hairStyle.face, hs: hairStyle.heightScale() };
  }
  // 相手の見た目: v = { body, outfits: { tops: 服の id ... }, hair: 髪の id、hairColor、skinColor、eyeColor、hs: 身長の倍率 }
  theirs(v) {
    const { wardrobe, hairStyle } = this.cfg;
    const outfits = {};
    for (const k of SLOTS) { const id = v.outfits && v.outfits[k]; outfits[k] = id && wardrobe.byId.has(id) ? wardrobe.urlOf(id) : null; }
    return { body: v.body || 'female', outfits, hair: v.hair ? hairStyle.byId.get(v.hair) || null : null, hairColor: v.hairColor || null, eyeColor: v.eyeColor || null, skinColor: v.skinColor || null, face: v.face || {}, hs: (v.hs || 1) * (BODY_HEIGHT[v.body || 'female'] / HEIGHT_BASE) };   // hs = その体の元の身長に対する倍率
  }
  // i 番目のキャラに見た目を着せる (同じ見た目なら何もしない)
  async dress(i, d) {
    const c = this.chars[i], key = JSON.stringify(d);
    if (!c || this.dressed[i] === key) return;
    this.dressed[i] = key;
    await c.ready;
    await c.setBody(d.body);
    await c.setOutfits(d.outfits);
    await c.setHair(d.hair);
    c.setHairColor(d.hairColor); c.setEyeColor(d.eyeColor); c.setSkinColor(d.skinColor); c.setFace(d.face); c.setHeight(d.hs);
  }
  dressOpponent(v) { return this.dress(1, this.theirs(v)); }

  // 描く (g = Game、time = 秒)。描けたら canvas を返す (描けないときは null = 呼んだ側が 2D で描く)
  render(g, time) {
    if (!this.ready || this.failed) return null;
    const dt = this.last ? Math.min(0.05, Math.max(0.001, time - this.last)) : 1 / 60;
    this.last = time;
    const order = [0, 1].sort((i, j) => (g.fighters[i].st === 'attack' ? 1 : 0) - (g.fighters[j].st === 'attack' ? 1 : 0));   // 攻撃しているほうを手前に
    order.forEach((i, rank) => {
      const f = g.fighters[i], c = this.chars[i], p = poseOf(f, time);
      c.root.position.set(f.x / PX_PER_M, f.y / PX_PER_M, rank ? 0.4 : -0.4);
      c.root.rotation.y = f.face * Math.PI / 2;     // 体は +z が前。右向き = +x へ
      let hip = null;
      if (p.hip != null) {   // 倒れる・起き上がる: 腰の高さ (px) を、立った高さへつなぐ
        const pm = p.hip / PX_PER_M;
        hip = pm + (p.hipK || 0) * (c.standHip - pm);
        if ((p.hipK || 0) >= 1) hip = null;
      }
      c.update(dt, 0, true, 0, 0, { type: 'fight', p, near: f.face > 0 ? 'R' : 'L', hip }, false);
    });
    this.renderer.render(this.scene, this.cam);
    return this.cv;
  }

  dispose() {
    for (const c of this.chars) c?.dispose?.();
    this.renderer?.dispose?.();
    this.renderer?.forceContextLoss?.();
  }
}
