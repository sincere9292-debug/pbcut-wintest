// 화면·조작 검사(2026-12-24 전수 점검에서 고친 것): 창·슬라이더·우클릭 메뉴·자막 고치기·시작 화면·결과 카드·작은 화면. 진짜 마우스·키보드로 누른다
//   node scripts/verify-ui2.mjs
import { _electron as electron } from 'playwright';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { root, launchOpts } from './lib/env.mjs';

const work = mkdtempSync(join(tmpdir(), 'pbcut-ui2-'));
let pass = 0, fail = 0;
const ok = (c, m) => (c ? (pass++, console.log('PASS', m)) : (fail++, console.log('FAIL', m)));
const o = launchOpts();
const app = await electron.launch({ ...o, args: [...o.args, `--user-data-dir=${join(work, 'data')}`], env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1' } });
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
await win.setViewportSize({ width: 1366, height: 768 });
await win.waitForSelector('.app .timeline', { timeout: 60000 });
const S = (f, a) => win.evaluate(f, a);
const wait = (ms) => win.waitForTimeout(ms);
const key = (k) => win.keyboard.press(k);
const st = () => S(() => { const s = window.__hanra.useEditor.getState(); return { sel: s.selection, time: s.time, past: s.past.length, clips: s.project.tracks.flatMap((t) => t.clips.map((c) => ({ id: c.id, type: c.type, start: c.start, dur: c.duration, speed: c.speed, muted: c.muted, text: c.text, opacity: c.opacity, scale: c.scale }))) }; });

// ---------- 1) 시작 화면 ----------
{
  await wait(300);
  const b = await S(() => { const w = document.querySelector('.welcome'), r = w.getBoundingClientRect(); return { cards: [...w.querySelectorAll('.wc-card')].map((c) => { const q = c.getBoundingClientRect(); return { top: q.top - r.top, bottom: r.bottom - q.bottom, y: q.top }; }), over: w.scrollHeight - w.clientHeight }; });
  ok(b.cards.length === 3 && b.cards.every((c) => c.top >= 0 && c.bottom >= 0 && c.y === b.cards[0].y) && b.over <= 1, '1366×768 에서 시작 카드 세 개가 한 줄로 다 보인다');
}
await S((p) => window.__hanra.openPath(p), join(root, 'test-media/ci_test.pbedit'));
await wait(1500);
ok((await win.locator('.welcome').count()) === 0, '작업을 열면 시작 화면이 사라진다');
await S(() => { const E = window.__hanra.useEditor; E.setState({ toast: null }); E.getState().setZoom(140); E.getState().setTime(1.2); });

// ---------- 2) 작은 화면 ----------
{
  const t = await S(() => { const tabs = [...document.querySelectorAll('.tab')]; const box = document.querySelector('.tabs').getBoundingClientRect(); return { n: tabs.length, hidden: tabs.filter((x) => x.getBoundingClientRect().bottom > box.bottom + 1).length, small: tabs.filter((x) => parseFloat(getComputedStyle(x).fontSize) < 11).length, page: document.documentElement.scrollWidth - innerWidth }; });
  ok(t.n >= 14 && t.hidden === 0 && t.small === 0 && t.page <= 0, `1366×768 에서 왼쪽 탭 ${t.n}개가 이름까지 모두 보인다(가려짐 ${t.hidden} · 작은 글씨 ${t.small})`);
  const cut = await S(() => [...document.querySelectorAll('.seg button, .btn')].filter((b) => b.offsetParent && b.scrollWidth > b.clientWidth + 2).map((b) => b.textContent.trim()).slice(0, 5));
  ok(!cut.length, `단추 글자가 잘리지 않는다 ${cut.join(',')}`);
  const tiny = await S(() => { const bad = new Set(); for (const e of document.querySelectorAll('.app *')) if (e.offsetParent && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 10.5) bad.add(e.className || e.tagName); return [...bad]; });
  ok(!tiny.length, `너무 작은 글씨가 없다 ${tiny.join(',')}`);
}

// ---------- 3) 슬라이더 숫자 칸 ----------
{
  const id = await S(() => { const E = window.__hanra.useEditor; const c = E.getState().project.tracks.find((t) => t.role === 'main').clips[0]; E.getState().select([c.id]); return c.id; });
  await wait(300);
  const num = win.locator('.inspector input[aria-label="불투명도 값"]');
  const val = () => S((id) => window.__hanra.useEditor.getState().find(id).clip.transform.opacity, id);
  await num.click(); await win.keyboard.type('5'); const mid = await val(); await win.keyboard.type('0'); await key('Enter'); const v1 = await val();
  ok(mid === 1 && Math.abs(v1 - 0.5) < 1e-6, `숫자를 치는 동안은 그대로, Enter 에 50% 로 적용(치는 중 ${mid} → ${v1})`);
  await num.click(); await win.keyboard.type('9'); await key('Escape'); ok(Math.abs((await val()) - 0.5) < 1e-6, 'Esc 로 되돌리기');
  await num.click(); await key('ArrowUp'); await key('Shift+ArrowUp'); const v2 = await val(); ok(v2 > 0.5 && v2 <= 1, `↑ 로 조금씩 올리기(${v2})`);
  await num.click(); await win.keyboard.type('900'); await key('Enter'); ok((await val()) === 1, '범위를 넘으면 끝값으로');
  // 치다가 다른 클립을 누르면 원래 클립에 적용된다
  const other = await S((id) => window.__hanra.useEditor.getState().project.tracks.find((t) => t.role === 'main').clips.find((c) => c.id !== id)?.id, id);
  await num.click(); await win.keyboard.type('30');
  await win.locator(`[data-clip="${other}"]`).click({ position: { x: 14, y: 20 } });
  const two = await S(([a, b]) => { const E = window.__hanra.useEditor.getState(); return [E.find(a).clip.transform.opacity, E.find(b).clip.transform.opacity, E.selection[0] === b]; }, [id, other]);
  ok(Math.abs(two[0] - 0.3) < 1e-6 && two[1] === 1 && two[2], `치던 숫자가 다른 클립에 들어가지 않는다 ${JSON.stringify(two)}`);
}

// ---------- 4) 우클릭 메뉴 ----------
{
  const c0 = await st();
  const main = await S(() => window.__hanra.useEditor.getState().project.tracks.find((t) => t.role === 'main').clips.map((c) => c.id));
  await S((id) => { const E = window.__hanra.useEditor.getState(); const c = E.find(id).clip; E.setTime(c.start + c.duration / 2); E.select([]); }, main[0]);
  await win.locator(`[data-clip="${main[0]}"]`).click({ button: 'right', position: { x: 20, y: 20 } });
  await win.waitForSelector('.ctx');
  const m = await S(() => { const r = document.querySelector('.ctx').getBoundingClientRect(); return { inside: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, items: document.querySelectorAll('.ctx > button').length, sel: window.__hanra.useEditor.getState().selection }; });
  ok(m.inside && m.items >= 8 && m.sel[0] === main[0], `우클릭하면 그 클립이 골라지고 메뉴가 화면 안에 뜬다(${m.items}가지)`);
  await key('s'); ok((await st()).clips.length === c0.clips.length, '메뉴가 떠 있을 때 단축키가 뒤에서 먹지 않는다');
  await win.click('.ctx button:has-text("재생 헤드에서 자르기")');
  const c1 = await st(); ok(c1.clips.length === c0.clips.length + 1 && (await win.locator('.ctx').count()) === 0, '메뉴에서 자르기');
  await win.locator(`[data-clip="${main[0]}"]`).click({ button: 'right', position: { x: 8, y: 20 } });
  await win.click('.ctx-speed button:has-text("2x")'); ok((await st()).clips.find((c) => c.id === main[0]).speed === 2, '메뉴에서 2배속');
  await win.locator(`[data-clip="${main[0]}"]`).click({ button: 'right', position: { x: 8, y: 20 } });
  await key('Escape'); ok((await win.locator('.ctx').count()) === 0, 'Esc 로 메뉴 닫기');
}

// ---------- 5) 창: Esc·Tab·뒤의 단축키 ----------
{
  const before = await st();
  await S((ids) => window.__hanra.useEditor.getState().select(ids), [before.clips[0].id]);
  await win.click('.top button:has-text("내보내기")'); await win.waitForSelector('.modal');
  await key('Delete'); ok((await st()).clips.length === before.clips.length, '창이 떠 있을 때 Delete 를 눌러도 뒤의 클립이 지워지지 않는다');
  let out = 0; for (let i = 0; i < 45; i++) { await key('Tab'); if (!(await S(() => !!document.activeElement?.closest('.modal')))) out++; }
  ok(out === 0, 'Tab 으로 창 밖에 나가지 않는다');
  const f = await S(() => { const r = document.querySelector('.modal').getBoundingClientRect(); const b = [...document.querySelectorAll('.m-foot .btn')].map((x) => x.getBoundingClientRect()); return r.top >= 0 && r.bottom <= innerHeight && b.every((x) => x.bottom <= innerHeight && x.top > r.top); });
  ok(f, '768 높이에서도 내보내기 단추가 늘 보인다');
  await S(() => (document.querySelector('.modal details.adv').open = true)); await wait(100);
  ok(await S(() => { const b = [...document.querySelectorAll('.m-foot .btn')].at(-1).getBoundingClientRect(); return b.bottom <= innerHeight && document.elementFromPoint(b.x + 5, b.y + 5)?.closest('.m-foot') !== null; }), '고급을 펼쳐도 아래 단추가 가려지지 않는다');
  await key('Escape'); ok((await win.locator('.modal').count()) === 0, 'Esc 로 창 닫기');
  ok(await S(() => document.activeElement?.textContent.includes('내보내기')), '닫으면 누르던 단추로 돌아간다');
  await S(() => document.activeElement.blur());
}

// ---------- 6) 내보내기 창에서 진짜 내보내기 ----------
{
  const out = join(work, '완성.mp4');
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, out);
  await win.click('.top button:has-text("내보내기")'); await win.waitForSelector('.modal');
  await win.click('.modal button:text-is("720p")');
  await win.click('.m-foot button.primary');
  await win.waitForSelector('.ex-done, .ex-msg.bad', { timeout: 60000 });
  await wait(700);
  const d = await S(() => ({ done: !!document.querySelector('.ex-done'), thumb: document.querySelector('.ex-done img')?.naturalWidth ?? 0, again: [...document.querySelectorAll('.m-foot .btn')].some((b) => b.textContent.includes('다시 내보내기')) }));
  ok(d.done && d.thumb > 0 && d.again, `끝나면 장면 사진과 함께 저장 위치가 나오고 바로 다시 내보낼 수 있다 ${JSON.stringify(d)}`);
  await win.click('.modal button:text-is("1080p")'); await wait(100);
  ok((await win.locator('.ex-done').count()) === 0 && (await win.locator('.m-foot button.primary').textContent()).trim() === '내보내기', '설정을 바꾸면 다시 「내보내기」가 된다');
  // 취소
  await win.click('.m-foot button.primary'); await win.waitForSelector('.m-foot .btn.danger'); await wait(250); await win.click('.m-foot .btn.danger');
  await win.waitForSelector('.ex-msg', { timeout: 15000 }); ok((await win.locator('.ex-msg.bad').count()) === 0 && (await win.locator('.ex-msg').textContent()).includes('취소했습니다'), '취소는 오류처럼 보이지 않는다');
  await key('Escape');
}

// ---------- 7) 자막 고치기 ----------
{
  await S(() => { const E = window.__hanra.useEditor; E.getState().commit((p) => { const t = p.tracks.find((t) => t.role === 'caption'); const c0 = t.clips[0]; t.clips = Array.from({ length: 120 }, (_, i) => ({ ...structuredClone(c0), id: 'cc' + i, start: i, duration: 0.95, text: `무릎을 펴고 ${i}번`, words: [{ t0: 0, t1: 0.3, text: '무릎을' }, { t0: 0.3, t1: 0.6, text: '펴고' }, { t0: 0.6, t1: 0.95, text: `${i}번` }] })); }); E.getState().setTime(0); });
  await win.click('.tab[title="자막"]'); await wait(300);
  ok((await win.locator('.cap-row').count()) === 120, '자막이 있으면 고치기 목록이 먼저 나온다');
  await win.locator('[data-cap="cc3"] textarea').click(); const t3 = (await st()).time;
  ok(Math.abs(t3 - 3.01) < 0.02, `글 칸을 누르면 그 자막 화면으로 간다(${t3.toFixed(2)}초)`);
  await win.locator('[data-cap="cc3"] textarea').fill('무릎을 천천히 펴고 3번');
  const w = await S(() => window.__hanra.useEditor.getState().find('cc3').clip.words.map((x) => [x.text, +x.t0.toFixed(2), +x.t1.toFixed(2)]));
  ok(w.length === 4 && w[0][1] === 0 && w[3][0] === '3번' && w[3][1] === 0.6 && w.every((x, i) => x[2] > x[1] && (!i || x[1] >= w[i - 1][2] - 1e-6)), `단어를 끼워 넣어도 안 고친 단어의 시각은 그대로 ${JSON.stringify(w)}`);
  await key('Enter'); ok(await S(() => document.activeElement?.closest('[data-cap]')?.dataset.cap === 'cc4'), 'Enter 로 다음 자막');
  await S(() => { document.activeElement.blur(); window.__hanra.useEditor.getState().setTime(100.3); }); await wait(300);
  ok(await S(() => { const r = document.querySelector('[data-cap="cc100"]').getBoundingClientRect(), b = document.querySelector('.panel')?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight }; return r.top >= b.top - 1 && r.bottom <= b.bottom + 1 && document.querySelector('[data-cap="cc100"]').classList.contains('on'); }), '재생 위치의 자막이 목록에서 따라온다');
  ok(await S(() => { const el = document.querySelector('.tl-scroll'); const s = window.__hanra.useEditor.getState(); const x = s.time * s.zoom; return x >= el.scrollLeft && x <= el.scrollLeft + el.clientWidth; }), '멀리 옮기면 타임라인도 재생 헤드를 따라온다');
}

