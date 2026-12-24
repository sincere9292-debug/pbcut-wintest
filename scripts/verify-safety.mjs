// 「작업을 잃지 않는가 · 자른 결과가 맞는가 · 소리가 맞는가 · 밖으로 새지 않는가」 검사(2026-12-24 전수 점검에서 고친 것을 못 박는다)
//   node scripts/verify-safety.mjs      PBCUT_EXE=<설치본> 도 가능
import { _electron as electron } from 'playwright';
import { join, basename } from 'node:path';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { root, launchOpts, vbin } from './lib/env.mjs';

const T = (f) => join(root, 'test-media', f);
const work = mkdtempSync(join(tmpdir(), 'pbcut-safe-'));
const data = join(work, 'data');
let pass = 0, fail = 0;
const ok = (c, m) => (c ? (pass++, console.log('PASS', m)) : (fail++, console.log('FAIL', m)));
const errors = [];
let app, win;
async function start() {
  const o = launchOpts();
  app = await electron.launch({ ...o, args: [...o.args, `--user-data-dir=${data}`], env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1', PBCUT_ASK: '1', PBCUT_LOCK: '1' } });
  // 대화상자는 대답을 미리 정해 두고, 무엇을 물었는지 적어 둔다
  await app.evaluate(({ dialog }) => {
    globalThis.__ask = { log: [], answer: 0, save: null, open: null };
    dialog.showMessageBox = async (_w, o) => (globalThis.__ask.log.push((o ?? _w).message), { response: globalThis.__ask.answer });
    dialog.showSaveDialog = async () => ({ canceled: !globalThis.__ask.save, filePath: globalThis.__ask.save ?? '' });
    dialog.showOpenDialog = async () => ({ canceled: !globalThis.__ask.open, filePaths: globalThis.__ask.open ? [globalThis.__ask.open] : [] });
  });
  win = await app.firstWindow();
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.app .timeline', { timeout: 60000 });
}
const ask = (patch) => app.evaluate((_e, p) => { const l = globalThis.__ask.log.splice(0); Object.assign(globalThis.__ask, p); return l; }, patch ?? {});
const S = (f, a) => win.evaluate(f, a);
const wait = (ms) => win.waitForTimeout(ms);
await start();

// ---------- 1) 보안 ----------
{
  const pref = await app.evaluate(({ BrowserWindow }) => { const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(); return { sandbox: p.sandbox, iso: p.contextIsolation, node: p.nodeIntegration }; });
  ok(pref.sandbox === true && pref.iso !== false && !pref.node, `화면은 격리 상자 안에서 돈다 ${JSON.stringify(pref)}`);
  const url0 = win.url();
  const popup = await S(() => { const w = window.open('https://example.com'); return !!w; });
  await S(() => { const a = document.createElement('a'); a.href = 'https://example.com/'; document.body.append(a); a.click(); a.remove(); }).catch(() => {});
  await wait(500);
  ok(!popup && win.url() === url0, '새 창·다른 사이트로 넘어가기 막힘');
  ok(await S(() => new Promise((r) => { const s = document.createElement('script'); s.src = 'https://example.com/x.js'; s.onload = () => r(false); s.onerror = () => r(true); document.head.append(s); })), '밖의 스크립트는 실행되지 않는다');
  const probeUrl = await S(() => window.api.probe('http://127.0.0.1:9/a.mp4').then(() => 'ok', (e) => String(e.message)));
  ok(probeUrl !== 'ok', '프로젝트 파일 속 인터넷 주소를 영상처럼 열지 않는다');
  if (!process.env.PBCUT_EXE) {
    const html = readFileSync(join(root, 'out/renderer/index.html'), 'utf8');
    ok(!/ ws:/.test(html.match(/Content-Security-Policy"[^>]+/)?.[0] ?? ' ws:'), '배포본 접속 허용 목록에 개발용 주소가 없다');
  }
}

// ---------- 2) 저장 안 한 작업 지키기 ----------
const video = join(work, '원본 영상.mp4');
copyFileSync(T('vertical.mp4'), video);
await S(async (p) => { const h = window.__hanra; await h.importPaths([p], true); h.useEditor.getState().setName?.('내 작업'); }, video);
await wait(300);
const good = join(work, '다른 작업.hcut');
{
  const other = await S(() => { const p = structuredClone(window.__hanra.useEditor.getState().project); p.name = '다른 작업'; p.id = 'other'; return JSON.stringify(p); });
  writeFileSync(good, other);
  await S(() => window.__hanra.useEditor.getState().addText('잃으면 안 되는 글'));
  await ask({ answer: 2 });
  const r1 = await S((p) => window.__hanra.project.openPath(p), good);
  const kept = await S(() => JSON.stringify(window.__hanra.useEditor.getState().project).includes('잃으면 안 되는 글'));
  ok(r1 === false && kept && (await ask()).length === 1, '저장 안 한 작업이 있으면 묻고, 취소하면 그대로 남는다');
  await ask({ answer: 1 });
  const r2 = await S((p) => window.__hanra.project.openPath(p), good);
  const prev = existsSync(join(data, 'autosave-prev.hcut')) ? readFileSync(join(data, 'autosave-prev.hcut'), 'utf8') : '';
  ok(r2 === true && prev.includes('잃으면 안 되는 글'), '「저장 안 함」을 골라도 직전 작업은 복구용으로 보관된다');
  // 깨진 파일
  const cases = { '깨진 글자.hcut': '{"tracks":[', '빈 파일.hcut': '', '다른 것.hcut': '{"hello":1}', '숫자.hcut': '3' };
  const bad = [];
  for (const [n, body] of Object.entries(cases)) {
    writeFileSync(join(work, n), body);
    const r = await S(async (p) => { const E = window.__hanra.useEditor; const id = E.getState().project.id; const r = await window.__hanra.project.openPath(p); return r === false && E.getState().project.id === id && E.getState().toast?.kind === 'error'; }, join(work, n));
    if (!r) bad.push(n);
  }
  ok(!bad.length, `깨진 프로젝트 파일은 이유를 알리고 지금 작업을 지킨다 ${bad.join(',')}`);
  // 일부 칸이 빠진 옛 파일은 채워서 연다
  const part = JSON.parse(other); delete part.width; delete part.background; part.tracks[0].clips.push(null, { id: 'x' });
  writeFileSync(join(work, '빠진 칸.hcut'), JSON.stringify(part));
  ok(await S(async (p) => { const r = await window.__hanra.project.openPath(p); const q = window.__hanra.useEditor.getState().project; return r && q.width > 0 && !!q.background && q.tracks.every((t) => t.clips.every((c) => c && c.duration > 0)); }, join(work, '빠진 칸.hcut')), '칸이 빠지거나 깨진 클립이 섞인 파일도 고쳐서 연다');
}
{
  // 저장 창 취소 → 저장 안 됨 유지, 저장 → 표시 사라짐, 저장하는 사이 고친 것은 「저장 안 됨」으로 남음
  await S(() => { window.__hanra.useEditor.getState().addText('저장 시험'); window.__hanra.useEditor.setState({ projectPath: null }); });
  await ask({ save: null });
  const c = await S(() => window.__hanra.project.saveProject().then((r) => [r, window.__hanra.useEditor.getState().dirty]));
  const out = join(work, '저장본.hcut');
  await ask({ save: out });
  const s = await S(() => window.__hanra.project.saveProject().then((r) => [r, window.__hanra.useEditor.getState().dirty]));
  ok(c[0] === false && c[1] === true && s[0] === true && s[1] === false && existsSync(out), `저장 창을 취소하면 저장 안 됨이 남고, 저장하면 사라진다 ${JSON.stringify([c, s])}`);
  const mid = await S(async () => { const E = window.__hanra.useEditor; E.getState().addText('a'); const p = window.__hanra.project.saveProject(); E.getState().addText('저장 중에 넣은 글'); await p; return E.getState().dirty; });
  ok(mid === true, '저장하는 사이 고친 것이 있으면 「저장 안 됨」이 남는다');
  await S(() => window.__hanra.project.saveProject());
  ok(!readdirSync(work).some((f) => /\.tmp$/.test(f)), '임시 저장 파일이 남지 않는다');
}

// ---------- 3) 갑자기 꺼졌을 때 ----------
{
  await S(async () => { window.__hanra.useEditor.getState().addText('정전 직전 글'); await window.__hanra.project.autosaveNow(); });
  await wait(300);
  // 진짜 프로세스를 강제로 끄고 곧바로 다시 켠다(윈도우의 app.process() 는 감싼 cmd 라 그걸 끄면 PBCUT 은 살아 있다)
  process.kill(await app.evaluate(() => process.pid), 'SIGKILL');
  await start();
  await win.waitForSelector('.offer', { timeout: 8000 }).catch(() => {});
  const offered = await win.locator('.offer').count();
  await win.click('.offer button:has-text("이어서 하기")').catch(() => {});
  await wait(800);
  ok(offered === 1 && (await S(() => JSON.stringify(window.__hanra.useEditor.getState().project).includes('정전 직전 글'))), '꺼졌다 켜면 이어서 할지 묻고, 누르면 그대로 돌아온다');
  await S(() => location.reload()).catch(() => {});
  await win.waitForSelector('.app .timeline', { timeout: 30000 });
  ok(true, '화면 다시 불러오기가 막히지 않는다');
}

// ---------- 4) 원본이 옮겨졌을 때 ----------
{
  const moved = join(work, '옮긴 곳'); mkdirSync(moved);
  renameSync(video, join(moved, basename(video)));
  await ask({ answer: 1 });
  await S((p) => window.__hanra.project.openPath(p), good);
  await win.waitForFunction(() => Object.values(window.__hanra.useEditor.getState().project.media).some((m) => window.__hanra.relink.isMissing(m)), null, { timeout: 8000 }).catch(() => {});
  await win.click('.tab[title="미디어"]').catch(() => {});
  const btn = await win.locator('.mitem button:has-text("다시 찾기")').count();
  await ask({ open: join(moved, basename(video)) });
  await win.locator('.mitem button:has-text("다시 찾기")').first().click().catch(() => {});
  await win.waitForFunction(() => Object.values(window.__hanra.useEditor.getState().project.media).every((m) => m.status === 'ready'), null, { timeout: 30000 }).catch(() => {});
  const st = await S(() => Object.values(window.__hanra.useEditor.getState().project.media).map((m) => [m.status, m.path]));
  ok(btn === 1 && st.every((x) => x[0] === 'ready' && x[1].includes('옮긴 곳')), `옮긴 원본은 「다시 찾기」로 다시 이어진다 ${JSON.stringify(st.map((x) => x[0]))}`);
  renameSync(join(moved, basename(video)), video);
}

// ---------- 5) 내보내기가 기존 파일·원본을 망치지 않는다 ----------
{
  await ask({ answer: 1 });
  await S((p) => window.__hanra.project.openPath(p), good);
  await wait(500);
  const src0 = statSync(video).size;
  const r = await S(async (p) => { const h = window.__hanra; const pr = h.useEditor.getState().project; try { await h.exportProject(pr, { path: p, width: 360, height: 640, fps: 30, bitrate: 2e6, loudnorm: false, range: { a: 0, b: 1 } }, () => {}, new AbortController().signal); return 'done'; } catch (e) { return e.message; } }, video);
  ok(/원본/.test(r) && statSync(video).size === src0, `원본과 같은 이름으로는 내보내지 않는다(${r.slice(0, 30)}…)`);
  const old = join(work, '기존.mp4'); writeFileSync(old, 'OLD');
  const c = await S(async (p) => { const h = window.__hanra; const ac = new AbortController(); try { await h.exportProject(h.useEditor.getState().project, { path: p, width: 360, height: 640, fps: 30, bitrate: 2e6, loudnorm: false }, (g) => { if ((g.frame ?? 0) > 5) ac.abort(); }, ac.signal); return 'done'; } catch (e) { return e.name + ':' + e.message; } }, old);
  await wait(300);
  ok(readFileSync(old, 'utf8') === 'OLD' && !readdirSync(work).some((f) => f.includes('pbcut-part')), `도중에 취소하면 같은 이름의 기존 파일이 남고 찌꺼기도 없다(${c.slice(0, 40)})`);
  const d = await S(async (p) => { const h = window.__hanra; return h.exportProject(h.useEditor.getState().project, { path: p, width: 360, height: 640, fps: 30, bitrate: 2e6, loudnorm: false, range: { a: 0, b: 1 } }, () => {}, new AbortController().signal); }, old);
  ok(d === old && statSync(old).size > 5000, '끝까지 가면 새 영상으로 바뀐다');
  ok((await S((p) => window.api.freePath(p), old)) === join(work, '기존 (2).mp4'), '여러 개로 내보낼 때 같은 이름은 (2)를 붙인다');
}

// ---------- 6) 자르기·속도: 화면에 보이던 원본 위치가 그대로인가 ----------
{
  const r = await S(() => {
    const h = window.__hanra, E = h.useEditor, { sourceTime } = h.types;
    const p0 = structuredClone(E.getState().project);
    const mid = Object.values(p0.media).find((m) => m.kind === 'video').id;
    const out = {};
    const curve = { name: '시험', pts: [{ x: 0, v: 1 }, { x: 0.5, v: 1.8 }, { x: 1, v: 0.7 }] };
    const reset = (patch) => { E.getState().load(structuredClone(p0), null); E.getState().commit((p) => { for (const t of p.tracks) t.clips = []; }); const id = E.getState().placeMedia(mid, { start: 1 }); E.getState().updateClip(id, { in: 0.5, duration: 1.6, ...patch }); return id; };
    const clips = () => E.getState().project.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'media').sort((a, b) => a.start - b.start);
    const at = (t) => { const c = clips().find((c) => t >= c.start && t < c.start + c.duration); return c ? sourceTime(c, t) : null; };
    const probe = [1.05, 1.3, 1.62, 1.7, 1.95, 2.3, 2.55];
    const kinds = { 보통: {}, '2배속': { speed: 1.5 }, 거꾸로: { reverse: true }, '거꾸로+배속': { reverse: true, speed: 1.4 }, '속도 곡선': { speedCurve: curve }, '거꾸로+곡선': { reverse: true, speedCurve: curve } };
    for (const [n, patch] of Object.entries(kinds)) {
      const id = reset(patch);
      const before = probe.map(at);
      E.getState().select([id]); E.getState().splitAt(1.66);
      const a1 = probe.map(at);
      const err1 = Math.max(...before.map((x, i) => Math.abs(x - a1[i])));
      // 왼쪽 지우고 당기기: 남은 부분은 원래 보이던 그대로
      const id2 = reset(patch); E.getState().select([id2]); E.getState().setTime(1.66); E.getState().cutSide('left');
      const first = clips()[0]; const err2 = Math.abs(sourceTime(first, first.start + 0.29) - before[4]);
      out[n] = [clips().length, +err1.toFixed(4), +err2.toFixed(4), +first.start.toFixed(3)];
    }
    // 잠근 트랙은 지워지지도 잘리지도 않는다
    const id = reset({}); const tr = E.getState().project.tracks.find((t) => t.clips.some((c) => c.id === id)).id;
    E.getState().updateTrack(tr, { locked: true }); E.getState().select([id]); E.getState().deleteSelected(); E.getState().splitAt(1.7); E.getState().cutSide('left');
    out.locked = clips().length === 1 && clips()[0].id === id && clips()[0].duration === 1.6;
    // 속도를 바꾸면 길이가 맞춰지고, 되돌리면 원래대로
    const id3 = reset({}); E.getState().retime(id3, { speed: 2 }); const d2 = clips()[0].duration; E.getState().undo(); out.retime = [d2, clips()[0].duration];
    // 단어 시각이 있는 자막을 나누면 단어도 나뉜다
    E.getState().commit((p) => { for (const t of p.tracks) t.clips = []; });
    const tx = E.getState().addText('무릎을 펴고 천천히 내려오세요', 'basic', { start: 0, duration: 2 });
    E.getState().updateClip(tx, { words: [{ t0: 0, t1: 0.5, text: '무릎을' }, { t0: 0.5, t1: 1, text: '펴고' }, { t0: 1, t1: 1.5, text: '천천히' }, { t0: 1.5, t1: 2, text: '내려오세요' }] });
    E.getState().select([tx]); E.getState().splitAt(1);
    const tt = E.getState().project.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'text').sort((a, b) => a.start - b.start);
    out.words = tt.map((c) => [c.text, c.words?.map((w) => [w.text, +w.t0.toFixed(2)])]);
    E.getState().load(p0, null);
    return out;
  });
  for (const n of ['보통', '2배속', '거꾸로', '거꾸로+배속', '속도 곡선', '거꾸로+곡선']) ok(r[n][1] < 0.012 && r[n][2] < 0.012, `자른 뒤에도 같은 장면(${n}) 나누기 오차 ${r[n][1]}초 · 왼쪽 지우기 오차 ${r[n][2]}초`);
  ok(r.locked, '잠근 트랙은 지우기·나누기가 먹지 않는다');
  ok(Math.abs(r.retime[0] - 0.8) < 1e-6 && Math.abs(r.retime[1] - 1.6) < 1e-6, `2배속이면 길이 절반, 되돌리면 원래대로 ${r.retime}`);
  ok(r.words.length === 2 && r.words[1][1]?.[0]?.[1] === 0, `자막을 나누면 단어 시각도 나뉜다 ${JSON.stringify(r.words)}`);
}

// ---------- 7) 소리: 배속해도 목소리 높이 그대로 · 거꾸로 소리 ----------
{
  const r = await S(async () => {
    const { stretch } = window.__hanra.lib.stretch;
    const sr = 48000, f0 = 220;
    const src = new Float32Array(sr * 3); for (let i = 0; i < src.length; i++) src[i] = 0.4 * Math.sin((2 * Math.PI * f0 * i) / sr) + 0.2 * Math.sin((2 * Math.PI * f0 * 3 * i) / sr);
    const power = (x, f, a, n) => { let re = 0, im = 0; for (let i = 0; i < n; i++) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); re += w * x[a + i] * Math.cos((2 * Math.PI * f * i) / sr); im += w * x[a + i] * Math.sin((2 * Math.PI * f * i) / sr); } return 10 * Math.log10((re * re + im * im) / (n * n) + 1e-12); };
    const o = {};
    for (const sp of [0.5, 1.5, 2]) { const n = Math.round((sr * 2.4) / sp); const t0 = performance.now(); const [y] = stretch([src], sr, n, (t) => t * sp); const a = Math.floor(n / 3); let clicks = 0; for (let i = 1; i < n; i++) if (Math.abs(y[i] - y[i - 1]) > 0.09) clicks++; o[sp] = { len: y.length === n, keep: power(y, f0, a, 16384 > n - a ? n - a : 16384), wrong: power(y, f0 * sp, a, 16384 > n - a ? n - a : 16384), clicks, ms: Math.round(performance.now() - t0) }; }
    return o;
  });
  ok(Object.values(r).every((x) => x.len && x.keep - x.wrong > 30 && x.clicks === 0), `배속해도 목소리 높이가 그대로(0.5·1.5·2배) ${JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, `+${(v.keep - v.wrong).toFixed(0)}dB 튐 ${v.clicks} ${v.ms}ms`])))}`);
  const rev = await S(async (p) => {
    const h = window.__hanra; await h.importPaths([p], false);
    const m = Object.values(h.useEditor.getState().project.media).find((x) => x.path === p);
    const q = await window.api.reverseAudio(m.audioWav);
    return { dur: q.duration, src: m.duration, path: q.path, wav: m.audioWav };
  }, T('speech.wav'));
  const pcm = (f) => { const b = readFileSync(f); const i = b.indexOf('data') + 8; return new Int16Array(b.buffer.slice(b.byteOffset + i, b.byteOffset + i + ((b.length - i) & ~3))); };
  const A = pcm(rev.wav), B = pcm(rev.path); let bad = 0; const F = Math.min(A.length, B.length) / 2; for (let k = 0; k < 2000; k++) { const i = Math.floor((k / 2000) * F); if (Math.abs(A[i * 2] - B[B.length - 2 - i * 2]) > 2) bad++; }
  ok(Math.abs(A.length - B.length) <= 4 && bad === 0, `거꾸로 미리듣기 소리가 원본을 정확히 뒤집은 것(길이 ${rev.dur.toFixed(2)}초 · 어긋남 ${bad})`);
}

// ---------- 보조 파일: 도중에 취소해도 반쪽짜리를 다시 쓰지 않는다 ----------
{
  const long = join(work, '긴 소리.wav'), empty = join(work, '빈 소리.wav');
  const ff = (a) => spawnSync(vbin('ffmpeg'), ['-v', 'error', '-y', ...a]);
  ff(['-f', 'lavfi', '-i', 'sine=f=300:d=1500', '-ac', '2', '-ar', '48000', long]);
  ff(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '0.02', empty]);
  const r = await S(async (p) => {
    const one = window.api.transcribe('cancel-1', p, {}).then(() => 'done', (e) => String(e.message));
    await new Promise((r) => setTimeout(r, 60)); await window.api.cancelJob('cancel-1'); return one;
  }, long);
  const dir = join(data, 'cache', 'whisper'); const files = existsSync(dir) ? readdirSync(dir).flatMap((d) => readdirSync(join(dir, d)).map((f) => [f, statSync(join(dir, d, f)).size])) : [];
  ok(r !== 'done' && files.every(([f, n]) => f !== 'mono16k.wav' || n > 40e6) && !files.some(([f]) => f.includes('pbcut-part')), `자막을 준비하다 취소하면 반쪽 소리 파일이 남지 않는다 ${JSON.stringify(files)}`);
  const e = await S((p) => window.api.transcribe('empty-1', p, {}).then((x) => x.length, (e) => String(e.message)), empty);
  ok(e === 0, `소리가 빈 파일도 오류 없이 「말 없음」으로 끝난다(${e})`);
  const f = await S(async (p) => { const a = await Promise.all([1, 1, 1, 1].map((t) => window.api.frameAt(p, t, 200).catch((e) => 'ERR ' + e.message))); return new Set(a).size === 1 && !a[0].startsWith('ERR'); }, video);
  ok(f, '같은 장면 사진을 동시에 네 번 부탁해도 한 번만 만들어 모두 받는다');
}

