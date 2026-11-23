// 타임라인·편집 조작(캡컷 9.8 프로 수준) 검증: 트림 도구 4종, In/Out 내보내기, J/K/L 셔틀, 여러 타임라인·중첩,
// 눈금자·가이드·스냅·안전영역, 단축키 설정, 솔로·트랙 높이. 정답을 아는 합성 재료로 수치를 잰다.
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';

const fx = join(root, 'test-media', 'pro');
const out = join(root, 'test-media', 'out');
mkdirSync(fx, { recursive: true });
mkdirSync(out, { recursive: true });
const FF = vbin('ffmpeg');
const ff = (...a) => execFileSync(FF, ['-v', 'error', '-y', ...a]);
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};
const near = (a, b, tol = 0.02) => Math.abs(a - b) <= tol;
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const want = (k) => !only || only.test(k);

// ---------- 재료 ----------
const scenes = join(fx, 'scenes.mp4'); // 0~2초 testsrc2, 2~4초 빨강, 4~6초 만델브로
if (!existsSync(scenes))
  ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=2:r=30', '-f', 'lavfi', '-i', 'color=c=red:s=640x360:d=2:r=30', '-f', 'lavfi', '-i', 'mandelbrot=s=640x360:r=30', '-filter_complex', '[2]trim=duration=2,setpts=PTS-STARTPTS[m];[0][1][m]concat=n=3:v=1:a=0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', scenes);
const red = join(fx, 'red.png');
if (!existsSync(red)) ff('-f', 'lavfi', '-i', 'color=c=0xd02020:s=320x320', '-frames:v', '1', red);
const blue = join(fx, 'blue.png');
if (!existsSync(blue)) ff('-f', 'lavfi', '-i', 'color=c=0x2050d0:s=320x320', '-frames:v', '1', blue);
const clicks = join(fx, 'click120.wav');
if (!existsSync(clicks)) ff('-f', 'lavfi', '-i', "aevalsrc='if(lt(mod(t,0.5),0.03),sin(2*PI*1000*t)*0.9,0)':s=48000:d=12", '-ac', '2', clicks);
const song = join(fx, 'song.wav');
if (!existsSync(song)) ff('-f', 'lavfi', '-i', 'sine=frequency=330:duration=12', '-ac', '2', song);

const probeDur = (f) => +execFileSync(vbin('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString();
/** 영상 파일의 t 초 프레임에서 (fx,fy) 비율 위치 픽셀 */
function framePx(file, t, fx_ = 0.5, fy_ = 0.5) {
  const info = execFileSync(vbin('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).toString().trim().split(',').map(Number);
  const [w, h] = info;
  const buf = execFileSync(FF, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 });
  const i = (Math.round(fy_ * h) * w + Math.round(fx_ * w)) * 3;
  return [buf[i], buf[i + 1], buf[i + 2]];
}
const isRed = (c) => c[0] > 150 && c[1] < 90 && c[2] < 90;
const isBlue = (c) => c[2] > 150 && c[0] < 90;

const app = await electron.launch(launchOpts());
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && !/odml\.pa\.googleapis/.test(m.text()) && errors.push(m.text()));
await win.waitForSelector('.app');
await win.setViewportSize({ width: 1500, height: 900 }).catch(() => {});
const S = (fn, arg) => win.evaluate(fn, arg);
const pix = (pts) =>
  win.evaluate(
    `(async (pts) => { await new Promise((r) => setTimeout(r, 500)); const c = document.querySelector('.stage canvas'); const g = c.getContext('2d'); return pts.map(([x, y]) => Array.from(g.getImageData(Math.round(x * c.width), Math.round(y * c.height), 1, 1).data.slice(0, 3))); })(${JSON.stringify(pts)})`,
  );

// 프로젝트 초기화(미디어는 유지)
const resetProject = (aspect = '16:9') =>
  S((aspect) => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    const p = structuredClone(st.project);
    for (const t of p.tracks) {
      t.clips = [];
      delete t.solo;
      delete t.h;
      t.muted = false;
      t.locked = false;
    }
    delete p.sequences;
    delete p.activeSeq;
    delete p.inPoint;
    delete p.outPoint;
    delete p.guides;
    p.markers = [];
    p.magnet = false;
    st.load(p, null);
    st.setAspect(aspect);
    st.setZoom(60);
    h.useProUi.setState({ tool: 'select', rate: 1, rulers: false });
  }, aspect);

/** 메인 트랙에 scenes.mp4 조각 세 개: A(0~2, in 0) B(2~4, in 2) C(4~6, in 4) */
const buildABC = () =>
  S(async ({ scenes }) => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    const [mid] = await h.importPaths([scenes]);
    const main = h.useEditor.getState().project.tracks.find((t) => t.role === 'main');
    const mk = (start, inn) => {
      const id = h.useEditor.getState().placeMedia(mid, { trackId: main.id, start });
      h.useEditor.getState().updateClip(id, { in: inn, duration: 2 }, false);
      return id;
    };
    const ids = [mk(0, 0), mk(2, 2), mk(4, 4)];
    h.useEditor.getState().select([]);
    return { ids, main: main.id, mid };
  }, { scenes });
const clipsOf = () =>
  S(() => {
    const st = window.__hanra.useEditor.getState();
    return st.project.tracks.find((t) => t.role === 'main').clips.map((c) => ({ id: c.id, start: c.start, dur: c.duration, in: c.in }));
  });
// 순수 함수를 commit 안에서 부른다(실제 편집 경로와 같다)
const edit = (op, args) =>
  S(({ op, args }) => {
    const h = window.__hanra;
    let r;
    h.useEditor.getState().commit((p) => {
      r = h.trimTools[op](p, ...args);
    });
    return r;
  }, { op, args });

