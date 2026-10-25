// 타임라인 여러 클립 선택 검사 — 합성 이벤트가 아니라 진짜 마우스(page.mouse)로 누르고 끈다
// (dispatchEvent 검증은 클릭 가로채기 결함을 못 잡음). 편집표: node scripts/make-test-pbedit.mjs
//   node scripts/verify-marquee.mjs [편집표]
import { _electron as electron } from 'playwright';
import { join } from 'node:path';
import { root, launchOpts } from './lib/env.mjs';

const pbedit = process.argv[2] || join(root, 'test-media', 'ci_test.pbedit');
let pass = 0, fail = 0;
const ok = (c, m) => (c ? (pass++, console.log('PASS', m)) : (fail++, console.log('FAIL', m)));
const app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1' } }));
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
await win.setViewportSize({ width: 1600, height: 1000 });
await win.waitForSelector('.app');
await win.evaluate((p) => window.__hanra.openPath(p), pbedit);
await win.waitForTimeout(2500);
// 한 화면에 다 보이게 확대 맞춤
await win.evaluate(() => {
  const s = window.__hanra.useEditor.getState();
  s.setZoom(120);
  document.querySelector('.tl-scroll').scrollLeft = 0;
});
await win.waitForTimeout(300);

const S = () => win.evaluate(() => {
  const s = window.__hanra.useEditor.getState();
  return { sel: s.selection, tracks: s.project.tracks.map((t) => ({ id: t.id, kind: t.kind, role: t.role, clips: t.clips.map((c) => ({ id: c.id, start: c.start, dur: c.duration })) })), time: s.time };
});
const laneBox = (i) => win.evaluate((i) => {
  const r = document.querySelectorAll('.tl-scroll [data-lane]')[i].getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
}, i);
const clipBoxes = () => win.evaluate(() => Array.from(document.querySelectorAll('.tl-scroll .clip')).map((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }));
const zoom = await win.evaluate(() => window.__hanra.useEditor.getState().zoom);
const scrollBox = await win.evaluate(() => { const r = document.querySelector('.tl-scroll').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });

let st = await S();
const lanes = st.tracks;
const mainIdx = lanes.findIndex((t) => t.role === 'main');
const total = lanes.reduce((a, t) => a + t.clips.length, 0);
console.log('트랙', lanes.length, '클립', total, '메인', mainIdx);

// 빈 곳: 메인 트랙에서 마지막 클립 뒤
const mb = await laneBox(mainIdx);
const mainEnd = Math.max(...lanes[mainIdx].clips.map((c) => c.start + c.dur));
const emptyX = mb.x + mainEnd * zoom + 60 - (await win.evaluate(() => document.querySelector('.tl-scroll').scrollLeft));

// 1) 메인 트랙 1.0~4.0초 구간을 사각형으로 끌기 → 메인 클립 중 그 구간에 걸친 것만 선택
const x = (t) => mb.x + t * zoom;
await win.mouse.move(emptyX, mb.y + mb.h / 2);
await win.mouse.down();
await win.mouse.up();
st = await S();
ok(st.sel.length === 0, '빈 곳 클릭 → 선택 해제');
ok(Math.abs(st.time - (emptyX - mb.x) / zoom) < 0.1, `빈 곳 클릭 → 재생 헤드 이동(${st.time.toFixed(2)}초)`);

// 오른쪽 빈 곳에서 왼쪽으로, 메인 트랙 줄만 지나게 끌어 1.0초까지
await win.mouse.move(emptyX, mb.y + mb.h * 0.5);
await win.mouse.down();
await win.mouse.move(emptyX - 40, mb.y + mb.h * 0.55, { steps: 4 });
const boxShown = await win.evaluate(() => !!document.querySelector('.timeline .marquee'));
await win.mouse.move(x(1.0), mb.y + mb.h * 0.6, { steps: 12 });
await win.mouse.up();
st = await S();
const expectMain = lanes[mainIdx].clips.filter((c) => c.start + c.dur > 1.0).map((c) => c.id).sort();
ok(boxShown, '끄는 동안 선택 사각형이 보임');
ok(JSON.stringify([...st.sel].sort()) === JSON.stringify(expectMain), `메인 트랙만 끌기 → 걸친 메인 클립 ${expectMain.length}개 선택(실제 ${st.sel.length})`);
ok(!(await win.evaluate(() => !!document.querySelector('.timeline .marquee'))), '놓으면 사각형 사라짐');
ok(await win.evaluate(() => /\d+개 선택/.test(document.querySelector('.tl-bar')?.textContent ?? '')), '도구 막대에 「N개 선택」 표시');