// ---------- 앱을 한 번 더 켜면(파일 두 번 누르기) 새로 뜨지 않고 켜져 있는 창이 연다 ----------
{
  await S(() => window.__hanra.useEditor.setState({ dirty: false }));
  const f = join(work, '두번 켜기.hcut'); const j = JSON.parse(readFileSync(good, 'utf8')); j.name = '두번 켜기'; writeFileSync(f, JSON.stringify(j));
  const exe = await app.evaluate(() => process.execPath);
  const o = launchOpts();
  const t0 = Date.now();
  const r = spawnSync(exe, [...o.args, `--user-data-dir=${data}`, f], { env: { ...process.env, PBCUT_LOCK: '1', PBCUT_NO_UPDATE_CHECK: '1' }, timeout: 20000 });
  await win.waitForFunction(() => window.__hanra.useEditor.getState().project.name === '두번 켜기', null, { timeout: 8000 }).catch(() => {});
  ok(r.status === 0 && (await S(() => window.__hanra.useEditor.getState().project.name)) === '두번 켜기', `앱을 또 켜면 바로 꺼지고(${Date.now() - t0}ms) 켜져 있던 창이 그 파일을 연다`);
}

// ---------- 켜져 있는 쪽이 답하지 못하면(멈춤·꺼지는 중) 조용히 끝내지 않고 기다렸다 켠다 ----------
if (process.platform !== 'win32') {
  const o = launchOpts(); const exe = await app.evaluate(() => process.execPath);
  const d2 = join(work, 'data2'); mkdirSync(d2);
  const env = { ...process.env, PBCUT_LOCK: '1', PBCUT_NO_UPDATE_CHECK: '1' };
  const run = () => spawn(exe, [...o.args, `--user-data-dir=${d2}`], { env, stdio: 'ignore' });
  const a = run(); await new Promise((r) => setTimeout(r, 2500));
  a.kill('SIGTERM'); const b = run(); let bExit = null; b.once('exit', (c) => (bExit = c));
  await new Promise((r) => setTimeout(r, 5000));
  ok(a.exitCode !== null || a.signalCode !== null, '먼저 켠 쪽은 꺼졌다'); ok(bExit === null, '끄자마자 다시 켜도 켜진다');
  b.kill('SIGKILL');
}

// ---------- 8) 창 닫기: 저장 안 한 작업·돌고 있는 내보내기 ----------
{
  const alive = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length).catch(() => 0);
  const close = async () => { await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close()).catch(() => {}); await new Promise((r) => setTimeout(r, 900)); };
  await S(() => { window.__hanra.useEditor.getState().addText('닫기 전 글'); });
  await wait(300);
  await ask({ answer: 2 });
  await close();
  const q = await ask();
  ok((await alive()) === 1 && q.some((x) => /저장할까요/.test(x)), `저장 안 하고 닫으면 묻고, 취소하면 창이 남는다(${q.join(' / ')})`);
  await S(() => window.api.setUnsaved({ dirty: false, busy: 1, name: '' }));
  await ask({ answer: 0 });
  await close();
  const q2 = await ask();
  ok((await alive()) === 1 && q2.some((x) => /내보내는 중/.test(x)), '내보내는 중에 닫으면 묻고, 계속하면 창이 남는다');
  await S(() => window.api.setUnsaved({ dirty: true, busy: 0, name: '마지막' }));
  await ask({ answer: 1 });
  await close();
  ok((await alive()) === 0, '「저장 안 함」을 고르면 닫힌다');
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