// ==================== 1) 트림 도구 ====================
if (want('trim')) {
  await resetProject();
  const { ids } = await buildABC();
  const [A, B, C] = ids;
  let c = await clipsOf();
  ok('setup: A B C = 0/2/4, in 0/2/4, dur 2', c.length === 3 && c.every((x, i) => near(x.start, i * 2) && near(x.in, i * 2) && near(x.dur, 2)), JSON.stringify(c));

  // 슬립: 위치·길이 그대로, in 만 변함
  const sres = await edit('slip', [B, 0.5]); // 오른쪽으로 0.5초 끌기 = 앞 장면이 들어와 in 이 0.5 줄어든다
  c = await clipsOf();
  ok('slip: start·duration unchanged, in 2 → 1.5', near(c[1].start, 2) && near(c[1].dur, 2) && near(c[1].in, 1.5) && near(sres, 0.5), JSON.stringify(c[1]));
  ok('slip: neighbours untouched', near(c[0].dur, 2) && near(c[2].start, 4) && near(c[2].in, 4), JSON.stringify([c[0], c[2]]));
  await edit('slip', [B, -10]); // 원본 끝 한계: in+2 <= 6 → in 4
  c = await clipsOf();
  ok('slip clamps at source end (in = 4)', near(c[1].in, 4) && near(c[1].start, 2), JSON.stringify(c[1]));
  await edit('slip', [B, 10]);
  c = await clipsOf();
  ok('slip clamps at source start (in = 0)', near(c[1].in, 0), JSON.stringify(c[1]));
  // 슬립이 화면을 실제로 바꾼다(빨강 장면을 in=2 로 두면 빨강, 슬립 뒤 아니다)
  await S((B) => {
    const st = window.__hanra.useEditor.getState();
    st.commit((p) => void (p.tracks.find((t) => t.role === 'main').clips.find((x) => x.id === B).in = 2));
    st.setTime(2.5);
  }, B);
  const settle = async (want_) => {
    let c_ = [0, 0, 0];
    for (let i = 0; i < 12; i++) {
      c_ = (await pix([[0.5, 0.5]]))[0];
      if (want_(c_)) break;
      await S(() => window.__hanra.useEditor.getState().setTime(window.__hanra.useEditor.getState().time + 0.001));
    }
    return c_;
  };
  const before = await settle(isRed);
  await edit('slip', [B, 1]);
  await S(() => window.__hanra.useEditor.getState().setTime(2.5));
  const after = await settle((c_) => !isRed(c_));
  ok('slip changes the picture (red scene → other scene)', isRed(before) && !isRed(after), `${before} → ${after}`);

  // 슬라이드: B 를 +0.5초, A 끝 +0.5, C 시작 +0.5(in +0.5), 전체 끝 그대로
  await resetProject();
  const r2 = await buildABC();
  const [A2, B2, C2] = r2.ids;
  await edit('slide', [B2, 0.5]);
  c = await clipsOf();
  ok('slide +0.5: B.start 2.5, B.dur 2', near(c[1].start, 2.5) && near(c[1].dur, 2), JSON.stringify(c[1]));
  ok('slide: A.dur 2.5 (end follows), C.start 4.5 / in 4.5 / dur 1.5', near(c[0].dur, 2.5) && near(c[2].start, 4.5) && near(c[2].in, 4.5) && near(c[2].dur, 1.5), JSON.stringify([c[0], c[2]]));
  ok('slide: total end unchanged (6.0)', near(c[2].start + c[2].dur, 6));
  const dBig = await edit('slide', [B2, -10]);
  c = await clipsOf();
  ok('slide clamps: A keeps >= 1 frame, B moves left', c[0].dur >= 1 / 30 - 1e-6 && c[0].dur < 0.1 && near(c[1].start, c[0].dur) && dBig < 0, `A.dur=${c[0].dur} B.start=${c[1].start}`);

  // 롤: 경계 이동, 합친 길이 그대로
  await resetProject();
  const r3 = await buildABC();
  const [A3, B3] = r3.ids;
  await edit('roll', [A3, B3, 1.5]);
  c = await clipsOf();
  ok('roll to 1.5: A.dur 1.5, B.start 1.5, B.in 1.5, B.dur 2.5', near(c[0].dur, 1.5) && near(c[1].start, 1.5) && near(c[1].in, 1.5) && near(c[1].dur, 2.5), JSON.stringify(c));
  ok('roll: total length unchanged (A.start+...=6)', near(c[0].start, 0) && near(c[1].start + c[1].dur, 4) && near(c[2].start + c[2].dur, 6));
  await edit('roll', [A3, B3, 3]);
  c = await clipsOf();
  ok('roll to 3: A.dur 3 (source allows 0..6 → ok), B.dur 1', near(c[0].dur, 3) && near(c[1].dur, 1) && near(c[1].start, 3), JSON.stringify(c));

  // 리플 트림
  await resetProject();
  const r4 = await buildABC();
  const [, B4] = r4.ids;
  await edit('rippleTrim', [B4, 'end', 3.0]);
  c = await clipsOf();
  ok('ripple trim end 4→3: B.dur 1, C.start 3 (pulled), total 5', near(c[1].dur, 1) && near(c[2].start, 3) && near(c[2].start + c[2].dur, 5), JSON.stringify(c));
  await edit('rippleTrim', [B4, 'start', 2.5]);
  c = await clipsOf();
  ok('ripple trim start +0.5: B.start stays 2, in 2.5, dur 0.5, C.start 2.5', near(c[1].start, 2) && near(c[1].in, 2.5) && near(c[1].dur, 0.5) && near(c[2].start, 2.5), JSON.stringify(c[1]) + JSON.stringify(c[2]));
  await edit('rippleTrim', [B4, 'end', 3.5]);
  c = await clipsOf();
  ok('ripple extend end: C pushed back', near(c[1].dur, 1.5) && near(c[2].start, 3.5), JSON.stringify(c));

  // ----- 실제 화면 조작(도구 버튼 + 마우스 드래그) -----
  const drag = async (sel, dx, which = 'center') => {
    // 창이 작게 열리면(윈도우 CI) 타임라인이 낮아 메인 트랙이 화면 밖 — 먼저 그 클립이 보이게 스크롤
    await win.$eval(sel, (el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
    await win.waitForTimeout(150);
    const box = await (await win.$(sel)).boundingBox();
    const x = which === 'left' ? box.x + 3 : which === 'right' ? box.x + box.width - 3 : box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await win.mouse.move(x, y);
    await win.mouse.down();
    await win.mouse.move(x + dx / 2, y, { steps: 3 });
    await win.mouse.move(x + dx, y, { steps: 3 });
    await win.mouse.up();
    await win.waitForTimeout(150);
  };
  const laneClip = (main, i) => `.lane[data-lane="${main}"] .clip:nth-child(${i + 1})`;
  await resetProject();
  const r5 = await buildABC();
  await win.click('[data-tool="slip"]');
  await drag(laneClip(r5.main, 1), 60); // 1초(60px/s) 오른쪽으로
  c = await clipsOf();
  ok('UI slip drag +1s: B.start 2, dur 2, in 1', near(c[1].start, 2) && near(c[1].dur, 2) && near(c[1].in, 1, 0.08), JSON.stringify(c[1]));
  await resetProject();
  const r6 = await buildABC();
  await win.click('[data-tool="roll"]');
  await drag(`${laneClip(r6.main, 1)} .h.l`, 30, 'left'); // B 왼쪽 가장자리를 0.5초 오른쪽으로
  c = await clipsOf();
  ok('UI roll drag: boundary +0.5 (A.dur 2.5, B.start 2.5), total end 6', near(c[0].dur, 2.5, 0.08) && near(c[1].start, 2.5, 0.08) && near(c[2].start + c[2].dur, 6), JSON.stringify(c));
  await resetProject();
  const r7 = await buildABC();
  await win.click('[data-tool="ripple"]');
  await drag(`${laneClip(r7.main, 1)} .h.r`, -60, 'right');
  c = await clipsOf();
  ok('UI ripple drag -1s: B.dur 1, C pulled to 3', near(c[1].dur, 1, 0.08) && near(c[2].start, 3, 0.08), JSON.stringify(c));
  await resetProject();
  const r8 = await buildABC();
  await win.click('[data-tool="slide"]');
  await drag(laneClip(r8.main, 1), 30);
  c = await clipsOf();
  ok('UI slide drag +0.5s: B.start 2.5, A.dur 2.5', near(c[1].start, 2.5, 0.08) && near(c[0].dur, 2.5, 0.08), JSON.stringify(c));
  // 도구 단축키
  await win.click('[data-tool="select"]');
  await win.keyboard.press('y');
  ok('key Y selects slip tool', (await S(() => window.__hanra.useProUi.getState().tool)) === 'slip');
  await win.keyboard.press('v');
  ok('key V selects select tool', (await S(() => window.__hanra.useProUi.getState().tool)) === 'select');
}

// ==================== 2) In / Out ====================
if (want('inout')) {
  await resetProject();
  const { ids } = await buildABC(); // 6초
  void ids;
  await S(() => window.__hanra.useEditor.getState().setTime(1));
  await win.keyboard.press('i');
  await S(() => window.__hanra.useEditor.getState().setTime(3.5));
  await win.keyboard.press('o');
  let pr = await S(() => ({ a: window.__hanra.useEditor.getState().project.inPoint, b: window.__hanra.useEditor.getState().project.outPoint }));
  ok('I / O keys set In=1, Out=3.5', near(pr.a, 1, 0.01) && near(pr.b, 3.5, 0.01), JSON.stringify(pr));
  ok('timeline shows In/Out band + flags', (await win.$$('.io-band')).length === 1 && (await win.$$('.io-flag')).length === 2);
  const range = await S(() => window.__hanra.shuttle.inOutRange(window.__hanra.useEditor.getState().project));
  ok('inOutRange = 1..3.5', range && near(range.a, 1) && near(range.b, 3.5), JSON.stringify(range));
  const f = join(out, 'tlpro-inout.mp4');
  rmSync(f, { force: true });
  await S(async ({ f }) => {
    const h = window.__hanra;
    const p = h.useEditor.getState().project;
    const r = h.shuttle.inOutRange(p);
    await h.exportProject(p, { path: f, width: 640, height: 360, fps: 30, bitrate: 4e6, loudnorm: false, range: r }, () => {}, new AbortController().signal);
  }, { f });
  const d = probeDur(f);
  ok('In~Out export length = 2.5s (±0.1)', near(d, 2.5, 0.1), `${d}s`);
  // 내보내기 창: In~Out 선택지
  await win.keyboard.press('Control+e');
  await win.waitForSelector('.modal');
  const ioBtn = await win.$('.modal .seg button:has-text("In~Out")');
  ok('export dialog has In~Out range, enabled & preselected', !!ioBtn && (await ioBtn.isEnabled()) && (await ioBtn.getAttribute('aria-pressed')) === 'true', ioBtn ? await ioBtn.textContent() : 'none');
  const sumText = await win.textContent('.modal');
  ok('export dialog length follows In~Out (≈2.5s, not the 6s total)', /길이 0:0[23]/.test(sumText), (sumText.match(/길이[^·]*/) || [''])[0]);
  await win.keyboard.press('Escape');
  await win.click('.modal-back', { position: { x: 5, y: 5 }, force: true }).catch(() => {});
  await win.waitForTimeout(200);
  await win.keyboard.press('x');
  pr = await S(() => ({ a: window.__hanra.useEditor.getState().project.inPoint, b: window.__hanra.useEditor.getState().project.outPoint }));
  ok('X clears In/Out', pr.a === undefined && pr.b === undefined, JSON.stringify(pr));
  // In 만 찍으면 끝까지
  await S(() => window.__hanra.useEditor.getState().setTime(4));
  await win.keyboard.press('i');
  const r2 = await S(() => window.__hanra.shuttle.inOutRange(window.__hanra.useEditor.getState().project));
  ok('In only → 4..end(6)', r2 && near(r2.a, 4) && near(r2.b, 6), JSON.stringify(r2));
  await S(() => window.__hanra.useEditor.getState().setTime(2));
  await win.keyboard.press('o'); // Out(2) <= In(4): In 은 지워지고 Out 만 남는다
  const r3 = await S(() => window.__hanra.shuttle.inOutRange(window.__hanra.useEditor.getState().project));
  ok('Out before In drops In → 0..2', r3 && near(r3.a, 0) && near(r3.b, 2), JSON.stringify(r3));
}

// ==================== 3) J / K / L 셔틀 ====================
if (want('shuttle')) {
  await resetProject();
  await buildABC();
  const U = () => S(() => ({ rate: window.__hanra.useProUi.getState().rate, playing: window.__hanra.useEditor.getState().playing, pr: window.__hanra.player.rate, t: window.__hanra.useEditor.getState().time }));
  await S(() => window.__hanra.useEditor.getState().setTime(0));
  const seq = [];
  for (const k of ['l', 'l', 'l', 'l']) {
    await win.keyboard.press(k);
    await win.waitForTimeout(80);
    const u = await U();
    seq.push(u.playing ? u.pr : 0);
  }
  ok('L ×4 → player rate 1, 2, 4, 4 (capped)', seq.join() === '1,2,4,4', seq.join());
  await win.keyboard.press('j');
  await win.waitForTimeout(80);
  let u = await U();
  ok('J while forward → reverse -1', u.pr === -1 && u.playing, JSON.stringify(u));
  await win.keyboard.press('j');
  await win.waitForTimeout(80);
  u = await U();
  ok('J again → -2', u.pr === -2, JSON.stringify(u));
  await win.keyboard.press('k');
  await win.waitForTimeout(120);
  u = await U();
  ok('K stops, rate back to 1', !u.playing && u.pr === 1 && u.rate === 1, JSON.stringify(u));
  // 시간이 배속대로 흐른다
  const measure = async (key, times, ms, startT) => {
    await S((t) => window.__hanra.useEditor.getState().setTime(t), startT);
    await win.waitForTimeout(150);
    for (let i = 0; i < times; i++) await win.keyboard.press(key);
    const t0 = (await U()).t;
    const w0 = Date.now();
    await win.waitForTimeout(ms);
    const t1 = (await U()).t;
    const w1 = Date.now();
    await win.keyboard.press('k');
    await win.waitForTimeout(100);
    return (t1 - t0) / ((w1 - w0) / 1000);
  };
  const v1 = await measure('l', 1, 700, 0);
  const v2 = await measure('l', 2, 700, 0);
  const v4 = await measure('l', 3, 600, 0);
  ok('timeline speed ≈ 1× / 2× / 4×', near(v1, 1, 0.25) && near(v2, 2, 0.45) && near(v4, 4, 0.9), `${v1.toFixed(2)} ${v2.toFixed(2)} ${v4.toFixed(2)}`);
  const vr = await measure('j', 1, 700, 5);
  ok('J plays backwards ≈ -1×', near(vr, -1, 0.3), vr.toFixed(2));
  // K 누른 채 L/J = 한 프레임
  await S(() => window.__hanra.useEditor.getState().setTime(2));
  await win.waitForTimeout(100);
  await win.keyboard.down('k');
  await win.keyboard.press('l');
  u = await U();
  const stepF = u.t - 2;
  await win.keyboard.press('j');
  u = await U();
  await win.keyboard.up('k');
  ok('K+L = +1 frame (1/30s), K+J = back 1 frame, no playback', near(stepF, 1 / 30, 0.002) && near(u.t, 2, 0.002) && !u.playing, `${stepF.toFixed(4)} → ${u.t.toFixed(4)}`);
}

// ==================== 4) 여러 타임라인·중첩 ====================
if (want('seq')) {
  await resetProject();
  const r = await S(async ({ red, blue }) => {
    const h = window.__hanra;
    const [bid] = await h.importPaths([blue]);
    const [rid] = await h.importPaths([red]);
    const main = () => h.useEditor.getState().project.tracks.find((t) => t.role === 'main');
    // 타임라인 1: 파랑 3초
    const c1 = h.useEditor.getState().placeMedia(bid, { trackId: main().id, start: 0 });
    h.useEditor.getState().updateClip(c1, { fit: 'cover', duration: 3 }, false);
    h.useEditor.getState().commit((p) => void (p.background = { mode: 'color', color: '#000000', blur: 40 }));
    return { bid, rid };
  }, { red, blue });
  // 탭 UI
  ok('one timeline tab at first', (await win.$$('.seq-tab')).length === 1);
  await win.click('.seq-add');
  await win.waitForTimeout(150);
  ok('+ adds a tab and switches to the empty timeline', (await win.$$('.seq-tab')).length === 2 && (await S(() => window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).length)) === 0);
  // 타임라인 2: 빨강 2초(0~2) + 타임라인 1 중첩(2초 자리)
  await S(async ({ rid }) => {
    const h = window.__hanra;
    const main = h.useEditor.getState().project.tracks.find((t) => t.role === 'main');
    const c = h.useEditor.getState().placeMedia(rid, { trackId: main.id, start: 0 });
    h.useEditor.getState().updateClip(c, { fit: 'cover', duration: 2 }, false);
    h.useEditor.getState().setTime(2);
  }, r);
  const firstId = await S(() => window.__hanra.useEditor.getState().project.sequences[0].id);
  const nid = await S((id) => window.__hanra.sequences.nestSequence(id), firstId);
  ok('nestSequence returns a clip id', !!nid);
  const info = await S(() => {
    const st = window.__hanra.useEditor.getState();
    const main = st.project.tracks.find((t) => t.role === 'main');
    return main.clips.map((c) => ({ name: c.name, start: c.start, dur: c.duration, nested: !!c.nested }));
  });
  ok('nested clip: starts at 2, length 3, marked nested', info.length === 2 && info[1].nested && near(info[1].start, 2) && near(info[1].dur, 3, 0.1), JSON.stringify(info));
  // 미리보기 픽셀: t=1 빨강, t=3.5 파랑(중첩 영상)
  await S(() => window.__hanra.useEditor.getState().setTime(1));
  const pv1 = (await pix([[0.5, 0.5]]))[0];
  await S(() => window.__hanra.useEditor.getState().setTime(3.5));
  await win.waitForTimeout(600);
  const pv2 = (await pix([[0.5, 0.5]]))[0];
  ok('preview: red part then nested blue part', isRed(pv1) && isBlue(pv2), `${pv1} / ${pv2}`);
  // 내보내기(현재 타임라인 = 2번): 길이 5초, 프레임 픽셀
  const f2 = join(out, 'tlpro-seq2.mp4');
  await S(async ({ f }) => {
    const h = window.__hanra;
    await h.exportProject(h.useEditor.getState().project, { path: f, width: 640, height: 360, fps: 30, bitrate: 4e6, loudnorm: false }, () => {}, new AbortController().signal);
  }, { f: f2 });
  const d2 = probeDur(f2);
  const e1 = framePx(f2, 1), e2 = framePx(f2, 3.5);
  ok('export current timeline (2): 5s, frame@1 red, frame@3.5 blue (nested visible)', near(d2, 5, 0.15) && isRed(e1) && isBlue(e2), `${d2}s ${e1} ${e2}`);
  // 1번으로 전환: 내용이 돌아오고 내보내기는 3초
  await win.click('.seq-tab:nth-child(1)');
  await win.waitForTimeout(150);
  const t1 = await S(() => window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).map((c) => c.name));
  ok('switch back to timeline 1: only its clip (no nested)', t1.length === 1, JSON.stringify(t1));
  const f1 = join(out, 'tlpro-seq1.mp4');
  await S(async ({ f }) => {
    const h = window.__hanra;
    await h.exportProject(h.useEditor.getState().project, { path: f, width: 640, height: 360, fps: 30, bitrate: 4e6, loudnorm: false }, () => {}, new AbortController().signal);
  }, { f: f1 });
  const d1 = probeDur(f1);
  ok('export current timeline (1): 3s, blue', near(d1, 3, 0.15) && isBlue(framePx(f1, 1)), `${d1}s`);
  // 이름 바꾸기(두 번 누르기)
  await win.dblclick('.seq-tab:nth-child(1)');
  await win.fill('.seq-tab .seq-name', '본편');
  await win.keyboard.press('Enter');
  const names = await S(() => window.__hanra.sequences.seqList(window.__hanra.useEditor.getState().project).map((s) => s.name));
  ok('rename tab by double-click', names[0] === '본편', JSON.stringify(names));
  // 복제
  await win.click('button:has-text("복제")');
  await win.waitForTimeout(150);
  const dup = await S(() => {
    const st = window.__hanra.useEditor.getState();
    return { n: st.project.sequences.length, names: st.project.sequences.map((s) => s.name), clips: st.project.tracks.flatMap((t) => t.clips).length, ids: st.project.tracks.flatMap((t) => t.clips).map((c) => c.id) };
  });
  const origIds = await S(() => window.__hanra.useEditor.getState().project.sequences[0].tracks.flatMap((t) => t.clips).map((c) => c.id));
  ok('duplicate: 3 tabs, copy named 본편 복사, clips copied with new ids', dup.n === 3 && dup.names[2] === '본편 복사' && dup.clips === 1 && !origIds.includes(dup.ids[0]), JSON.stringify(dup.names));
  // 삭제(복사본)
  win.once('dialog', (d) => d.accept());
  await win.click('button:has-text("삭제"):not([disabled])');
  await win.waitForTimeout(200);
  const afterDel = await S(() => window.__hanra.useEditor.getState().project.sequences.map((s) => s.name));
  ok('delete current timeline → 2 tabs left', afterDel.length === 2 && !afterDel.includes('본편 복사'), JSON.stringify(afterDel));
  // 저장·불러오기: 파일로 저장한 뒤 열면 타임라인이 그대로
  const hcut = join(out, 'tlpro-seq.hcut');
  const before = await S(() => {
    const p = window.__hanra.useEditor.getState().project;
    return { names: p.sequences.map((s) => s.name), active: p.activeSeq, mine: p.tracks.flatMap((t) => t.clips).length, other: p.sequences.find((s) => s.id !== p.activeSeq).tracks.flatMap((t) => t.clips).length };
  });
  await S(async ({ hcut }) => window.api.saveProject(hcut, JSON.stringify(window.__hanra.useEditor.getState().project, null, 1)), { hcut });
  await resetProject();
  await S(async ({ hcut }) => window.__hanra.openPath(hcut), { hcut });
  await win.waitForTimeout(300);
  const reopened = await S(() => {
    const p = window.__hanra.useEditor.getState().project;
    return { names: p.sequences?.map((s) => s.name), active: p.activeSeq, mine: p.tracks.flatMap((t) => t.clips).length, other: p.sequences?.find((s) => s.id !== p.activeSeq)?.tracks.flatMap((t) => t.clips).length };
  });
  ok('save → open .hcut keeps both timelines, names, active, clips', JSON.stringify(reopened) === JSON.stringify(before), `${JSON.stringify(before)} vs ${JSON.stringify(reopened)}`);
  // 원본(본편)을 고치면 중첩 클립이 「원본 바뀜」, 새로고침하면 해소
  const nestedInfo = await S(() => {
    const h = window.__hanra;
    const p = h.useEditor.getState().project;
    const c = p.tracks.flatMap((t) => t.clips).find((x) => x.nested);
    return { id: c?.id, seq: c?.nested.seqId, host: p.activeSeq, stale: c ? h.sequences.nestedStale(p, c) : null };
  });
  ok('nested clip not stale right after nesting (after reopen)', !!nestedInfo.id && nestedInfo.stale === false, JSON.stringify(nestedInfo));
  await S((n) => {
    const h = window.__hanra;
    h.sequences.switchSequence(n.seq);
    h.useEditor.getState().commit((p) => void (p.tracks.find((t) => t.role === 'main').clips[0].duration = 1.5));
    h.sequences.switchSequence(n.host);
  }, nestedInfo);
  const staleAfter = await S((n) => {
    const h = window.__hanra;
    const p = h.useEditor.getState().project;
    const c = p.tracks.flatMap((t) => t.clips).find((x) => x.id === n.id);
    return !!c && h.sequences.nestedStale(p, c);
  }, nestedInfo);
  ok('editing the source timeline marks the nested clip stale', staleAfter === true);
  await S((n) => window.__hanra.sequences.refreshNested(n.id), nestedInfo);
  const fresh = await S((n) => {
    const h = window.__hanra;
    const p = h.useEditor.getState().project;
    const c = p.tracks.flatMap((t) => t.clips).find((x) => x.id === n.id);
    return { stale: h.sequences.nestedStale(p, c), dur: c.duration };
  }, nestedInfo);
  ok('refreshNested re-renders: not stale, length 1.5', fresh.stale === false && near(fresh.dur, 1.5, 0.1), JSON.stringify(fresh));
}

