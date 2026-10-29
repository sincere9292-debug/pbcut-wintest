// 움직이는 스티커·반복 움직임 검사(2026-10-29)
//  ① 움직이는 스티커 전부: 그려지고(빈 그림 아님), 실제로 움직이고(시각마다 그림이 달라짐), 알려 준 상자 밖으로 크게 넘치지 않고,
//     오류가 없다. 모든 스티커를 한 장에 모은 접촉 인화(test-media/out/anim-stickers.png)를 남긴다
//  ② 반복 움직임 전부: 클립에 걸면 시간에 따라 화면이 달라진다
//  ③ 「스티커」 탭에서 분류별로 보이고 눌러서 넣어진다
//   node scripts/verify-stickers2.mjs
import { _electron as electron } from 'playwright';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { root, launchOpts } from './lib/env.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => (c ? (pass++, console.log('PASS', m)) : (fail++, console.log('FAIL', m)));
const app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1' } }));
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
await win.setViewportSize({ width: 1600, height: 1000 });
await win.waitForSelector('.app');

const res = await win.evaluate(async () => {
  const { ANIM_STICKERS, drawAnimSticker } = window.__hanra.animStickers;
  await document.fonts.ready;
  const S = 40, CW = 320, CH = 320;
  const out = [];
  const cols = 10;
  const sheet = document.createElement('canvas');
  sheet.width = cols * 160;
  sheet.height = Math.ceil(ANIM_STICKERS.length / cols) * 180;
  const sg = sheet.getContext('2d');
  sg.fillStyle = '#4a5a6a';
  sg.fillRect(0, 0, sheet.width, sheet.height);
  for (const [k, d] of ANIM_STICKERS.entries()) {
    const shots = [];
    let box = null, err = '';
    for (const t of [0.15, 0.5, 1.0, 1.6, 2.4]) {
      const c = document.createElement('canvas');
      c.width = CW;
      c.height = CH;
      const g = c.getContext('2d');
      g.translate(CW / 2, CH / 2);
      try {
        box = drawAnimSticker(g, d.id, t, 3, S, d.color, d.accent, d.text);
      } catch (e) {
        err = String(e);
      }
      const px = g.getImageData(0, 0, CW, CH).data;
      let n = 0, outside = 0, sig = 0;
      for (let y = 0; y < CH; y += 2)
        for (let x = 0; x < CW; x += 2) {
          const a = px[(y * CW + x) * 4 + 3];
          if (a > 30) {
            n++;
            sig = (sig * 31 + ((x >> 3) * 7 + (y >> 3)) + (px[(y * CW + x) * 4] >> 5) + (px[(y * CW + x) * 4 + 1] >> 5) * 17 + (a >> 6) * 13) % 1000003;
            if (box && (Math.abs(x - CW / 2) > box.w * 0.65 + 6 || Math.abs(y - CH / 2) > box.h * 0.65 + 6)) outside++;
          }
        }
      shots.push({ t, n, outside, sig });
      if (t === 1.0) {
        const x = (k % cols) * 160, y = Math.floor(k / cols) * 180;
        sg.drawImage(c, x, y, 160, 160);
        sg.fillStyle = '#fff';
        sg.font = '600 14px Pretendard';
        sg.textAlign = 'center';
        sg.fillText(d.name, x + 80, y + 172);
      }
    }
    out.push({ id: d.id, name: d.name, cat: d.cat, err, box, shots });
  }
  return { out, sheet: sheet.toDataURL('image/png') };
});
writeFileSync(join(root, 'test-media', 'out', 'anim-stickers.png'), Buffer.from(res.sheet.split(',')[1], 'base64'));
console.log('움직이는 스티커', res.out.length, '종 — 접촉 인화 test-media/out/anim-stickers.png');
ok(res.out.length >= 75, `움직이는 스티커 ${res.out.length}종(전 28종)`);
const ids = res.out.map((r) => r.id);
ok(new Set(ids).size === ids.length, '스티커 id 중복 없음');
const bad = [], still = [], spill = [];
for (const r of res.out) {
  if (r.err || !r.box || !(r.box.w > 0 && r.box.h > 0)) bad.push(`${r.id}(${r.err || 'box'})`);
  const visible = r.shots.filter((s) => s.n > 15).length;
  if (visible < 3) bad.push(`${r.id}(보이는 시점 ${visible}/5)`);
  if (new Set(r.shots.filter((s) => s.n > 15).map((s) => s.sig)).size < 2) still.push(r.id);
  // 등장 순간(0.3초 전)은 위에서 내려오는 등 상자 밖에서 들어오는 연출이 있어 뺀다
  const worst = Math.max(...r.shots.filter((s) => s.t >= 0.3).map((s) => (s.n ? s.outside / s.n : 0)));
  if (worst > 0.08) spill.push(`${r.id}(${(worst * 100).toFixed(0)}%)`);
}
ok(!bad.length, `모두 오류 없이 그려짐${bad.length ? ': ' + bad.join(', ') : ''}`);
ok(!still.length, `모두 시간에 따라 움직임${still.length ? ': ' + still.join(', ') : ''}`);
ok(!spill.length, `알려 준 상자 밖으로 크게 넘치지 않음(선택 테두리·크기 조절이 맞게)${spill.length ? ': ' + spill.join(', ') : ''}`);