// 2) 여러 트랙을 세로로 덮어 끌기 → 그 시간 구간의 모든 트랙 클립
// 화면에 보이는 트랙들만(타임라인 높이가 모자라면 아래 트랙은 화면 밖)
const vis = [];
for (let i = 0; i < lanes.length; i++) {
  const b = await laneBox(i);
  if (b.y >= scrollBox.y + 20 && b.y + b.h <= scrollBox.y + scrollBox.h) vis.push(i);
}
const firstLane = await laneBox(vis[0]);
const lastLane = await laneBox(vis.at(-1));
console.log('보이는 트랙', vis.join(','));
await win.mouse.move(emptyX, lastLane.y + lastLane.h / 2);
await win.mouse.down();
await win.mouse.move(x(2.5), firstLane.y + 2, { steps: 15 });
await win.mouse.up();
st = await S();
const expectAll = vis.flatMap((i) => lanes[i].clips.filter((c) => c.start + c.dur > 2.5).map((c) => c.id)).sort();
ok(vis.length >= 3 && JSON.stringify([...st.sel].sort()) === JSON.stringify(expectAll), `트랙 ${vis.length}개를 세로로 덮어 끌기 → 2.5초 뒤에 걸친 ${expectAll.length}개 선택(실제 ${st.sel.length})`);

// 3) Shift 끌기 = 더하기: 먼저 메인 첫 클립만 선택 → Shift 로 다른 구간을 끌어 더함
const boxes = await clipBoxes();
const m0 = lanes[mainIdx].clips[0];
await win.mouse.click(x(m0.start + m0.dur / 2), mb.y + mb.h / 2);
st = await S();
ok(st.sel.length === 1 && st.sel[0] === m0.id, '클립 클릭 → 그 클립만 선택');
await win.keyboard.down('Shift');
await win.mouse.move(emptyX, mb.y + mb.h * 0.5);
await win.mouse.down();
await win.mouse.move(x(lanes[mainIdx].clips.at(-1).start + 0.1), mb.y + mb.h * 0.6, { steps: 10 });
await win.mouse.up();
await win.keyboard.up('Shift');
st = await S();
ok(st.sel.includes(m0.id) && st.sel.includes(lanes[mainIdx].clips.at(-1).id) && st.sel.length === 2, `Shift+끌기 → 기존 선택에 더함(${st.sel.length}개)`);

// 4) ⌘/Ctrl+클릭 = 빼기·넣기
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
await win.keyboard.down(mod);
await win.mouse.click(x(m0.start + m0.dur / 2), mb.y + mb.h / 2);
await win.keyboard.up(mod);
st = await S();
ok(!st.sel.includes(m0.id) && st.sel.length === 1, `${mod}+클릭 → 선택에서 빠짐`);
await win.keyboard.down(mod);
await win.mouse.click(x(m0.start + m0.dur / 2), mb.y + mb.h / 2);
await win.keyboard.up(mod);
st = await S();
ok(st.sel.includes(m0.id) && st.sel.length === 2, `${mod}+클릭 다시 → 다시 들어감`);

// 5) 여러 개 선택 상태에서 하나를 끌면 함께 이동(간격 유지)
await win.evaluate(() => window.__hanra.useEditor.setState({ snapping: false }));
const before = await S();
const selIds = [...before.sel];
const startsBefore = Object.fromEntries(before.tracks.flatMap((t) => t.clips).filter((c) => selIds.includes(c.id)).map((c) => [c.id, c.start]));
const last = lanes[mainIdx].clips.at(-1);
const lastNow = before.tracks[mainIdx].clips.find((c) => c.id === last.id);
const gx = x(lastNow.start + Math.min(0.5, lastNow.dur / 2));
await win.mouse.move(gx, mb.y + mb.h / 2);
await win.mouse.down();
await win.mouse.move(gx + 1.0 * zoom, mb.y + mb.h / 2, { steps: 10 });
await win.mouse.up();
const after = await S();
const deltas = after.tracks.flatMap((t) => t.clips).filter((c) => selIds.includes(c.id)).map((c) => c.start - startsBefore[c.id]);
ok(deltas.length === selIds.length && deltas.every((d) => Math.abs(d - deltas[0]) < 0.02) && Math.abs(deltas[0] - 1.0) < 0.1, `선택 ${selIds.length}개 함께 이동 ${deltas.map((d) => d.toFixed(2)).join(', ')}초`);
ok(after.sel.length === selIds.length, '이동 뒤에도 선택 유지');

