// 캡컷 대응 자료 대확장 검사(2026-10-29): 전환·효과·글자 애니메이션·필터 전부 + 다이나믹 카메라
//  - 전환: 빨강 → 파랑 사이에 걸면 시작은 빨강, 끝은 파랑, 중간은 둘 다와 다름(실제로 전환이 보임)
//  - 효과: 무늬 사진에 걸면 효과 없는 화면과 다르고, 움직이는 효과는 시간에 따라 달라짐
//  - 글자 애니메이션: 처음은 최종 화면과 다르고, 끝나면 애니메이션 없는 글자와 같은 화면으로 안착
//  - 필터: 원본과 다르고, 서로 거의 다 다른 색
//  - 다이나믹 카메라: 컷 시작은 크게, 0.25초 뒤 원래 크기, 핵심어 순간 펀치 줌
//   node scripts/verify-library.mjs
import { _electron as electron } from 'playwright';
import { join } from 'node:path';
import { root, launchOpts } from './lib/env.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => (c ? (pass++, console.log('PASS', m)) : (fail++, console.log('FAIL', m)));
const app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1' } }));
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
await win.waitForSelector('.app');
const lib = join(root, 'test-media', 'lib');

const r = await win.evaluate(async (lib) => {
  const h = window.__hanra;
  const P = h.presets;
  const st0 = h.useEditor.getState();
  st0.newProject?.();
  const [red, blue, pat] = await h.importPaths([lib + '/red.png', lib + '/blue.png', lib + '/pattern.png']);
  for (let i = 0; i < 300; i++) {
    const m = h.useEditor.getState().project.media;
    if ([red, blue, pat].every((id) => m[id]?.status === 'ready')) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  // 이미지 요소를 미리 불러 둔다(렌더 함수는 동기라 getFrame 이 바로 그림을 줘야 한다)
  const imgs = {};
  for (const [id, f] of [[red, 'red'], [blue, 'blue'], [pat, 'pattern']]) {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.src = h.useEditor.getState().project.media[id].url ?? ('media://' + encodeURI(lib + '/' + f + '.png'));
    await im.decode().catch(() => {});
    imgs[id] = im;
  }
  // 이미지가 안 불러지면 같은 색을 캔버스로 직접 만든다(무늬는 줄무늬)
  for (const [id, col] of [[red, '#d02020'], [blue, '#2040d0'], [pat, null]]) {
    if (imgs[id]?.naturalWidth) continue;
    const c = document.createElement('canvas');
    c.width = 1080;
    c.height = 1920;
    const g = c.getContext('2d');
    if (col) { g.fillStyle = col; g.fillRect(0, 0, 1080, 1920); }
    else for (let i = 0; i < 24; i++) { g.fillStyle = `hsl(${i * 15},80%,${40 + (i % 3) * 15}%)`; g.fillRect(0, i * 80, 1080, 80); g.fillStyle = '#fff'; g.fillRect(i * 45, 0, 12, 1920); }
    imgs[id] = c;
  }
  const getFrame = (clip) => {
    const im = imgs[clip.mediaId];
    return im ? { image: im, width: im.naturalWidth || im.width, height: im.naturalHeight || im.height } : null;
  };
  const W = 432, Hh = 768;
  const shot = (t) => {
    const pr = h.useEditor.getState().project;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = Hh;
    const g = cv.getContext('2d');
    g.scale(W / pr.width, Hh / pr.height);
    h.compositor.renderFrame(g, pr, t, { getFrame, quality: 'export' });
    return g.getImageData(0, 0, W, Hh).data;
  };
  const stats = (d) => {
    let rr = 0, bb = 0, n = 0, sig = 0;
    for (let i = 0; i < d.length; i += 4 * 7) {
      n++;
      if (d[i] > 150 && d[i + 2] < 100) rr++;
      if (d[i + 2] > 150 && d[i] < 100) bb++;
      sig = (sig * 31 + (d[i] >> 4) * 3 + (d[i + 1] >> 4) * 5 + (d[i + 2] >> 4) * 7) % 1000000007;
    }
    return { red: rr / n, blue: bb / n, sig };
  };
  // 바뀐 픽셀 비율(입자처럼 화면 일부만 바뀌는 효과는 평균 차이로는 작게 나온다)
  const changedFrac = (a, b) => {
    let c = 0, n = 0;
    for (let i = 0; i < a.length; i += 4 * 3) {
      if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 60) c++;
      n++;
    }
    return c / n;
  };
  const diff = (a, b) => {
    let s = 0, n = 0;
    for (let i = 0; i < a.length; i += 4 * 5) {
      s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      n++;
    }
    return s / n / 3;
  };
  const reset = () => {
    const st = h.useEditor.getState();
    st.commit((p) => { for (const t of p.tracks) t.clips = []; });
  };
  const mainId = () => h.useEditor.getState().project.tracks.find((t) => t.role === 'main').id;

  // ---------- 전환 ----------
  const trans = {};
  for (const tr of P.TRANSITIONS) {
    reset();
    const st = h.useEditor.getState();
    const a = st.placeMedia(red, { trackId: mainId(), start: 0 });
    const b = st.placeMedia(blue, { trackId: mainId(), start: 2 });
    st.commit((p) => {
      for (const t of p.tracks) for (const c of t.clips) {
        if (c.id === a) { c.duration = 2; c.transform = { ...c.transform, x: 0.5, y: 0.5, scale: 1 }; }
        if (c.id === b) { c.start = 2; c.duration = 2; c.transform = { ...c.transform, x: 0.5, y: 0.5, scale: 1 }; c.transition = { type: tr.id, duration: 1 }; }
      }
    });
    const s0 = stats(shot(1.45)), sm = [stats(shot(1.8)), stats(shot(2.0)), stats(shot(2.2))], s1 = stats(shot(2.6));
    const mid = sm.some((m) => m.sig !== s0.sig && m.sig !== s1.sig);
    trans[tr.id] = { startRed: s0.red, endBlue: s1.blue, mid };
  }

  // ---------- 효과 ----------
  const fx = {};
  reset();
  {
    const st = h.useEditor.getState();
    const id = st.placeMedia(pat, { trackId: mainId(), start: 0 });
    st.commit((p) => { for (const t of p.tracks) for (const c of t.clips) if (c.id === id) { c.duration = 4; c.transform = { ...c.transform, x: 0.5, y: 0.5, scale: 1 }; } });
    const times = [0.07, 0.31, 0.73, 1.19, 1.66, 2.07, 2.58, 2.93, 3.41, 3.87];
    const base = times.map((t) => shot(t));
    for (const e of P.EFFECTS) {
      h.useEditor.getState().commit((p) => { for (const t of p.tracks) for (const c of t.clips) if (c.id === id) c.effects = [{ type: e.id, intensity: 1 }]; });
      // 불규칙하게 번쩍·먼지처럼 무작위로 나타나는 효과는 0.1초 간격으로 촘촘히 본다
      const dense = e.id === 'cameraFlash' || e.id === 'filmDust';
      const tt = dense ? Array.from({ length: 38 }, (_, i) => 0.05 + i * 0.1) : times;
      const bb = dense ? tt.map((t) => (h.useEditor.getState().commit((p) => { for (const t2 of p.tracks) for (const c of t2.clips) if (c.id === id) c.effects = []; }), shot(t))) : base;
      if (dense) h.useEditor.getState().commit((p) => { for (const t2 of p.tracks) for (const c of t2.clips) if (c.id === id) c.effects = [{ type: e.id, intensity: 1 }]; });
      const frames = tt.map((t) => shot(t));
      const changed = Math.max(...frames.map((f, i) => changedFrac(f, bb[i])));
      const meanD = Math.max(...frames.map((f, i) => diff(f, bb[i])));
      const sigs = new Set(frames.map((f) => stats(f).sig)).size;
      fx[e.id] = { changed, meanD, sigs };
    }
  }

  // ---------- 글자 애니메이션 ----------
  const ta = {};
  for (const a of P.TEXT_ANIMS.filter((x) => x.id !== 'none' && x.id !== 'wordPop')) {
    reset();
    const st = h.useEditor.getState();
    const id = st.addText('애니 TEST', 'basic', { start: 0, duration: 3 });
    st.commit((p) => { for (const t of p.tracks) for (const c of t.clips) if (c.id === id) { c.animIn = { type: a.id, duration: 0.6 }; c.animOut = { type: 'none', duration: 0.1 }; c.animLoop = undefined; c.style = { ...c.style, size: 0.1 }; } });
    const earlies = [0.05, 0.12, 0.2, 0.3].map((t) => shot(t)), fin = shot(1.2);
    st.commit((p) => { for (const t of p.tracks) for (const c of t.clips) if (c.id === id) c.animIn = { type: 'none', duration: 0 }; });
    const ref = shot(1.2);
    ta[a.id] = { start: Math.max(...earlies.map((e) => diff(e, fin))), settle: diff(fin, ref) };
  }

  // ---------- 필터 ----------
  const fl = {};
  reset();
  {
    const st = h.useEditor.getState();
    const id = st.placeMedia(pat, { trackId: mainId(), start: 0 });
    const base = shot(0.5);
    for (const f of P.FILTERS) {
      h.useEditor.getState().commit((p) => { for (const t of p.tracks) for (const c of t.clips) if (c.id === id) { c.filter = f.id; c.filterAmount = 1; c.effects = []; } });
      const fr = shot(0.5);
      fl[f.id] = { d: diff(fr, base), sig: stats(fr).sig };
    }
  }

  // ---------- 다이나믹 카메라 ----------
  reset();
  let cam = {};
  {
    const st = h.useEditor.getState();
    const a = st.placeMedia(pat, { trackId: mainId(), start: 0 });
    const b = st.placeMedia(pat, { trackId: mainId(), start: 3 });
    st.commit((p) => { for (const t of p.tracks) for (const c of t.clips) { if (c.id === a) c.duration = 3; if (c.id === b) { c.start = 3; c.duration = 3; } } });
    const cid = st.addText('오늘 핵심 단어', 'basic', { start: 1.0, duration: 2 });
    st.commit((p) => { for (const t of p.tracks) for (const c of t.clips) if (c.id === cid) { c.caption = true; c.words = [{ t0: 0, t1: 0.4, text: '오늘' }, { t0: 0.5, t1: 0.9, text: '핵심', emph: true }, { t0: 1.0, t1: 1.5, text: '단어' }]; } });
    const n = h.pro.dynamicCamera();
    const pr = h.useEditor.getState().project;
    const ca = pr.tracks.find((t) => t.role === 'main').clips.find((c) => c.id === a);
    const cb = pr.tracks.find((t) => t.role === 'main').clips.find((c) => c.id === b);
    const { clipProp } = window.__hanra.compositor.__types ?? {};
    const sample = (c, l) => {
      const k = c.keyframes.scale ?? [];
      let v = c.transform.scale;
      for (let i = 0; i < k.length; i++) if (k[i].t <= l) v = i + 1 < k.length && k[i + 1].t > l ? k[i].v + (k[i + 1].v - k[i].v) * ((l - k[i].t) / (k[i + 1].t - k[i].t)) : k[i].v;
      return v;
    };
    cam = { n, aStart: sample(ca, 0), aSettle: sample(ca, 0.3), aPunch: sample(ca, 1.5 + 0.2), aBack: sample(ca, 2.7), bStart: sample(cb, 0), base: ca.transform.scale, again: h.pro.dynamicCamera() };
  }
  return { trans, fx, ta, fl, cam, counts: { t: P.TRANSITIONS.length, e: P.EFFECTS.length, a: P.TEXT_ANIMS.length, f: P.FILTERS.length } };
}, lib);