// ② 반복 움직임
const loops = await win.evaluate(async () => {
  const h = window.__hanra;
  const types = h.presets.LOOP_ANIMS.map((x) => x.id).filter((x) => x !== 'none');
  const out = {};
  for (const type of types) {
    const st = h.useEditor.getState();
    st.newProject?.();
    st.commit((p) => { for (const t of p.tracks) t.clips = []; });
    const id = st.addText('★', 'basic', { start: 0, duration: 6 });
    st.commit((p) => { for (const t of p.tracks) for (const c of t.clips) if (c.id === id) { c.style = { ...c.style, color: '#ff3b30' }; c.animIn = { type: 'none', duration: 0 }; c.animLoop = { type, speed: 1 }; } });
    const pr = h.useEditor.getState().project;
    const sigs = [];
    for (const t of [0.4, 0.9, 1.3, 1.75, 2.2, 3.1]) {
      const cv = document.createElement('canvas');
      cv.width = 270;
      cv.height = 480;
      const g = cv.getContext('2d');
      g.scale(270 / pr.width, 480 / pr.height);
      h.compositor.renderFrame(g, pr, t, { getFrame: () => null, quality: 'export' });
      const d = g.getImageData(0, 0, 270, 480).data;
      let sig = 0;
      for (let i = 0; i < d.length; i += 16) sig = (sig * 33 + d[i] + d[i + 1] * 3 + d[i + 3]) % 1000000007;
      sigs.push(sig);
    }
    out[type] = new Set(sigs).size;
  }
  return out;
});
const deadLoops = Object.entries(loops).filter(([, n]) => n < 2).map(([k]) => k);
ok(Object.keys(loops).length >= 19, `반복 움직임 ${Object.keys(loops).length}종(전 9종)`);
ok(!deadLoops.length, `반복 움직임마다 화면이 시간에 따라 달라짐${deadLoops.length ? ': ' + deadLoops.join(', ') : ''}`);

// ③ 스티커 탭에서 분류별로 보이고 눌러 넣기
await win.evaluate(() => { const st = window.__hanra.useEditor.getState(); st.newProject?.(); });
await win.locator('.tab[title="스티커"]').click();
await win.waitForTimeout(300);
const animCat = win.locator('button, .chip', { hasText: /^움직이는$/ }).first();
if (await animCat.count()) await animCat.click();
await win.waitForTimeout(400);
const heads = await win.locator('.anim-cat').allTextContents();
ok(heads.length >= 6, `분류 제목 ${heads.length}개: ${heads.join(', ')}`);
const before = await win.evaluate(() => window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).length);
await win.locator('button[aria-label="집중선 움직이는 스티커 넣기"]').click();
await win.locator('button[aria-label="아래로 (링크) 움직이는 스티커 넣기"]').click();
const added = await win.evaluate(() => window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).filter((c) => c.sticker).map((c) => c.sticker));
ok(added.includes('speedLines') && added.includes('arrowDown'), `눌러서 넣어짐: ${added.join(', ')}(전 ${before}개)`);
await win.screenshot({ path: join(root, 'test-media', 'out', 'stickers-tab.png') });
ok(errors.length === 0, `화면 오류 없음${errors.length ? ': ' + errors.join(' | ') : ''}`);
await app.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