// 6) 한 번에 되돌리기(끌기 한 번 = 실행 취소 한 번)
await win.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
await win.waitForTimeout(200);
const undone = await S();
const back = undone.tracks.flatMap((t) => t.clips).filter((c) => selIds.includes(c.id)).every((c) => Math.abs(c.start - startsBefore[c.id]) < 1e-3);
ok(back, '실행 취소 한 번에 모두 제자리');

// 7) 여러 개 선택에서 끌지 않고 클릭 → 그 클립만
await win.evaluate((ids) => window.__hanra.useEditor.getState().select(ids), selIds);
await win.mouse.click(x(m0.start + m0.dur / 2), mb.y + mb.h / 2);
st = await S();
ok(st.sel.length === 1 && st.sel[0] === m0.id, '여러 개 선택 중 그냥 클릭 → 그 클립만 선택');

// 8) Esc 로 해제, ⌘A 전체
await win.keyboard.press('Escape');
ok((await S()).sel.length === 0, 'Esc → 선택 해제');
await win.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
ok((await S()).sel.length === total, `⌘/Ctrl+A → 전체 ${total}개 선택`);

// 9) 잠긴 트랙은 끌어 선택되지 않음
await win.evaluate((i) => { const s = window.__hanra.useEditor.getState(); s.select([]); s.updateTrack(s.project.tracks[i].id, { locked: true }); }, mainIdx);
await win.mouse.move(emptyX, lastLane.y + lastLane.h / 2);
await win.mouse.down();
await win.mouse.move(x(0.05), firstLane.y + 2, { steps: 12 });
await win.mouse.up();
st = await S();
const lockedIds = lanes[mainIdx].clips.map((c) => c.id);
ok(st.sel.length > 0 && !st.sel.some((id) => lockedIds.includes(id)), `잠긴 트랙 클립은 안 잡힘(선택 ${st.sel.length}개)`);

// 10) 눈금자는 여전히 재생 헤드 끌기
const rb = await win.evaluate(() => { const r = document.querySelector('.tl-scroll .ruler').getBoundingClientRect(); return { x: r.x, y: r.y, h: r.height }; });
await win.mouse.move(rb.x + 0.5 * zoom, rb.y + rb.h / 2);
await win.mouse.down();
await win.mouse.move(rb.x + 3.0 * zoom, rb.y + rb.h / 2, { steps: 8 });
await win.mouse.up();
ok(Math.abs((await S()).time - 3.0) < 0.1, '눈금자 끌기 → 재생 헤드 따라감');

// 11) 오른쪽 가장자리 너머로 끌면 타임라인이 저절로 따라 굴러감
await win.evaluate(() => { const s = window.__hanra.useEditor.getState(); s.setZoom(400); document.querySelector('.tl-scroll').scrollLeft = 0; });
await win.waitForTimeout(200);
const fb = await laneBox(vis[0]);
await win.mouse.move(scrollBox.x + 200, fb.y + fb.h / 2);
await win.mouse.down();
await win.mouse.move(scrollBox.x + scrollBox.w - 5, fb.y + fb.h / 2, { steps: 10 });
await win.waitForTimeout(600);
const sl = await win.evaluate(() => document.querySelector('.tl-scroll').scrollLeft);
// 끄는 중 화면 사진
await win.screenshot({ path: join(root, 'test-media', 'out', 'marquee.png') });
await win.mouse.up();
ok(sl > 50, `가장자리 너머로 끌면 저절로 스크롤(${Math.round(sl)}px)`);

ok(errors.length === 0, `화면 오류 없음${errors.length ? ': ' + errors.join(' | ') : ''}`);
await app.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
