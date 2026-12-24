// 자동 자막 언어·스타일 검사: 화면에서 진짜로 누르는 흐름 그대로
//  ① 영어 영상 + 「자동 감지」 → 영어 자막(한글이 섞이면 실패: 예전엔 한국어로 고정돼 「한 장면, 한 장면」 같은 엉뚱한 한글이 나왔다)
//  ② 고른 스타일이 탭을 다녀와도 유지되고, 만들어진 자막이 그 스타일인지
//  ③ 한국어 영상은 자동 감지로도 한국어
//   node scripts/verify-caption-lang.mjs [영어영상] [한국어영상]
import { _electron as electron } from 'playwright';
import { join } from 'node:path';
import { root, launchOpts } from './lib/env.mjs';

const en = process.argv[2] || join(root, 'test-media', 'english_talk.mp4');
const ko = process.argv[3] || join(root, 'test-media', 'talk_landscape.mp4');
let pass = 0, fail = 0;
const ok = (c, m) => (c ? (pass++, console.log('PASS', m)) : (fail++, console.log('FAIL', m)));
const app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1' } }));
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
await win.setViewportSize({ width: 1600, height: 1000 });
await win.waitForSelector('.app');
await win.evaluate(() => { try { localStorage.removeItem('pbcut.captionPrefs'); } catch {} });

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
const openTab = async (name) => {
  await win.locator(`.tab[title="${name}"]`).click();
  await win.waitForTimeout(200);
};
const captions = () => win.evaluate(() => window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips.filter((c) => c.type === 'text' && c.caption)).map((c) => ({ text: c.text, preset: c.preset, font: c.style.font, color: c.style.color, start: c.start })));
const waitCaptions = async () => {
  for (let i = 0; i < 900; i++) {
    const busy = await win.evaluate(() => Object.keys(window.__hanra.useEditor.getState().jobs).some((k) => k.startsWith('cap-')));
    if (!busy && (await captions()).length) return;
    await win.waitForTimeout(500);
  }
};

// ① 영어 영상, 기본(자동 감지)
await loadOnly(en);
await openTab('자막');
const makeMode = async () => { await win.locator('.capmode button', { hasText: '만들기' }).click(); await win.waitForTimeout(150); }; // 자막이 있으면 「고치기」가 먼저 나온다
await makeMode();
const langDefault = await win.locator('#cap-lang').inputValue();
ok(langDefault === 'auto', `말하는 언어 기본값 = 자동 감지(${langDefault})`);
// 스타일 고르기: 「민트 박스」
if (!(await win.locator('.pgrid .preset', { hasText: '민트 박스' }).count())) await win.locator('button', { hasText: '모두 보기' }).first().click();
await win.locator('.pgrid .preset', { hasText: '민트 박스' }).first().click();
// 다른 탭에 갔다 오기
await openTab('텍스트');
await openTab('자막');
const pressed = await win.locator('.pgrid .preset[aria-pressed="true"] .nm').first().textContent();
ok(pressed === '민트 박스', `탭을 다녀와도 고른 스타일 유지(${pressed})`);
await win.locator('button', { hasText: /메인 트랙 자막 만들기|선택한 클립 자막 만들기/ }).first().click();
await waitCaptions();
let caps = await captions();
const enText = caps.map((c) => c.text).join(' ');
console.log('영어 자막', caps.length, '개:', enText.slice(0, 300));
ok(caps.length >= 3, `자막이 만들어짐(${caps.length}개)`);
ok(!/[가-힣]/.test(enText), '영어 영상에 한글이 섞이지 않음');
ok((enText.match(/[A-Za-z]+/g) || []).length >= 10, '영어 단어로 받아 적힘');
ok(caps.every((c) => c.preset === 'cap-mint'), `만들어진 자막이 고른 스타일(민트 박스): ${[...new Set(caps.map((c) => c.preset))].join(',')}`);
// 같은 문장이 줄줄이 되풀이되는 환각이 없는지
const rep = caps.filter((c, i) => i > 0 && c.text === caps[i - 1].text).length;
ok(rep === 0, `같은 자막 연속 반복 없음(${rep})`);

// ③ 한국어 영상, 자동 감지 → 한국어
await loadOnly(ko);
await makeMode();
await win.locator('button', { hasText: /메인 트랙 자막 만들기|선택한 클립 자막 만들기/ }).first().click();
await waitCaptions();
caps = await captions();
const koText = caps.map((c) => c.text).join(' ');
console.log('한국어 자막:', koText.slice(0, 200));
ok(/[가-힣]{4,}/.test(koText) && !/[A-Za-z]{4,}/.test(koText), '한국어 영상은 자동 감지로 한국어');

// 다시 켠 것처럼: 설정 저장 확인
const saved = await win.evaluate(() => JSON.parse(localStorage.getItem('pbcut.captionPrefs') || '{}'));
ok(saved.preset === 'cap-mint', `다시 켜도 스타일 기억(${JSON.stringify(saved)})`);
await win.screenshot({ path: join(root, 'test-media', 'out', 'caption-lang.png') });
ok(errors.length === 0, `화면 오류 없음${errors.length ? ': ' + errors.join(' | ') : ''}`);
await app.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