// ---------- 8) 결과 카드·작업 취소·알림 ----------
{
  const r = await S(async () => { const h = window.__hanra, E = h.useEditor; const id = 'job-x'; let hit = ''; E.getState().setJob(id, { label: '시험', msg: '도는 중', ratio: 0.3, cancel: true }); h.lib.results.addResult({ kind: 'ok', title: '완성: 시험', path: '/x' }); E.getState().notify('Error: 취소됨', 'error'); const t = E.getState().toast; void hit; await new Promise((q) => setTimeout(q, 200)); return { cancel: !!document.querySelector('.job .btn'), card: !!document.querySelector('.job.result.ok'), kind: t.kind, text: t.text }; });
  ok(r.cancel && r.card && r.kind === 'info', `작업 취소 단추·결과 카드가 있고, 취소는 오류로 알리지 않는다 ${JSON.stringify(r)}`);
  await win.click('.jobs-fold'); ok((await win.locator('.job .bar').count()) === 0, '진행 카드를 접을 수 있다');
  await win.click('.job.result .x'); ok((await win.locator('.job.result').count()) === 0, '결과 카드 닫기');
  await S(() => window.__hanra.useEditor.getState().setJob('job-x', null));
}

// ---------- 9) 윈도우 표기·재생 중 다시 그리기 ----------
{
  const r = await S(() => { const f = window.__hanra.lib.os.osText; return [f('⌘/Ctrl+클릭', false), f('⇧⌘Z', false), f('⌘E', false), f('Finder에서', false), f('⌘E', true)]; });
  ok(r.join('|') === 'Ctrl+클릭|Ctrl+Shift+Z|Ctrl+E|파일 탐색기에서|⌘E', `윈도우에서는 윈도우 말로 ${r.join(' ')}`);
  const mac = await S(() => { const w = document.createTreeWalker(document.body, 4); const out = []; while (w.nextNode()) if (/내 맥/.test(w.currentNode.textContent)) out.push(w.currentNode.textContent); return out; });
  ok(!mac.length, '「내 맥」 같은 말이 없다');
  // 재생 중에는 키프레임 없는 속성 칸을 다시 그리지 않는다
  const n = await S(async () => { const E = window.__hanra.useEditor; const c = E.getState().project.tracks.find((t) => t.role === 'main').clips[0]; E.getState().updateClip(c.id, { keyframes: {} }); E.getState().select([c.id]); E.getState().setTime(c.start); await new Promise((r) => setTimeout(r, 400)); let n = 0; const mo = new MutationObserver((l) => (n += l.length)); mo.observe(document.querySelector('.inspector'), { subtree: true, childList: true, characterData: true, attributes: true }); E.getState().setPlaying(true); await new Promise((r) => setTimeout(r, 700)); E.getState().setPlaying(false); mo.disconnect(); return n; });
  ok(n < 20, `재생 중 오른쪽 칸을 헛되이 다시 그리지 않는다(변화 ${n}번)`);
}
ok(errors.length === 0, `화면 오류 0건 ${errors.slice(0, 3).join(' | ')}`);
const left = await app.evaluate(() => process.pid).catch(() => 0);
await app.evaluate(({ app }) => app.quit()).catch(() => {});
await new Promise((r) => setTimeout(r, 2500));
const still = (() => { try { return left > 0 && process.kill(left, 0); } catch { return false; } })();
ok(!still, '끄면 PBCUT 이 남지 않는다');
if (still) process.kill(left, 'SIGKILL');
try { rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.log('임시 폴더를 다 지우지 못함', e.code); }
console.log(`\n${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
