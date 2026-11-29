// リアル寄りの見た目と動き (VRM のキャラだけ。URL の ?noreal で全部切る = 以前の見た目・動きと比べる用)。
//   polishVRM(vrm): 材質を柔らかくする。肌は影の色を血色のある暖色にして、影の境目をなだらかにし、縁にほんのり明るさ (透け感) を足す。髪は縁に細い光を足す。
//   Lifelike: 動きの味つけ。ランダムなまばたき (たまに 2 連続)・目線のゆれ (サッケード)・呼吸・頭の小さなゆれ・笑顔の強さのゆらぎ。
import * as THREE from 'three';

export const REAL = !new URLSearchParams(location.search).has('noreal');

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// 材質を柔らかくする (見た目の確認は tools/dev/charshot.js の facefull)
export function polishVRM(vrm) {
  if (!REAL) return;
  vrm.scene.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m.isMToonMaterial || m.userData.polished) continue;
      m.userData.polished = true;
      if (/_SKIN$/.test(m.name)) {
        // 影の色: 白 (= 影が無い) のままだと平らに見えるので、血色のある暖色にする。境目はなだらかに
        m.shadeColorFactor?.setRGB(0.90, 0.68, 0.64);
        if ('shadingToonyFactor' in m) m.shadingToonyFactor = Math.min(m.shadingToonyFactor, 0.45);
        if ('shadingShiftFactor' in m) m.shadingShiftFactor = Math.min(m.shadingShiftFactor, -0.15);
        // 縁の透け感 (逆光のとき皮膚が明るく抜ける): 暖かい白の細い縁
        m.parametricRimColorFactor?.setRGB(0.42, 0.26, 0.22);
        if ('parametricRimFresnelPowerFactor' in m) m.parametricRimFresnelPowerFactor = 4.0;
        if ('parametricRimLiftFactor' in m) m.parametricRimLiftFactor = 0.05;
        if ('rimLightingMixFactor' in m) m.rimLightingMixFactor = 0.85;
      } else if (/HAIR/i.test(m.name)) {
        m.parametricRimColorFactor?.setRGB(0.28, 0.24, 0.22); // 髪の縁に細い光
        if ('parametricRimFresnelPowerFactor' in m) m.parametricRimFresnelPowerFactor = 4.0;
        if ('rimLightingMixFactor' in m) m.rimLightingMixFactor = 0.8;
      }
      m.needsUpdate = true;
    }
  });
}

// 動きの味つけ。毎フレーム update(dt, calm) を呼ぶ (calm = 0〜1。止まっているほど 1。走るときは目線・頭のゆれを抑える)
export class Lifelike {
  constructor(vrm, flip) {
    this.vrm = vrm; this.fs = flip ? -1 : 1;
    this.t = rnd(0, 100);
    this.blinkAt = rnd(1.5, 4); this.blinkT = -1; this.dbl = false; // まばたき: 次の時刻・経過 (-1 = 閉じていない)
    this.gazeAt = rnd(0.8, 2); this.gy = 0; this.gp = 0; this.ty = 0; this.tp = 0; // 目線 (度)
    this.head = new THREE.Quaternion(); this.chest = new THREE.Quaternion();
    this.blink = 0; this.smile = 0;
  }

  update(dt, calm, baseSmile) {
    if (!REAL) return;
    this.t += dt;
    const t = this.t;
    // まばたき: 閉じるのは速く (0.06 秒)、開くのはゆっくり (0.12 秒)。5 回に 1 回は続けて 2 回
    if (this.blinkT < 0 && t > this.blinkAt) this.blinkT = 0;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const c = 0.06, o = 0.12;
      this.blink = this.blinkT < c ? this.blinkT / c : Math.max(0, 1 - (this.blinkT - c) / o);
      if (this.blinkT > c + o) {
        this.blinkT = -1; this.blink = 0;
        if (!this.dbl && Math.random() < 0.2) { this.dbl = true; this.blinkAt = t + 0.12; }
        else { this.dbl = false; this.blinkAt = t + rnd(2, 6); }
      }
    }
    // 目線: 1〜3 秒ごとに少しだけ別の所を見る (止まっているほど大きく)。目は速く動き、頭は目の 3 割だけゆっくり追う
    if (t > this.gazeAt) {
      this.gazeAt = t + rnd(1, 3.2);
      const a = 4 + 8 * calm;
      this.ty = rnd(-a, a); this.tp = rnd(-0.5 * a, 0.5 * a) + 1;
      if (Math.random() < 0.35) { this.ty *= 0.2; this.tp = 0; } // ときどき正面に戻る
    }
    const k = 1 - Math.exp(-dt * 16);
    this.gy += (this.ty - this.gy) * k; this.gp += (this.tp - this.gp) * k;
    const look = this.vrm.lookAt;
    if (look && !look.target) { look.yaw = this.gy; look.pitch = this.gp; }
    // 頭の小さなゆれ (止まっているときだけ目立つ) と目線への追従
    const dr = Math.PI / 180;
    const sw = 0.5 + 0.5 * calm;
    const yaw = (Math.sin(t * 0.37) * 1.6 + this.gy * 0.3) * dr * sw;
    const pit = (Math.sin(t * 0.29 + 1) * 1.0 + this.gp * 0.25) * dr * sw;
    const rol = Math.sin(t * 0.23 + 2) * 1.4 * dr * calm;
    this.head.setFromEuler(new THREE.Euler(pit * this.fs, yaw, rol * this.fs));
    // 呼吸: 約 4 秒に 1 回。胸が少し反って戻る (走るときは動きの方が大きいので弱める)
    const br = Math.sin(t * Math.PI * 2 / 4.2);
    this.chest.setFromEuler(new THREE.Euler(-0.012 * br * (0.5 + 0.5 * calm) * this.fs, 0, 0));
    // 笑顔のゆらぎ
    this.smile = clamp(baseSmile * (1 + 0.25 * Math.sin(t * 0.31) + 0.15 * Math.sin(t * 0.83 + 1)), 0, 1);
  }

  // 骨の回転にかける (applyVRM の最後で)
  applyBones(nodes) {
    if (!REAL) return;
    nodes.head.quaternion.multiply(this.head);
    nodes.chest.quaternion.multiply(this.chest);
  }
}
