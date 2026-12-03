// ゆるキャラ「トツカ丸」(戸塚駅の前に立つ、笠をかぶったたぬき。オリジナル)。主人公と同じ組み立て式の人型 (character.js の makeCharacter) の
// 頭を、大きな丸い着ぐるみの頭に取り替え、胸に駅の時計をつけた。旅人の三度笠 (旧東海道の戸塚宿が由来) をかぶっている。
// プレイヤーが近づくと、こちらを向いて手を振り、ひとこと話す。
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { makeCharacter } from './character.js';
import { H } from './terrain.js';

export const MASCOT_NAME = 'トツカ丸';
const LEG_S = 0.42;     // 脚の縦の倍率 (短足)
const DROP = (0.41 + 0.41 + 0.08) * (1 - LEG_S);   // 脚を縮めた分、腰を下げる高さ (m)
const NECK = 0.25;
const LONG = 0.2;      // 胴長: 上半身を持ち上げる高さ (m。おなかを縦に伸ばす)     // 首をうずめる深さ (m。頭をおなかの上へ沈める)
const NEAR = 7;        // この距離 (m) に入ると、こちらを向いて手を振る
const LINES = [
  'こんにちは！ ぼく、たぬきのトツカ丸。戸塚の駅前でみんなを待ってるよ',
  '笠は旧東海道の旅人のしるし。戸塚は江戸から数えて 5 番目の宿場町なんだ',
  '胸の時計は駅の時計がモデル。待ち合わせはここでね！',
  '八坂神社の「お札まき」は、ちょっと変わったお祭りなんだよ',
  '大船観音も小田原城も、電車に乗れば行けるよ。いってらっしゃい！',
];

function clockTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#fffdf4'; g.beginPath(); g.arc(128, 128, 122, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#2c4a3a'; g.lineWidth = 12; g.stroke();
  g.fillStyle = '#2c4a3a';
  for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; g.beginPath(); g.arc(128 + Math.sin(a) * 100, 128 - Math.cos(a) * 100, i % 3 ? 5 : 9, 0, Math.PI * 2); g.fill(); }
  g.lineCap = 'round'; g.strokeStyle = '#2c4a3a';
  g.lineWidth = 12; g.beginPath(); g.moveTo(128, 128); g.lineTo(128 + 52, 128 - 30); g.stroke();   // 短針
  g.lineWidth = 8; g.beginPath(); g.moveTo(128, 128); g.lineTo(128 - 8, 128 - 84); g.stroke();      // 長針
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export class Mascot {
  // at: [x, z]、face: 向く点 [x, z] (既定は +z)。world は groundAt を持つ地形
  constructor({ scene, world, player, at, face }) {
    this.player = player; this.world = world;
    this.model = makeCharacter({ vrm: false, colors: { jacket: '#2f8f5b', accent: '#e8584c', hair: '#c9a063' } });
    this.root = this.model.root;
    this.x = at[0]; this.z = at[1];
    this.homeYaw = face ? Math.atan2(face[0] - at[0], face[1] - at[1]) : 0;
    this.yaw = this.homeYaw;
    this.t = 0; this.say = 0; this.lineNo = 0; this.near = false; this.cool = 0;
    this.neckY = this.model.bones.neck.position.y;
    this._dress();
    this.root.position.set(this.x, this.ground(), this.z);
    this.root.rotation.y = this.yaw;
    scene.add(this.root);
    // 名前の札 (話しているときは吹き出しになる)
    const el = document.createElement('div'); el.className = 'mascot-say';
    el.innerHTML = '<b></b><span></span>'; el.firstChild.textContent = MASCOT_NAME;
    this.el = el; this.sayEl = el.lastChild;
    this.label = new CSS2DObject(el); this.label.position.set(0, 2.75 - DROP - NECK + LONG, 0);
    this.root.add(this.label);
  }

  ground() { return this.world.groundAt(this.x, this.z, H(this.x, this.z)); }

  // 頭を着ぐるみの頭に取り替え、胸に時計をつける
  _dress() {
    const head = this.model.bones.head, chest = this.model.bones.chest;
    for (const c of head.children) c.visible = false;
    for (const b of [this.model.bones.neck, this.model.bones.chest, this.model.bones.spine]) for (const c of b.children) if (c.isMesh) c.visible = false;   // 首・襟・胸・腰まわりの元の形を隠す (おなかで包む)          // もとの顔・髪・ポニーテールを隠す
    const toon = (c, e = 0.25) => new THREE.MeshToonMaterial({ color: c, emissive: new THREE.Color(c).multiplyScalar(e) });
    const outline = new THREE.MeshBasicMaterial({ color: '#2a2018', side: THREE.BackSide });
    const hg = new THREE.Group(); hg.scale.setScalar(1.3); head.add(hg);   // 頭ぜんたいをさらに大きく (ゆるキャラらしく 頭でっかち)
    const add = (geo, mat, pos, scale, line = true) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(...pos); if (scale) m.scale.set(...scale); m.castShadow = true;
      if (line) { const o = new THREE.Mesh(geo, outline); o.scale.setScalar(1.025); m.add(o); }
      hg.add(m); return m;
    };
    const HC = 0.27;                                            // 頭の中心の高さ (首から)
    const R = 0.27;                                             // 頭の半径 (もとの 2.4 倍)
    add(new THREE.SphereGeometry(R, 28, 20), toon('#b58552', 0.7), [0, HC, 0], [1.04, 1, 0.98]);   // 顔 (たぬきの茶色)
    add(new THREE.ConeGeometry(0.36, 0.17, 28, 1, true), toon('#d6a85a', 0.18), [0, HC + R * 0.86, 0], undefined, false).material.side = THREE.DoubleSide;   // 三度笠
    add(new THREE.CylinderGeometry(0.075, 0.1, 0.05, 20), toon('#c4934a', 0.18), [0, HC + R * 0.97 + 0.07, 0], undefined, false);  // 笠のてっぺん
    // たぬき: 口まわりのクリーム色・目のまわりの黒い模様・丸い耳・黒い鼻
    add(new THREE.SphereGeometry(0.15, 22, 16), toon('#fff1d6', 0.85), [0, HC - 0.1, R * 0.62], [1.2, 0.85, 0.7], false);
    for (const s of [-1, 1]) {
      const patch = add(new THREE.SphereGeometry(0.058, 16, 12), toon('#7a5640', 0.45), [0.115 * s, HC - 0.01, R * 0.9], [1, 1.25, 0.4], false);   // 目のまわり (ななめ)
      patch.rotation.z = -0.25 * s;
      add(new THREE.SphereGeometry(0.075, 16, 12), toon('#8a5f3a', 0.5), [0.245 * s, HC + 0.14, -0.02], [1, 1, 0.6]);   // 耳
      add(new THREE.SphereGeometry(0.04, 12, 10), toon('#f0a8a0', 0.4), [0.248 * s, HC + 0.14, 0.02], [1, 1, 0.4], false); // 耳のなか
    }
    add(new THREE.SphereGeometry(0.03, 14, 10), toon('#1c1618', 0.1), [0, HC - 0.04, R * 1.0], [1.3, 0.9, 0.8], false);   // 鼻
    for (const s of [-1, 1]) {
      add(new THREE.SphereGeometry(0.036, 16, 12), toon('#2a1f24', 0.1), [0.115 * s, HC - 0.01, R * 0.96], [1, 1.15, 0.5], false);   // 目
      add(new THREE.SphereGeometry(0.017, 10, 8), toon('#ffffff', 1), [0.115 * s + 0.012, HC + 0.014, R * 1.0], [1, 1, 0.5], false);
      add(new THREE.SphereGeometry(0.008, 8, 6), toon('#ffffff', 1), [0.115 * s - 0.011, HC - 0.022, R * 1.0], [1, 1, 0.5], false); // 小さい光 // 目の光
      add(new THREE.SphereGeometry(0.05, 14, 10), toon('#ff9aa0', 0.3), [0.17 * s, HC - 0.07, R * 0.84], [1.2, 0.8, 0.4], false);   // ほほ
    }
    const mouth = add(new THREE.TorusGeometry(0.05, 0.011, 8, 18, Math.PI), toon('#5a2a2a', 0.1), [0, HC - 0.1, R * 0.97], undefined, false);   // にっこり口
    mouth.rotation.z = Math.PI;
    // ふとっちょのおなか (胴ぜんたいをまるく包む。ゆるキャラらしい寸胴)。時計はおなかの前に出す
    const spine = this.model.bones.spine, hips = this.model.bones.hips;
    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.27, 28, 20), toon('#86d9ab', 0.8)); belly.scale.set(1.3, 1.52, 1.15); belly.position.set(0, -0.12, 0.02); belly.castShadow = true;
    const bo = new THREE.Mesh(belly.geometry, outline); bo.scale.setScalar(1.02); belly.add(bo); spine.add(belly);
    const rump = new THREE.Mesh(new THREE.SphereGeometry(0.2, 20, 14), toon('#4a3a2c', 0.2)); rump.scale.set(1.35, 0.8, 1.1); rump.position.set(0, -0.06, 0); hips.add(rump);
    const tail = new THREE.Mesh(new THREE.SphereGeometry(0.15, 18, 14), toon('#8a5f3a', 0.55)); tail.scale.set(0.9, 1.1, 1.2); tail.position.set(0, 0.0, -0.3); hips.add(tail);   // しっぽ
    const stripe = new THREE.Mesh(new THREE.SphereGeometry(0.152, 18, 14, 0, Math.PI * 2, 1.0, 0.35), toon('#4a3326', 0.3)); stripe.scale.copy(tail.scale); stripe.position.copy(tail.position); hips.add(stripe);
    const clock = new THREE.Mesh(new THREE.CircleGeometry(0.12, 28), new THREE.MeshBasicMaterial({ map: clockTexture() }));
    clock.position.set(0, -0.06, 0.345); spine.add(clock);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.123, 0.013, 8, 28), toon('#e8584c', 0.3)); ring.position.copy(clock.position); spine.add(ring);
    spine.position.y += LONG;   // 胴長: 上半身 (おなか・頭・腕) を持ち上げ、おなかを縦に伸ばした
    // 可愛い服: おなかは淡いミントに白い水玉、首元に赤いリボン。手と脚はたぬきの茶色 (毛皮)
    const white = toon('#ffffff', 0.9);
    [[-0.2, 0.15, 0.26], [0.22, 0.12, 0.24], [-0.05, -0.2, 0.33], [0.2, -0.17, 0.28], [-0.22, -0.12, 0.25], [0.0, 0.2, 0.27], [-0.15, -0.33, 0.27], [0.12, -0.35, 0.28]].forEach(([x, y, z]) => {
      const d = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), white); d.scale.set(1, 1, 0.3);
      const k = Math.hypot(x / 0.351, (y + 0.12 - 0.12) / 0.4); // 球の表面に合わせて前へ出す
      d.position.set(x, y - 0.12 + 0.12, 0.02 + 0.3 * Math.sqrt(Math.max(0.08, 1 - k * k)) ); spine.add(d);
    });
    const red = toon('#e8584c', 0.5);
    for (const sd of [-1, 1]) {   // リボン (左右のはね)
      const w = new THREE.Mesh(new THREE.SphereGeometry(0.06, 14, 10), red); w.scale.set(1.4, 0.8, 0.6); w.position.set(0.075 * sd, 0.265, 0.2); w.rotation.z = -0.3 * sd; spine.add(w);
    }
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 10), red); knot.position.set(0, 0.265, 0.215); spine.add(knot);
    const fur = toon('#8a5f3a', 0.55), paw = toon('#8a5f3a', 0.55);
    const recolor = (bone, test, mat) => bone.traverse((o) => { if (o.isMesh && o.material && o.material.color && o.material.side !== THREE.BackSide && test(o.material.color.getHexString())) o.material = mat; });
    for (const th of [this.model.bones.thL, this.model.bones.thR]) recolor(th, (h) => h === '23252c', fur);
    const sleeve = toon('#86d9ab', 0.8);
    for (const sh of [this.model.bones.shL, this.model.bones.shR]) { recolor(sh, (h) => h === 'f6d9c6', paw); recolor(sh, (h) => h === '2f8f5b', sleeve); }
    // 短足: 脚を縦に 0.6 倍 (横は 1.3 倍でむっちり)。足が浮かないよう、update() で腰を縮めた分だけ下げる
    for (const th of [this.model.bones.thL, this.model.bones.thR]) th.scale.set(1.4, LEG_S, 1.4);
    // 腕も短く太く (縦 0.6 倍・横 1.5 倍。肘は曲げないので、ゆがまない)
    for (const sh of [this.model.bones.shL, this.model.bones.shR]) sh.scale.set(1.5, 0.6, 1.5);
    // 腕は、おなかをよけて外へ出す
    // 付け根はおなかの中 (球の内側) に入れて、腕がおなかの横から生えるようにする
    this.model.bones.shL.position.set(0.25, -0.1, 0); this.model.bones.shR.position.set(-0.25, -0.1, 0);
    // 腰の帯 (旅人の袴風にしない。ズボンは濃い茶)
  }

  update(dt) {
    this.t += dt;
    const p = this.player.pos;
    const d = Math.hypot(p.x - this.x, p.z - this.z);
    const near = d < NEAR && Math.abs(p.y - this.root.position.y) < 4;
    if (near && !this.near) { this.say = 4.5; this.lineNo = (this.lineNo + 1) % LINES.length; this.sayEl.textContent = LINES[this.lineNo]; }
    this.near = near;
    this.say = Math.max(0, this.say - dt);
    this.el.classList.toggle('talk', this.say > 0);
    // 向き: 近づいたらプレイヤーへ、離れたらもとの向きへ
    const target = near ? Math.atan2(p.x - this.x, p.z - this.z) : this.homeYaw;
    let dy = target - this.yaw; dy -= Math.round(dy / (Math.PI * 2)) * Math.PI * 2;
    this.yaw += dy * Math.min(1, dt * 5);
    this.root.rotation.y = this.yaw;
    this.model.update(dt, 0, true, 0);
    this.model.bones.hips.position.y -= DROP;   // 短足
    this.model.bones.neck.position.y = this.neckY - NECK;   // 首なし (基準の高さから)
    // 手を振る (近いとき) / 体をゆらす
    const b = this.model.bones, w = near ? 1 : 0;
    this.wave = (this.wave || 0) + (w - (this.wave || 0)) * Math.min(1, dt * 6);
    b.shR.rotation.set(0, 0, -(0.3 + this.wave * (2.55 + Math.sin(this.t * 9) * 0.18)));
    b.elR.rotation.set(0, 0, 0);
    b.shL.rotation.z = 0.3 + Math.sin(this.t * 1.6) * 0.03;   // 左手はおなかの横でぷらぷら
    b.head.rotation.z = Math.sin(this.t * 1.6) * 0.05 + this.wave * Math.sin(this.t * 3.2) * 0.07;
    b.head.rotation.x = this.wave * 0.06;
  }
}
