// 다국어 자동 자막 검사(2026-10-29): 「모든 언어가 자동으로 음성 인식해 자막」
//  A. 그리기 — 아랍어·히브리어는 첫 단어가 오른쪽(전에는 단어 순서가 뒤집혀 그려졌다),
//     일본어·중국어·태국어는 띄어쓰기가 없어도 화면 폭 안에서 줄바꿈, 다국어 글꼴이 실제로 불러와짐
//  B. 받아쓰기 — 8개 언어 실제 음성을 「자동 감지」로: 그 언어 글자로 적히고, 띄어쓰기 없는 언어도 단어가 여러 개로 나뉘며,
//     단어 시각이 앞으로만 가고, 자막 한 줄이 너무 길지 않음
//   node scripts/verify-multilang.mjs [추가 영상:언어코드 ...]
//   시험 음성은 test-media/lang/*.mp4 (맥 say 로 만든 로컬 시험용 — 배포물에 들어가지 않는다)
import { _electron as electron } from 'playwright';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { root, launchOpts } from './lib/env.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => (c ? (pass++, console.log('PASS', m)) : (fail++, console.log('FAIL', m)));
const app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1' } }));
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
await win.setViewportSize({ width: 1600, height: 1000 });
await win.waitForSelector('.app');
await win.evaluate(() => { try { localStorage.removeItem('pbcut.captionPrefs'); } catch {} });

// ---------- A. 그리기 ----------
const ink = (text, opts = {}) =>
  win.evaluate(async ({ text, opts }) => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    st.newProject?.();
    st.commit((p) => { for (const t of p.tracks) t.clips = []; });
    const id = st.addText(text, opts.preset ?? 'basic', { start: 0, duration: 3 });
    st.commit((p) => {
      for (const t of p.tracks) for (const c of t.clips) if (c.id === id) {
        c.style = { ...c.style, size: opts.size ?? 0.06, strokeWidth: 0, bgColor: 'transparent', shadow: 0, color: '#ffffff', maxWidth: opts.maxWidth ?? 0.8, align: 'center' };
        c.animIn = { type: 'none', duration: 0 };
        if (opts.words) c.words = opts.words;
      }
    });
    const pr = h.useEditor.getState().project;
    const clip = pr.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
    await Promise.all(h.script.preloadTextFonts(clip.style.weight, clip.style.font, text));
    const cv = document.createElement('canvas');
    cv.width = pr.width;
    cv.height = pr.height;
    const g = cv.getContext('2d');
    h.compositor.renderFrame(g, pr, 1.0, { getFrame: () => null, quality: 'export' });
    const d = g.getImageData(0, 0, cv.width, cv.height).data;
    let n = 0, sx = 0, x0 = 1e9, x1 = -1, rows = new Set(), yn = 0, ysx = 0;
    for (let y = 0; y < cv.height; y += 2)
      for (let x = 0; x < cv.width; x += 2) {
        const i = (y * cv.width + x) * 4;
        if (d[i] > 200 && d[i + 1] > 150 && d[i + 2] < 90) { yn++; ysx += x; }
        if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200) {
          n++; sx += x; x0 = Math.min(x0, x); x1 = Math.max(x1, x); rows.add(Math.floor(y / 6));
        }
      }
    // 글자 줄 수: 흰 픽셀이 있는 행 띠가 끊기는 횟수
    const rs = [...rows].sort((a, b) => a - b);
    let bands = rs.length ? 1 : 0;
    for (let k = 1; k < rs.length; k++) if (rs[k] - rs[k - 1] > 2) bands++;
    return { n, cx: n ? sx / n / cv.width : 0.5, ycx: yn ? ysx / yn / cv.width : -1, yn, w: (x1 - x0) / cv.width, bands, W: cv.width };
  }, { text, opts });