// ==================== 5) 눈금자·가이드·스냅·안전영역 ====================
if (want('guide')) {
  // 순수 계산
  const g = await S(() => {
    const sb = window.__hanra.guides.snapBox;
    const guides = [{ id: 'a', axis: 'v', pos: 405 }, { id: 'b', axis: 'h', pos: 1000 }];
    return {
      edge: sb({ cx: 300, cy: 500, w: 200, h: 100 }, guides, 1080, 1920, 8), // 오른쪽 변 400 → 가이드 405
      center: sb({ cx: 545, cy: 500, w: 100, h: 100 }, [], 1080, 1920, 8), // 가운데 540
      left: sb({ cx: 105, cy: 500, w: 200, h: 100 }, [], 1080, 1920, 8), // 왼쪽 변 5 → 0
      far: sb({ cx: 300, cy: 500, w: 100, h: 100 }, guides, 1080, 1920, 8),
      hline: sb({ cx: 300, cy: 1004, w: 100, h: 100 }, guides, 1080, 1920, 8), // 가운데 y 1004 → 가로 가이드 1000
    };
  });
  ok('snapBox: edge→guide(405, dx +5)', g.edge.vx === 405 && near(g.edge.dx, 5, 1e-6), JSON.stringify(g.edge));
  ok('snapBox: center→540, left edge→0', g.center.vx === 540 && near(g.center.dx, -5, 1e-6) && g.left.vx === 0 && near(g.left.dx, -5, 1e-6));
  ok('snapBox: nothing within threshold → no snap', g.far.vx === null && g.far.dx === 0 && g.far.hy === null, JSON.stringify(g.far));
  ok('snapBox: horizontal guide y=1000', g.hline.hy === 1000 && near(g.hline.dy, -4, 1e-6), JSON.stringify(g.hline));

  // 실제 화면: 눈금자 켜고 눈금자에서 끌어 가이드 만들기 → 텍스트를 끌어 붙이기
  await resetProject('9:16');
  const tid = await S(() => {
    const h = window.__hanra;
    const id = h.useEditor.getState().addText('가이드 테스트', 'basic', { start: 0, duration: 5 });
    h.useEditor.getState().select([id]);
    h.useEditor.getState().setTime(1);
    return id;
  });
  await win.waitForTimeout(500);
  ok('rulers hidden by default', (await win.$$('.stage-ruler')).length === 0);
  await win.click('button[aria-label="눈금자 표시"]');
  ok('ruler button shows rulers', (await win.$$('.stage-ruler')).length === 2);
  const stage = await (await win.$('.stage')).boundingBox();
  const pw = 1080, ph = 1920;
  const sc = stage.width / pw;
  const lr = await (await win.$('.stage-ruler.left')).boundingBox();
  // 세로 가이드를 화면 x=700 위치에 만든다
  const gx = stage.x + 700 * sc;
  await win.mouse.move(lr.x + 5, stage.y + 300);
  await win.mouse.down();
  await win.mouse.move(gx - 30, stage.y + 300, { steps: 4 });
  await win.mouse.move(gx, stage.y + 300, { steps: 3 });
  await win.mouse.up();
  const guides = await S(() => window.__hanra.useEditor.getState().project.guides ?? []);
  ok('drag from left ruler creates a vertical guide at ≈700', guides.length === 1 && guides[0].axis === 'v' && near(guides[0].pos, 700, 6), JSON.stringify(guides));
  const gpos = guides[0].pos;
  // 텍스트 핸들 박스를 끌어 오른쪽 변을 가이드 근처(3px)에 놓는다 → 가이드에 붙어야 한다
  const getB = () => S((id) => window.__hanra.player.bounds.get(id), tid);
  await win.waitForTimeout(300);
  let b = await getB();
  const hbox = await (await win.$('.hbox')).boundingBox();
  const dragBox = async (dxCanvas, dyCanvas = 0) => {
    const hb = await (await win.$('.hbox')).boundingBox();
    const sx = hb.x + hb.width / 2, sy = hb.y + hb.height / 2;
    await win.mouse.move(sx, sy);
    await win.mouse.down();
    await win.mouse.move(sx + (dxCanvas * sc) / 2, sy + (dyCanvas * sc) / 2, { steps: 3 });
    await win.mouse.move(sx + dxCanvas * sc, sy + dyCanvas * sc, { steps: 3 });
    await win.mouse.up();
    await win.waitForTimeout(350);
    return getB();
  };
  void hbox;
  const want1 = gpos - 3 - (b.cx + b.w / 2); // 오른쪽 변이 가이드 3px 앞에 오도록
  b = await dragBox(want1, 400);
  ok('drag text near guide → right edge snaps exactly onto guide', near(b.cx + b.w / 2, gpos, 0.8), `edge ${(b.cx + b.w / 2).toFixed(1)} vs guide ${gpos}`);
  // 가이드를 끄면(눈금자 숨김) 붙지 않는다
  await win.click('button[aria-label="눈금자 표시"]');
  b = await getB();
  const want2 = gpos - 3 - (b.cx + b.w / 2);
  b = await dragBox(want2 - 40, 0); // 40px 더 멀리 → 어차피 안 붙음
  ok('rulers off → guide not used (edge 3+40px from guide stays)', Math.abs(b.cx + b.w / 2 - gpos) > 20, `edge ${(b.cx + b.w / 2).toFixed(1)}`);
  // 화면 중앙에 붙기
  b = await getB();
  b = await dragBox(540 - b.cx + 4, 0);
  ok('drag near screen center → centered exactly (540)', near(b.cx, 540, 0.8), `cx ${b.cx.toFixed(1)}`);
  // 왼쪽 가장자리에 붙기
  b = await getB();
  b = await dragBox(-(b.cx - b.w / 2) + 4, 0);
  ok('drag near left screen edge → left edge exactly at 0', near(b.cx - b.w / 2, 0, 0.8), `left ${(b.cx - b.w / 2).toFixed(1)}`);
  // 가이드 지우기(눈금자 켜고 더블클릭)
  await win.click('button[aria-label="눈금자 표시"]');
  await win.dblclick('.stage-guide-hit');
  ok('double-click guide removes it (and does not toggle playback)', ((await S(() => window.__hanra.useEditor.getState().project.guides)) ?? []).length === 0 && !(await S(() => window.__hanra.useEditor.getState().playing)));
  // 안전 영역
  const sz = await S(() => {
    const st = document.querySelector('.stage').getBoundingClientRect();
    const zones = Array.from(document.querySelectorAll('.safe-zone')).map((z) => z.getBoundingClientRect());
    return { stageH: st.height, top: zones[0]?.height, bottom: zones[1]?.height, n: zones.length };
  });
  ok('safe area (shorts): top ≈10%, bottom ≈20% of height', sz.n >= 3 && near(sz.top / sz.stageH, 0.1, 0.01) && near(sz.bottom / sz.stageH, 0.2, 0.01), JSON.stringify(sz));
  await win.selectOption('select[aria-label="안전 영역"]', 'tiktok');
  const sz2 = await S(() => {
    const st = document.querySelector('.stage').getBoundingClientRect();
    const zones = Array.from(document.querySelectorAll('.safe-zone')).map((z) => z.getBoundingClientRect());
    return { top: zones[0]?.height / st.height, bottom: zones[1]?.height / st.height };
  });
  ok('safe area switches to TikTok insets (12% / 24%)', near(sz2.top, 0.12, 0.01) && near(sz2.bottom, 0.24, 0.01), JSON.stringify(sz2));
  await win.selectOption('select[aria-label="안전 영역"]', 'off');
  ok('safe area off removes overlay', (await win.$$('.safe-zone')).length === 0);
}