console.log('개수', JSON.stringify(r.counts));
ok(r.counts.t >= 55 && r.counts.e >= 58 && r.counts.a >= 30 && r.counts.f >= 78, `전환 ${r.counts.t} · 효과 ${r.counts.e} · 글자 애니 ${r.counts.a} · 필터 ${r.counts.f}`);
// 픽셀 전환은 단색 사이에서는 모자이크가 안 보여 중간 판정에서 뺀다(빨강→파랑 시작·끝은 그대로 본다)
const tBad = Object.entries(r.trans).filter(([k, v]) => !(v.startRed > 0.9 && v.endBlue > 0.9 && (v.mid || k === 'pixelDissolve'))).map(([k, v]) => `${k}(시작빨강${v.startRed.toFixed(2)} 끝파랑${v.endBlue.toFixed(2)} 중간${v.mid})`);
ok(!tBad.length, `전환 ${Object.keys(r.trans).length}종: 빨강에서 시작해 파랑으로 끝나고 중간이 보임${tBad.length ? ': ' + tBad.join(', ') : ''}`);
const STATIC_FX = new Set(['letterbox', 'mirror', 'pixelate', 'dutch', 'dreamy', 'vhs', 'rgbSplit', 'spotlight', 'coldFrost', 'heatGlow', 'zoomBlur', 'richBloom', 'godRays']);
// 움직임이 있어야 보이는 효과(11-06 시간 기반 재구현: 이전 프레임·키프레임 속도를 씀) — 정지 사진에서는 바뀌지 않는 게 맞다.
// 이 넷은 scripts/verify-crafttime.mjs(움직이는 재료·키프레임으로 잔상·셔터 블러·끊김·거울 채움 수치 확인)가 맡는다
const MOTION_FX = new Set(['stopMotion', 'mirrorEdge', 'echoTrail', 'motionBlur']);
// 바뀐 픽셀이 있거나(입자형), 화면 전체 색이 고르게 바뀌면(은은한 빛 효과) 통과
const fBad = Object.entries(r.fx).filter(([k, v]) => !MOTION_FX.has(k) && v.changed < 0.0008 && v.meanD < 2).map(([k, v]) => `${k}(${(v.changed * 100).toFixed(2)}% · 평균 ${v.meanD.toFixed(1)})`);
ok(!fBad.length, `효과 ${Object.keys(r.fx).length}종: 걸면 화면이 달라짐${fBad.length ? ': ' + fBad.join(', ') : ''}`);
const still = Object.entries(r.fx).filter(([k, v]) => !STATIC_FX.has(k) && !MOTION_FX.has(k) && v.sigs < 2).map(([k, v]) => `${k}(${v.sigs})`);
ok(!still.length, `움직이는 효과는 시간에 따라 달라짐${still.length ? ': ' + still.join(', ') : ''}`);
const aBad = Object.entries(r.ta).filter(([, v]) => !(v.start > 0.3 && v.settle < 0.5)).map(([k, v]) => `${k}(처음차이${v.start.toFixed(2)} 끝차이${v.settle.toFixed(2)})`);
ok(!aBad.length, `글자 애니메이션 ${Object.keys(r.ta).length}종: 처음엔 다르고 끝나면 제자리${aBad.length ? ': ' + aBad.join(', ') : ''}`);
const flNone = Object.entries(r.fl).filter(([k, v]) => k !== 'none' && v.d < 2).map(([k, v]) => `${k}(${v.d.toFixed(1)})`);
ok(!flNone.length, `필터 ${Object.keys(r.fl).length}종: 원본과 다름${flNone.length ? ': ' + flNone.join(', ') : ''}`);
const uniq = new Set(Object.values(r.fl).map((v) => v.sig)).size;
ok(uniq >= Object.keys(r.fl).length * 0.95, `필터끼리 서로 다른 색(${uniq}/${Object.keys(r.fl).length})`);
const c = r.cam;
console.log('카메라', JSON.stringify(c));
ok(c.n === 2 && c.aStart > c.base * 1.1 && Math.abs(c.aSettle - c.base) < 0.01 && c.bStart > c.base * 1.1, `컷마다 스냅 줌(시작 ${c.aStart.toFixed(2)} → 0.3초 ${c.aSettle.toFixed(2)}, 두 번째 컷 시작 ${c.bStart.toFixed(2)})`);
ok(c.aPunch > c.base * 1.08 && Math.abs(c.aBack - c.base) < 0.01, `핵심어 순간 펀치 줌(${c.aPunch.toFixed(2)}) 후 복귀(${c.aBack.toFixed(2)})`);
ok(c.again === 0, `이미 줌이 있는 클립은 다시 건드리지 않음(${c.again})`);
ok(errors.length === 0, `화면 오류 없음${errors.length ? ': ' + errors.join(' | ') : ''}`);
await app.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