// 두 번째 단어를 지금 말하는 단어(노랑)로 두고, 흰 첫 단어와의 좌우를 본다: RTL 은 두 번째 단어가 왼쪽, LTR 은 오른쪽
const two = (a, b) => ({ words: [{ t0: 0, t1: 0.5, text: a }, { t0: 0.5, t1: 2, text: b }] });
const ar = await ink('مرحبا بكم', two('مرحبا', 'بكم'));
const he = await ink('שלום לכולם', two('שלום', 'לכולם'));
const en = await ink('Hello world', two('Hello', 'world'));
const ar3 = await ink('مرحبا بكم جميعا هنا', { words: [{ t0: 0, t1: 0.5, text: 'مرحبا' }, { t0: 0.5, t1: 0.7, text: 'بكم' }, { t0: 0.7, t1: 0.9, text: 'جميعا' }, { t0: 0.9, t1: 2, text: 'هنا' }] });
console.log('노랑(2번째 단어) x / 흰 x  아랍어', ar.ycx.toFixed(3), ar.cx.toFixed(3), '히브리어', he.ycx.toFixed(3), he.cx.toFixed(3), '영어', en.ycx.toFixed(3), en.cx.toFixed(3), '아랍어 4단어 마지막', ar3.ycx.toFixed(3), ar3.cx.toFixed(3));
ok(ar.yn > 50 && ar.ycx < ar.cx - 0.05, `아랍어 자막: 두 번째 단어가 첫 단어 왼쪽(오른쪽→왼쪽으로 읽힘)`);
ok(he.yn > 50 && he.ycx < he.cx - 0.05, `히브리어 자막: 두 번째 단어가 첫 단어 왼쪽`);
ok(en.yn > 50 && en.ycx > en.cx + 0.05, `영어 자막은 그대로 두 번째 단어가 오른쪽`);
ok(ar3.yn > 50 && ar3.ycx < 0.42, `아랍어 4단어: 마지막 단어가 왼쪽 끝(${ar3.ycx.toFixed(3)})`);

const jaLong = '今日はとても良い天気ですねこの新しいクリームは肌にすぐなじんでべたつきませんぜひ試してみてください';
const ja = await ink(jaLong, { size: 0.06, maxWidth: 0.8 });
ok(ja.bands >= 2 && ja.w <= 0.84, `일본어 긴 글: 띄어쓰기 없어도 줄바꿈(${ja.bands}줄, 폭 ${ja.w.toFixed(2)} ≤ 0.84)`);
const th = await ink('วันนี้อากาศดีมากครีมตัวใหม่นี้ซึมเข้าผิวได้เร็วและไม่เหนียวเหนอะหนะลองใช้ดูนะคะ', { size: 0.06, maxWidth: 0.8 });
ok(th.bands >= 2 && th.w <= 0.84, `태국어 긴 글: 줄바꿈(${th.bands}줄, 폭 ${th.w.toFixed(2)})`);
const zh = await ink('今天天气非常好这款新的面霜很快就能被皮肤吸收一点也不油腻大家一定要试试看', { size: 0.06, maxWidth: 0.8 });
ok(zh.bands >= 2 && zh.w <= 0.84, `중국어 긴 글: 줄바꿈(${zh.bands}줄, 폭 ${zh.w.toFixed(2)})`);
// 일본어 자막: 받아쓴 단어 그대로 강조 단위가 되는지(단어 수만큼 조각) — 강조 색이 첫 단어에만
const fontsOk = await win.evaluate(async () => {
  const want = { 'Noto Sans Arabic': 'مرحبا', 'Noto Sans Thai': 'สวัสดี', 'Noto Sans Devanagari': 'नमस्ते', 'Noto Sans JP': 'こんにちは', 'Noto Sans SC': '你好', 'Noto Sans Hebrew': 'שלום', 'Cairo': 'مرحبا' };
  const out = {};
  for (const [f, s] of Object.entries(want)) {
    await document.fonts.load(`900 48px "${f}"`, s);
    out[f] = document.fonts.check(`900 48px "${f}"`, s);
  }
  return out;
});
ok(Object.values(fontsOk).every(Boolean), `다국어 글꼴 동봉·불러오기: ${JSON.stringify(fontsOk)}`);

