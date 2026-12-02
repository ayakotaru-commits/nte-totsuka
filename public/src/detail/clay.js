// 粘土風 (?clay) の材質そろえ: 専用に組んだモデル (ランドマークなど) の材質を、街の本体の粘土風の建物に寄せる。
// 形は変えない。色をパステル寄りにし、つやを落とし、細かい凹凸の絵 (法線・粗さ) を外す。丸みは付かない (形を変えないため)。
// 光る物・透ける物 (窓の光・ガラス・水) は色を変えない。
import * as THREE from 'three';

const PATCH = `
  {
    float l = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
    float l2 = l * 0.62 + 0.26;                                // 明るさを持ち上げる (黒も灰色になる程度に)
    vec3 c = vec3(l2) + (diffuseColor.rgb - vec3(l)) * 2.3;   // 色味は残して、鮮やかに
    diffuseColor.rgb = clamp(c, 0.0, 0.95);
  }
`;

export function clayify(root) {
  const done = new Set();
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh && !o.material) return;
    for (const m of [].concat(o.material)) {
      if (!m || done.has(m) || m.userData.clay) continue;
      done.add(m);
      if (!(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) continue; // シェーダ材質 (水など) は触らない
      if (m.transparent || m.opacity < 1) continue;          // ガラス・ガラス窓
      if (m.emissive && m.emissive.getHex() !== 0 && m.emissive.getHex() !== 0xffffff && m.emissiveIntensity > 0) continue; // 光る物 (電飾。窓の白は夜に time.js が強さを変えるので対象)
      m.userData.clay = true;
      if (m.isMeshStandardMaterial) { m.roughness = Math.max(m.roughness, 0.6); m.metalness = 0; m.normalMap = null; m.roughnessMap = null; m.metalnessMap = null; }
      const prev = m.onBeforeCompile;
      m.onBeforeCompile = (sh, r) => {
        if (prev) prev(sh, r);
        sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n' + PATCH);
      };
      m.customProgramCacheKey = ((k) => () => (k ? k.call(m) : '') + '|clay')(m.customProgramCacheKey);
      m.needsUpdate = true;
    }
  });
}