// ==================== 6) 트랙: 솔로·높이 ====================
if (want('track')) {
  await resetProject();
  const rms = await S(async ({ clicks, song }) => {
    const h = window.__hanra;
    const st = () => h.useEditor.getState();
    const [cid] = await h.importPaths([clicks]);
    const [sid] = await h.importPaths([song]);
    const voice = st().project.tracks.find((t) => t.role === 'voice');
    const bgm = st().project.tracks.find((t) => t.role === 'bgm');
    st().placeMedia(cid, { trackId: voice.id, start: 0 });
    st().placeMedia(sid, { trackId: bgm.id, start: 0 });
    st().commit((p) => void (p.ducking = { enabled: false, amount: 0, attack: 0.1, release: 0.1 }));
    const energy = async () => {
      const mix = await h.audiomix.renderMix(st().project, 3);
      let s = 0, n = 0;
      for (let ch = 0; ch < mix.numberOfChannels; ch++) {
        const d = mix.getChannelData(ch);
        for (let i = 0; i < d.length; i++) {
          s += d[i] * d[i];
          n++;
        }
      }
      return Math.sqrt(s / n);
    };
    const both = await energy();
    st().updateTrack(bgm.id, { muted: true });
    const voiceOnly = await energy();
    st().updateTrack(bgm.id, { muted: false });
    st().updateTrack(voice.id, { muted: true });
    const bgmOnly = await energy();
    st().updateTrack(voice.id, { muted: false });
    st().updateTrack(voice.id, { solo: true });
    const soloVoice = await energy();
    st().updateTrack(voice.id, { solo: false });
    st().updateTrack(bgm.id, { solo: true });
    const soloBgm = await energy();
    st().updateTrack(bgm.id, { solo: false });
    const none = await energy();
    return { both, voiceOnly, bgmOnly, soloVoice, soloBgm, none };
  }, { clicks, song });
  ok('mix has both sources (louder than either alone)', rms.both > rms.voiceOnly && rms.both > rms.bgmOnly && rms.voiceOnly > 0.001 && rms.bgmOnly > 0.001, JSON.stringify(rms));
  ok('solo voice = voice-only mix', near(rms.soloVoice, rms.voiceOnly, 1e-6) && rms.soloVoice < rms.both - 0.001, `${rms.soloVoice} vs ${rms.voiceOnly}`);
  ok('solo bgm = bgm-only mix', near(rms.soloBgm, rms.bgmOnly, 1e-6), `${rms.soloBgm} vs ${rms.bgmOnly}`);
  ok('solo off restores full mix', near(rms.none, rms.both, 1e-6));
  // 화면 버튼: 솔로
  const soloBtn = '.tl-head:has(.nm:text("음성·효과음")) button[aria-label^="솔로"]';
  await win.click(soloBtn);
  ok('solo button toggles track.solo', (await S(() => window.__hanra.useEditor.getState().project.tracks.find((t) => t.role === 'voice').solo)) === true);
  await win.click(soloBtn);
  // 높이 조절: 그립을 끌어 +40px
  const grip = '.tl-head:has(.nm:text("메인")) .tl-grip';
  const mainLane = '.lane[data-kind="video"]:nth-of-type(4)';
  void mainLane;
  const hBefore = await S(() => window.__hanra.useEditor.getState().project.tracks.find((t) => t.role === 'main').h ?? 64);
  const gb = await (await win.$(grip)).boundingBox();
  await win.mouse.move(gb.x + 20, gb.y + gb.height / 2);
  await win.mouse.down();
  await win.mouse.move(gb.x + 20, gb.y + gb.height / 2 + 20, { steps: 3 });
  await win.mouse.move(gb.x + 20, gb.y + gb.height / 2 + 40, { steps: 3 });
  await win.mouse.up();
  const hAfter = await S(() => window.__hanra.useEditor.getState().project.tracks.find((t) => t.role === 'main').h);
  const laneH = await S(() => document.querySelector(`.lane[data-lane="${window.__hanra.useEditor.getState().project.tracks.find((t) => t.role === 'main').id}"]`).getBoundingClientRect().height);
  ok('drag grip: track height +40 (head & lane follow)', near(hAfter, hBefore + 40, 3) && near(laneH, hAfter, 1.5), `${hBefore} → ${hAfter}, lane ${laneH}`);
  await win.dblclick(grip);
  ok('double-click grip resets height', (await S(() => window.__hanra.useEditor.getState().project.tracks.find((t) => t.role === 'main').h)) === undefined);
}