// ---------- B. 받아쓰기 ----------
const SCRIPT = {
  ja: /[぀-ヿ一-鿿]/g, zh: /[一-鿿]/g, th: /[฀-๿]/g, ar: /[؀-ۿ]/g,
  he: /[֐-׿]/g, hi: /[ऀ-ॿ]/g, ru: /[Ѐ-ӿ]/g, vi: /[A-Za-zÀ-ỹ]/g,
};
async function loadOnly(path) {
  await win.evaluate(async (p) => {
    const h = window.__hanra;
    h.useEditor.getState().newProject?.();
    const ids = await h.importPaths([p]);
    for (let i = 0; i < 600 && h.useEditor.getState().project.media[ids[0]]?.status !== 'ready'; i++) await new Promise((r) => setTimeout(r, 200));
    const st = h.useEditor.getState();
    st.commit((pr) => { for (const t of pr.tracks) t.clips = []; });
    st.placeMedia(ids[0], {});
    st.select([]);
  }, path);
}
const captions = () => win.evaluate(() => window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips.filter((c) => c.type === 'text' && c.caption)).sort((a, b) => a.start - b.start).map((c) => ({ text: c.text, start: c.start, dur: c.duration, words: c.words ?? [] })));
async function caption(path) {
  await loadOnly(path);
  await win.locator('.tab[title="자막"]').click();
  await win.waitForTimeout(200);
  await win.locator('.capmode button', { hasText: '만들기' }).click();
  await win.locator('#cap-lang').selectOption('auto');
  await win.locator('button', { hasText: /메인 트랙 자막 만들기|선택한 클립 자막 만들기/ }).first().click();
  for (let i = 0; i < 1200; i++) {
    const busy = await win.evaluate(() => Object.keys(window.__hanra.useEditor.getState().jobs).some((k) => k.startsWith('cap-')));
    if (!busy && (await captions()).length) break;
    await win.waitForTimeout(500);
  }
  return captions();
}
await win.locator('.tab[title="자막"]').click();
await win.waitForTimeout(300);
await win.locator('.capmode button', { hasText: '만들기' }).click();
const langOpts = await win.locator('#cap-lang option').count();
ok(langOpts >= 100, `말하는 언어 선택지 ${langOpts}개(자동 감지 포함)`);

const cases = Object.keys(SCRIPT).map((l) => [join(root, 'test-media', 'lang', `${l}.mp4`), l]).filter(([p]) => existsSync(p));
for (const a of process.argv.slice(2)) {
  const i = a.lastIndexOf(':');
  cases.push([a.slice(0, i), a.slice(i + 1)]);
}
for (const [path, lang] of cases) {
  const caps = await caption(path);
  const all = caps.map((c) => c.text).join(' / ');
  console.log(`[${lang}] ${caps.length}개: ${all.slice(0, 220)}`);
  const letters = all.replace(/[\s\p{P}\d]/gu, '').length;
  const inScript = (all.match(SCRIPT[lang]) || []).length;
  ok(caps.length >= 1 && inScript / Math.max(1, letters) > 0.8, `[${lang}] 자동 감지로 그 언어 글자로 받아 적힘(${inScript}/${letters})`);
  const words = caps.reduce((s, c) => s + c.words.length, 0);
  ok(words >= caps.length * 1.5, `[${lang}] 단어 단위로 나뉨(자막 ${caps.length}개 · 단어 ${words}개)`);
  const longest = Math.max(...caps.map((c) => Array.from(c.text).length));
  ok(longest <= (lang === 'th' || lang === 'hi' ? 34 : 24), `[${lang}] 자막 한 개가 너무 길지 않음(최대 ${longest}자)`);
  const mono = caps.every((c) => c.words.every((w, k) => w.t0 >= -0.01 && w.t1 <= c.dur + 0.3 && (k === 0 || w.t0 >= c.words[k - 1].t0)));
  ok(mono, `[${lang}] 단어 시각이 자막 안에서 앞으로만 감`);
  if (lang === 'ja' || lang === 'zh') ok(caps.every((c) => !/ /.test(c.text)), `[${lang}] 띄어쓰기 없는 언어에 공백을 끼워 넣지 않음`);
  if (lang === 'ja' || lang === 'zh' || lang === 'th') ok(caps.every((c) => c.words.map((w) => w.text).join('') === c.text.replace(/\s/g, '')), `[${lang}] 단어를 이으면 자막 글과 같음(강조 단위 일치)`);
}
await win.screenshot({ path: join(root, 'test-media', 'out', 'multilang.png') });
ok(errors.length === 0, `화면 오류 없음${errors.length ? ': ' + errors.join(' | ') : ''}`);
await app.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