// ==================== 7) 단축키 설정 ====================
if (want('keys')) {
  await resetProject();
  await S(() => window.__hanra.shortcuts.resetAllBindings());
  await buildABC();
  const nClips = () => S(() => window.__hanra.useEditor.getState().project.tracks.find((t) => t.role === 'main').clips.length);
  await win.keyboard.press('Control+/');
  await win.waitForSelector('.modal.shortcuts');
  const rows = await win.$$('.sc-row');
  ok('shortcut dialog lists ≥ 30 commands with default keys', rows.length >= 30 && (await win.textContent('.sc-row[data-cmd="split"] .sc-keys')).includes('S'), `${rows.length}`);
  await win.click('.sc-row[data-cmd="split"] button:has-text("바꾸기")');
  await win.keyboard.press('c');
  const split = await S(() => window.__hanra.shortcuts.bindingOf('split'));
  ok('rebind split → C', JSON.stringify(split) === '["c"]', JSON.stringify(split));
  // 충돌: 삭제(Delete)에 C 를 주면 split 은 비워진다
  await win.click('.sc-row[data-cmd="marker"] button:has-text("바꾸기")');
  await win.keyboard.press('c');
  const split2 = await S(() => ({ s: window.__hanra.shortcuts.bindingOf('split'), m: window.__hanra.shortcuts.bindingOf('marker') }));
  ok('conflict: giving C to marker clears it from split', JSON.stringify(split2.s) === '[]' && JSON.stringify(split2.m) === '["c"]', JSON.stringify(split2));
  await win.click('.sc-row[data-cmd="marker"] button:has-text("되돌리기")');
  await win.click('.sc-row[data-cmd="split"] button:has-text("바꾸기")');
  await win.keyboard.press('c');
  await win.keyboard.press('Escape');
  await win.waitForTimeout(150);
  ok('dialog closed by Escape', (await win.$$('.modal.shortcuts')).length === 0);
  // 새 키가 실제로 동작: C 로 분할, S 는 이제 아무 일도 안 함
  await S(() => {
    const st = window.__hanra.useEditor.getState();
    st.select([]);
    st.setTime(1);
  });
  await win.keyboard.press('s');
  const afterS = await nClips();
  await win.keyboard.press('c');
  const afterC = await nClips();
  ok('after rebind: S no longer splits, C splits (3 → 4 clips)', afterS === 3 && afterC === 4, `${afterS} → ${afterC}`);
  // 저장 유지: 새로고침 후에도 C
  const saved = await S(() => localStorage.getItem('pbcut.shortcuts.v1'));
  ok('binding saved to localStorage', !!saved && saved.includes('"split":["c"]'), saved ?? '');
  await win.reload();
  await win.waitForSelector('.app');
  const afterReload = await S(() => window.__hanra.shortcuts.bindingOf('split'));
  ok('binding persists after app reload', JSON.stringify(afterReload) === '["c"]', JSON.stringify(afterReload));
  // 초기화
  await win.keyboard.press('Control+/');
  await win.waitForSelector('.modal.shortcuts');
  await win.click('button:has-text("전체 초기화")');
  const reset = await S(() => window.__hanra.shortcuts.bindingOf('split'));
  ok('reset all restores defaults (S, ⌘B)', JSON.stringify(reset) === '["s","mod+b"]', JSON.stringify(reset));
  await win.keyboard.press('Escape');
}

const real = errors.filter((e) => !/DevTools|Autofill|GPU stall|WebGL|INFO:/.test(e));
ok('no renderer errors', real.length === 0, real.slice(0, 6).join(' | '));
await app.close();
const fails = results.filter((r) => !r.pass);
console.log(`\n${results.length - fails.length}/${results.length} checks passed`);
process.exit(fails.length ? 1 : 0);
