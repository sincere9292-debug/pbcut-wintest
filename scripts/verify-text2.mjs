// 캡컷 9.8 텍스트 대응 검증(글자별 서식 · 경로 위 글자 · 3D 글자 · 대소문자 · 양쪽 맞춤 · 자막 단어장 · 글꼴 더 받기).
// 「되는가」가 아니라 「렌더된 픽셀이 정답대로 바뀌는가」를 잰다: 정답을 아는 글자(흰 글자·검정 배경)를 그려 미리보기 캔버스 픽셀을 읽는다.
//   ONLY=정규식 으로 일부만. 글꼴 받기 항목은 인터넷이 필요하다.
import { _electron as electron } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin, whisperModel } from './lib/env.mjs';

const out = join(root, 'test-media', 'out');
mkdirSync(out, { recursive: true });
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const want = (k) => !only || only.test(k);

const app = await electron.launch(launchOpts());
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && !/ERR_FILE_NOT_FOUND|favicon|odml\.pa\.googleapis/.test(m.text()) && errors.push(m.text()));
await win.waitForSelector('.app');
const S = (fn, arg) => win.evaluate(fn, arg);
const t0 = Date.now();
const lap = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;

/** 미리보기 캔버스에서 조건에 맞는 픽셀: 개수·범위(0..1)·가로 칸별 평균 y(0..1) */
const PROBE = `(async ({ box, cond, bins, at }) => {
  const st = window.__hanra.useEditor.getState();
  if (at !== undefined) st.setTime(at);
  await new Promise((r) => setTimeout(r, 700));
  const c = document.querySelector('.stage canvas');
  const g = c.getContext('2d');
  const [x0, y0, x1, y1] = [Math.round(box[0] * c.width), Math.round(box[1] * c.height), Math.round(box[2] * c.width), Math.round(box[3] * c.height)];
  const d = g.getImageData(x0, y0, x1 - x0, y1 - y0).data;
  const w = x1 - x0, h = y1 - y0;
  const f = new Function('r', 'g', 'b', 'return ' + cond);
  let n = 0, minX = 1e9, maxX = -1, minY = 1e9, maxY = -1;
  const sy = new Array(bins).fill(0), sn = new Array(bins).fill(0);
  const rows = new Array(h).fill(0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (!f(d[i], d[i + 1], d[i + 2])) continue;
    n++; rows[y]++;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    const b = Math.min(bins - 1, Math.floor((x / w) * bins)); sy[b] += y; sn[b]++;
  }
  return { n, frac: n / (w * h), w, h, cw: c.width, ch: c.height, minX: (minX + x0) / c.width, maxX: (maxX + x0) / c.width, minY: (minY + y0) / c.height, maxY: (maxY + y0) / c.height, binY: sy.map((v, i) => (sn[i] ? (v / sn[i] + y0) / c.height : null)), rows };
})`;
const probe = (cond, { box = [0, 0, 1, 1], bins = 5, at } = {}) => win.evaluate(`${PROBE}(${JSON.stringify({ box, cond, bins, at })})`);
const WHITE = 'r>200&&g>200&&b>200';
const RED = 'r>200&&g<70&&b<70';
const GREEN = 'g>200&&r<80&&b<80';

const fresh = (aspect = '1:1') =>
  S((aspect) => {
    const st = window.__hanra.useEditor.getState();
    st.setAspect(aspect);
    st.commit((p) => {
      p.tracks.forEach((t) => (t.clips = []));
      p.tracks = p.tracks.filter((t) => ['main', 'voice', 'bgm', 'caption'].includes(t.role) || t.name === '텍스트' || t.name === '오버레이');
      p.background = { mode: 'color', color: '#000000', blur: 40 };
      delete p.multicam;
      p.ducking = undefined;
    });
    st.select([]);
    st.setTime(0);
  }, aspect);
/** 흰 글자 한 개를 만든다(애니메이션·반복·그림자 없음, 검정 배경). patch 는 클립에 덮어쓰고, style 은 스타일에 덮어쓴다 */
const mk = (text, patch = {}, style = {}) =>
  S(({ text, patch, style }) => {
    const st = window.__hanra.useEditor.getState();
    const id = st.addText(text, 'basic', { start: 0, duration: 3 });
    const c = st.find(id).clip;
    st.updateClip(
      id,
      {
        style: { ...c.style, font: 'Pretendard', weight: 900, size: 0.12, color: '#ffffff', strokeWidth: 0, shadow: 0, bgColor: 'transparent', letterSpacing: 0, align: 'center', maxWidth: 0.95, ...style },
        animIn: { type: 'none', duration: 0.1 },
        animOut: { type: 'none', duration: 0.1 },
        animLoop: undefined,
        glow: undefined,
        curve: 0,
        transform: { ...c.transform, x: 0.5, y: 0.5 },
        ...patch,
      },
      false,
    );
    st.select([]);
    return id;
  }, { text, patch, style });
const upd = (id, patch) => S(({ id, patch }) => window.__hanra.useEditor.getState().updateClip(id, patch, false), { id, patch });

// ================================================================ 1) 글자별 서식
if (want('range')) {
  await fresh('1:1');
  const id = await mk('AAAA BBBB');
  const base = await probe(RED, { at: 1.5 });
  ok('range: no span → no red pixels (control)', base.n === 0, `${base.n}`);
  // BBBB(5..9)만 빨강
  await S((id) => {
    const h = window.__hanra;
    const c = h.useEditor.getState().find(id).clip;
    h.useEditor.getState().updateClip(id, { spans: h.richText.setSpanFormat(c.spans, c.text.length, 5, 9, { color: '#ff0000' }) }, false);
  }, id);
  const left = await probe(RED, { box: [0, 0, 0.47, 1], at: 1.5 });
  const right = await probe(RED, { box: [0.47, 0, 1, 1], at: 1.5 });
  const whiteL = await probe(WHITE, { box: [0, 0, 0.47, 1] });
  ok('range: only the selected letters are red (right half red, left half untouched white)', right.n > 800 && left.n === 0 && whiteL.n > 800, `red L ${left.n} / R ${right.n} · white L ${whiteL.n}`);
  // 크기 배수: 같은 글자를 2배로 → 세로로 더 큼
  const before = await probe(RED);
  await S((id) => {
    const h = window.__hanra;
    const c = h.useEditor.getState().find(id).clip;
    h.useEditor.getState().updateClip(id, { spans: h.richText.setSpanFormat(c.spans, c.text.length, 5, 9, { size: 2 }) }, false);
  }, id);
  const big = await probe(RED);
  ok('range: size ×2 on the selected letters makes them taller', big.maxY - big.minY > (before.maxY - before.minY) * 1.7, `${((before.maxY - before.minY) * 1080).toFixed(0)}px → ${((big.maxY - big.minY) * 1080).toFixed(0)}px`);
  // 밑줄·외곽선 색
  await S((id) => {
    const h = window.__hanra;
    const c = h.useEditor.getState().find(id).clip;
    h.useEditor.getState().updateClip(id, { spans: h.richText.setSpanFormat(undefined, c.text.length, 0, 4, { underline: true }) }, false);
  }, id);
  const ul = await probe(WHITE, { box: [0, 0, 0.47, 1] });
  const plainRows = (() => 0)();
  await S((id) => window.__hanra.useEditor.getState().updateClip(id, { spans: undefined }, false), id);
  const noUl = await probe(WHITE, { box: [0, 0, 0.47, 1] });
  ok('range: underline adds ink below the baseline of the selected letters only', ul.n > noUl.n * 1.04 && ul.maxY > noUl.maxY + 0.004, `ink ${noUl.n}→${ul.n}, bottom ${noUl.maxY.toFixed(3)}→${ul.maxY.toFixed(3)}`);
  await S((id) => {
    const h = window.__hanra;
    const c = h.useEditor.getState().find(id).clip;
    h.useEditor.getState().updateClip(id, { spans: h.richText.setSpanFormat(undefined, c.text.length, 0, 4, { strokeColor: '#00ff00', strokeWidth: 0.08 }) }, false);
  }, id);
  const gl = await probe(GREEN, { box: [0, 0, 0.47, 1] });
  const gr = await probe(GREEN, { box: [0.56, 0, 1, 1] });
  ok('range: outline colour only on the selected letters (green left, none right)', gl.n > 500 && gr.n === 0, `green L ${gl.n} / R ${gr.n}`);
  // 글을 고치면 서식이 따라간다
  const rs = await S(() => {
    const r = window.__hanra.richText;
    const sp = r.setSpanFormat(undefined, 9, 5, 9, { color: '#ff0000' });
    return { ins: r.remapSpans(sp, 'AAAA BBBB', 'AAAAA BBBB'), del: r.remapSpans(sp, 'AAAA BBBB', 'AAA BBBB'), tail: r.remapSpans(sp, 'AAAA BBBB', 'AAAA BBBBB') };
  });
  ok('range: formatting follows edits (insert before shifts, delete before shifts, typing at end inherits)', rs.ins[0].from === 6 && rs.ins[0].to === 10 && rs.del[0].from === 4 && rs.del[0].to === 8 && rs.tail[0].to === 10, JSON.stringify(rs));
}

// ================================================================ 1b) 자막 단어 강조와 공존
if (want('caption')) {
  await fresh('1:1');
  const id = await mk('AAAA BBBB', { caption: true, words: [{ t0: 0, t1: 1.5, text: 'AAAA' }, { t0: 1.5, t1: 3, text: 'BBBB' }] }, { highlightColor: '#00ff00' });
  await S((id) => {
    const h = window.__hanra;
    const c = h.useEditor.getState().find(id).clip;
    h.useEditor.getState().updateClip(id, { spans: h.richText.setSpanFormat(undefined, c.text.length, 6, 8, { color: '#ff0000' }) }, false); // BBBB 가운데 두 글자만 빨강
  }, id);
  const a1 = await probe(GREEN, { box: [0, 0, 0.5, 1], at: 0.5 });
  const r1 = await probe(RED, { box: [0.5, 0, 1, 1] });
  const w1 = await probe(WHITE, { box: [0.5, 0, 1, 1] });
  ok('caption: speaking word (AAAA) is highlighted green while the red span in BBBB is kept', a1.n > 800 && r1.n > 300 && w1.n > 300, `green L ${a1.n} · red R ${r1.n} · white R ${w1.n}`);
  const g2 = await probe(GREEN, { box: [0.5, 0, 1, 1], at: 2.2 });
  const w2 = await probe(WHITE, { box: [0, 0, 0.5, 1] });
  ok('caption: highlight moves to BBBB at 2.2s (green right, AAAA back to white)', g2.n > 300 && w2.n > 800, `green R ${g2.n} · white L ${w2.n}`);
}

// ================================================================ 2) 경로 위 글자
if (want('path')) {
  await fresh('1:1');
  const BOX = [0.16, 0, 0.84, 1];
  const id = await mk('HELLO ARC', {}, { size: 0.12 });
  const flat = await probe(WHITE, { at: 1.5, bins: 5, box: BOX });
  const dy = (p) => (p.binY[0] + p.binY[4]) / 2 - p.binY[2]; // 양 끝이 가운데보다 얼마나 아래인가(+면 위로 볼록한 호)
  await upd(id, { pathText: { kind: 'arc', bend: 0.4 } });
  const up = await probe(WHITE, { bins: 5, box: BOX });
  await upd(id, { pathText: { kind: 'arc', bend: -0.4 } });
  const down = await probe(WHITE, { bins: 5, box: BOX });
  ok('path arc: up-bend → ends lower than centre; down-bend → ends higher; flat → level', dy(up) > 0.04 && dy(down) < -0.04 && Math.abs(dy(flat)) < 0.01, `flat ${dy(flat).toFixed(3)} · up ${dy(up).toFixed(3)} · down ${dy(down).toFixed(3)}`);
  ok('path arc: letter y follows the curve (monotone from left end to centre)', up.binY[0] > up.binY[1] && up.binY[1] > up.binY[2] && down.binY[0] < down.binY[1] && down.binY[1] < down.binY[2], `up ${up.binY.map((v) => v?.toFixed(2))}`);
  // 키프레임: 휨 0 → 0.8
  await upd(id, { pathText: { kind: 'arc', bend: 0 }, fxKeys: { bend: [{ t: 0, v: 0, ease: 'linear' }, { t: 3, v: 0.5, ease: 'linear' }] } });
  const k0 = await probe(WHITE, { bins: 5, at: 0.05, box: BOX });
  const k1 = await probe(WHITE, { bins: 5, at: 2.95, box: BOX });
  ok('path keyframes: bend animates 0 → 0.5 (curve grows with time)', Math.abs(dy(k0)) < 0.015 && dy(k1) > 0.04, `t0 ${dy(k0).toFixed(3)} → t3 ${dy(k1).toFixed(3)}`);
  // 원
  await upd(id, { text: 'ROUND AND ROUND', pathText: { kind: 'circle', bend: 1 }, fxKeys: undefined });
  const circ = await probe(WHITE, { at: 1.5 });
  ok('path circle: letters spread over a ring (ink height ≈ width, ink on top and bottom)', circ.maxY - circ.minY > 0.3 && Math.abs((circ.maxY - circ.minY) - (circ.maxX - circ.minX)) < 0.12, `w ${(circ.maxX - circ.minX).toFixed(2)} h ${(circ.maxY - circ.minY).toFixed(2)}`);
  // 물결: 칸별 평균 y 가 오르내린다
  await upd(id, { text: 'WAVE WAVE WAVE WAVE', pathText: { kind: 'wave', bend: 0.8, waves: 2 } });
  const wv = await probe(WHITE, { bins: 10 });
  const ys = wv.binY.filter((v) => v !== null);
  const sd = Math.sqrt(ys.reduce((s, v) => s + (v - ys.reduce((a, b) => a + b, 0) / ys.length) ** 2, 0) / ys.length);
  const sf = await (async () => {
    await upd(id, { pathText: undefined });
    const f = await probe(WHITE, { bins: 10 });
    const y2 = f.binY.filter((v) => v !== null);
    return Math.sqrt(y2.reduce((s, v) => s + (v - y2.reduce((a, b) => a + b, 0) / y2.length) ** 2, 0) / y2.length);
  })();
  ok('path wave: letters rise and fall along a sine (y spread ≫ flat)', sd > 0.012 && sd > sf * 6, `spread ${sd.toFixed(4)} vs flat ${sf.toFixed(4)}`);
  // 예전 「글자 휘기」 글자에 서식을 입혀도 같은 호 모양이 유지된다
  await upd(id, { text: 'HELLO ARC', pathText: undefined, curve: 0.45, spans: undefined, fxKeys: undefined });
  const INK = 'r>120||g>120||b>120';
  const oldCurve = await probe(INK, { bins: 5, box: BOX });
  await upd(id, { spans: [{ from: 0, to: 2, color: '#ff0000' }] });
  const richCurve = await probe(INK, { bins: 5, box: BOX });
  const richRed = await probe(RED, { bins: 5, box: BOX });
  ok('path: legacy 글자 휘기 keeps its arc when a span is added (same direction, similar depth)', dy(oldCurve) > 0.03 && dy(richCurve) > 0.03 && Math.abs(dy(oldCurve) - dy(richCurve)) < 0.04 && richRed.n > 500, `plain ${dy(oldCurve).toFixed(3)} · with span ${dy(richCurve).toFixed(3)}`);
  await upd(id, { curve: 0, spans: undefined });
  // 사용자가 점으로 그린 곡선: 왼쪽 아래 → 오른쪽 위 대각선
  await upd(id, { text: 'DRAWN BY HAND', style: { ...(await S((id) => window.__hanra.useEditor.getState().find(id).clip.style, id)), size: 0.075 }, pathText: { kind: 'custom', bend: 1, pts: [[0.1, 0.85], [0.5, 0.5], [0.9, 0.15]] } });
  const cu = await probe(WHITE, { bins: 5, box: BOX });
  ok('path custom: letters follow the drawn diagonal (y falls left → right)', cu.binY[0] > cu.binY[2] + 0.05 && cu.binY[2] > cu.binY[4] + 0.05, `${cu.binY.map((v) => v?.toFixed(2))}`);
  await upd(id, { pathText: { kind: 'custom', bend: 0, pts: [[0.1, 0.85], [0.5, 0.5], [0.9, 0.15]] } });
  const cz = await probe(WHITE, { bins: 5, box: BOX });
  ok('path custom: curve amount 0 → straight line again', Math.abs(cz.binY[0] - cz.binY[4]) < 0.02, `${cz.binY.map((v) => v?.toFixed(2))}`);
}

// ================================================================ 3) 3D 글자
if (want('3d')) {
  await fresh('1:1');
  const id = await mk('HELLO', {}, { size: 0.2 });
  await upd(id, { text3d: { depth: 0, rotX: -10, rotY: 30, light: 225, sideColor: '#ff0000' } });
  const flat3 = await probe(RED, { at: 1.5 });
  const wFlat = await probe(WHITE);
  ok('3D: thickness 0 → no side pixels (control)', flat3.n < 30, `${flat3.n} red px`);
  await upd(id, { text3d: { depth: 0.9, rotX: -10, rotY: 30, light: 225, sideColor: '#ff0000' } });
  const thick = await probe(RED);
  const wThick = await probe(WHITE);
  ok('3D: thickness > 0 creates side-face pixels in the side colour', thick.n > 3000 && thick.n > flat3.n * 20, `${flat3.n} → ${thick.n} red px`);
  ok('3D: the lit front face stays visible (white ink not destroyed)', wThick.n > wFlat.n * 0.7, `white ${wFlat.n} → ${wThick.n}`);
  // 좌우 회전하면 글자 폭이 줄어든다(투영)
  await upd(id, { text3d: { depth: 0, rotX: 0, rotY: 0, light: 225, sideColor: '#ff0000' } });
  const r0 = await probe(WHITE);
  await upd(id, { text3d: { depth: 0, rotX: 0, rotY: 60, light: 225, sideColor: '#ff0000' } });
  const r60 = await probe(WHITE);
  const w0 = r0.maxX - r0.minX, w60 = r60.maxX - r60.minX;
  ok('3D: rotating Y by 60° narrows the text (width ≈ cos 60° ≈ 0.5-0.65×)', w60 < w0 * 0.72 && w60 > w0 * 0.4, `${(w0 * 1080).toFixed(0)}px → ${(w60 * 1080).toFixed(0)}px`);
  await upd(id, { text3d: { depth: 0, rotX: 60, rotY: 0, light: 225, sideColor: '#ff0000' } });
  const x60 = await probe(WHITE);
  ok('3D: rotating X by 60° flattens the text height', x60.maxY - x60.minY < (r0.maxY - r0.minY) * 0.72, `${((r0.maxY - r0.minY) * 1080).toFixed(0)}px → ${((x60.maxY - x60.minY) * 1080).toFixed(0)}px`);
  // 회전 키프레임
  await upd(id, { text3d: { depth: 0, rotX: 0, rotY: 0, light: 225, sideColor: '#ff0000' }, fxKeys: { rotY: [{ t: 0, v: 0, ease: 'linear' }, { t: 3, v: 70, ease: 'linear' }] } });
  const ka = await probe(WHITE, { at: 0.05 });
  const kb = await probe(WHITE, { at: 2.95 });
  ok('3D keyframes: Y rotation animates (width at 0° ≫ width at 70°)', kb.maxX - kb.minX < (ka.maxX - ka.minX) * 0.6, `${((ka.maxX - ka.minX) * 1080).toFixed(0)}px → ${((kb.maxX - kb.minX) * 1080).toFixed(0)}px`);
  // 빛 방향: 옆면 밝기가 빛 방향에 따라 달라진다
  await upd(id, { fxKeys: undefined, text3d: { depth: 0.9, rotX: -10, rotY: 30, light: 225, sideColor: '#ff0000' } });
  const lA = await probe('r>90&&g<40&&b<40');
  await upd(id, { text3d: { depth: 0.9, rotX: -10, rotY: 30, light: 45, sideColor: '#ff0000' } });
  const lB = await probe('r>90&&g<40&&b<40');
  ok('3D: light direction changes side-face shading', Math.abs(lA.n - lB.n) > 300, `bright side px ${lA.n} vs ${lB.n}`);
  // 3D + 자막 단어 강조(공존)
  await upd(id, { text: 'HI YOU', caption: true, words: [{ t0: 0, t1: 1.5, text: 'HI' }, { t0: 1.5, t1: 3, text: 'YOU' }], style: { ...(await S((id) => window.__hanra.useEditor.getState().find(id).clip.style, id)), highlightColor: '#00ff00' }, text3d: { depth: 0.5, rotX: 0, rotY: 20, light: 225, sideColor: '#ff0000' } });
  const hg = await probe(GREEN, { at: 0.5 });
  ok('3D + caption: current-word highlight colours the 3D front face', hg.n > 1500, `${hg.n} green px`);
}

// ================================================================ 4) 대소문자 · 양쪽 맞춤
if (want('case')) {
  const c = await S(() => {
    const r = window.__hanra.richText;
    return { up: r.applyCase('Hello World 가나다', 'upper'), lo: r.applyCase('Hello WORLD', 'lower'), ti: r.applyCase('hELLO wORLD of PBCUT', 'title'), none: r.applyCase('MiXed', 'none'), flag: r.applyCase('abc', undefined, true), de: r.applyCase('Straße', 'upper') };
  });
  ok('case: upper / lower / title-case text conversion', c.up === 'HELLO WORLD 가나다' && c.lo === 'hello world' && c.ti === 'Hello World Of Pbcut' && c.none === 'MiXed' && c.flag === 'ABC', JSON.stringify(c));
  ok('case: length-changing letters (ß) are kept so span/word indices stay valid', c.de.length === 'Straße'.length, c.de);
  await fresh('1:1');
  const id = await mk('hello world', { textCase: 'upper' });
  const a = await probe(WHITE, { at: 1.5 });
  await upd(id, { textCase: 'none', text: 'HELLO WORLD' });
  const b = await probe(WHITE);
  await upd(id, { text: 'hello world', textCase: 'none' });
  const lo = await probe(WHITE);
  ok('case: rendered "hello world" + 대문자 is pixel-identical to typed "HELLO WORLD"', a.n === b.n && a.n > 3000, `${a.n} vs ${b.n}`);
  ok('case: lower-case text renders differently from upper-case', Math.abs(lo.n - b.n) > b.n * 0.03, `${lo.n} vs ${b.n}`);
  await upd(id, { text: 'hello world', textCase: 'title' });
  const ti = await probe(WHITE);
  ok('case: title-case renders differently from both', ti.n !== lo.n && ti.n !== b.n, `${ti.n}`);
  // 자간
  await upd(id, { text: 'HELLO', textCase: 'none', style: { ...(await S((id) => window.__hanra.useEditor.getState().find(id).clip.style, id)), letterSpacing: 0 } });
  const s0 = await probe(WHITE);
  await upd(id, { style: { ...(await S((id) => window.__hanra.useEditor.getState().find(id).clip.style, id)), letterSpacing: 0.2 } });
  const s1 = await probe(WHITE);
  ok('letter spacing widens the text', s1.maxX - s1.minX > (s0.maxX - s0.minX) * 1.15, `${((s0.maxX - s0.minX) * 1080).toFixed(0)} → ${((s1.maxX - s1.minX) * 1080).toFixed(0)}px`);
  // 양쪽 맞춤
  const lineBands = (rows) => {
    const bands = [];
    let s = -1;
    rows.forEach((v, y) => {
      if (v > 0 && s < 0) s = y;
      if (v === 0 && s >= 0) (bands.push([s, y - 1]), (s = -1));
    });
    if (s >= 0) bands.push([s, rows.length - 1]);
    return bands;
  };
  const edges = async (align) => {
    await upd(id, { text: 'AA BBBBBBB CC DDDD EE FFFFFFF GG HHHH II JJJJJJ KK LLL MM NNNNN OO', textCase: 'none', style: { ...(await S((id) => window.__hanra.useEditor.getState().find(id).clip.style, id)), letterSpacing: 0, size: 0.07, maxWidth: 0.45, align } });
    const all = await probe(WHITE);
    const res = [];
    for (const [y0, y1] of lineBands(all.rows)) {
      const box = [0, y0 / all.ch, 1, (y1 + 1) / all.ch];
      const p = await probe(WHITE, { box });
      res.push([p.minX, p.maxX]);
    }
    return res;
  };
  const cen = await edges('center');
  const jus = await edges('justify');
  const spread = (e) => Math.max(...e.slice(0, -1).map((v) => v[0])) - Math.min(...e.slice(0, -1).map((v) => v[0])) + (Math.max(...e.slice(0, -1).map((v) => v[1])) - Math.min(...e.slice(0, -1).map((v) => v[1])));
  ok('align justify: every line but the last starts and ends on the same edges (centre-aligned lines do not)', jus.length >= 3 && spread(jus) < 0.012 && spread(cen) > 0.03, `${jus.length} lines · justify ${spread(jus).toFixed(4)} vs center ${spread(cen).toFixed(4)} · J ${JSON.stringify(jus.map((v) => v.map((x) => +x.toFixed(3))))} · C ${JSON.stringify(cen.map((v) => v.map((x) => +x.toFixed(3))))}`);
}

// ================================================================ 5) 저장·불러오기 · 내보내기 일치
if (want('roundtrip')) {
  await fresh('1:1');
  const id = await mk('HELLO 3D', {}, { size: 0.16 });
  await S((id) => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    const c = st.find(id).clip;
    st.updateClip(id, { spans: h.richText.setSpanFormat(undefined, c.text.length, 0, 2, { color: '#ff0000', underline: true }), pathText: { kind: 'arc', bend: 0.4 }, text3d: { depth: 0.4, rotX: -8, rotY: 20, light: 225, sideColor: '#2244ff' }, fxKeys: { bend: [{ t: 0, v: 0.2, ease: 'linear' }, { t: 3, v: 0.5, ease: 'linear' }] }, textCase: 'upper' }, false);
  }, id);
  const before = await probe('r>60||g>60||b>60', { at: 1.2 });
  const kept = await S(({ id }) => {
    const st = window.__hanra.useEditor.getState();
    const json = JSON.stringify(st.project);
    st.load(JSON.parse(json), null);
    const c = window.__hanra.useEditor.getState().find(id).clip;
    return { spans: c.spans, path: c.pathText, d3: c.text3d, fx: c.fxKeys, tc: c.textCase };
  }, { id });
  const after = await probe('r>60||g>60||b>60', { at: 1.2 });
  ok('save/load (.hcut JSON): spans, path, 3D, keyframes, case all survive and render identically', kept.spans?.length === 1 && kept.path?.kind === 'arc' && kept.d3?.depth === 0.4 && kept.fx?.bend?.length === 2 && kept.tc === 'upper' && before.n === after.n && before.n > 4000, `ink ${before.n} → ${after.n}`);
  // 내보내기 = 미리보기
  const png = join(out, 'text2-export.png');
  await S(async ({ png }) => {
    const h = window.__hanra;
    const paths = await window.api.paths();
    const tmp = `${paths.userData}/cache/text2-test.mp4`;
    await h.exportProject(h.useEditor.getState().project, { path: tmp, width: 1080, height: 1080, fps: 30, bitrate: 20e6, loudnorm: false, range: { a: 1.2, b: 1.2 + 2 / 30 } }, () => {}, new AbortController().signal);
    await window.api.exportStill(tmp, png);
  }, { png });
  const FF = vbin('ffmpeg');
  const raw = existsSync(png) ? execFileSync(FF, ['-v', 'error', '-i', png, '-vf', 'scale=1080:1080', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 26 }) : Buffer.alloc(0);
  let ink = 0;
  for (let i = 0; i < raw.length; i += 3) if (raw[i] > 60 || raw[i + 1] > 60 || raw[i + 2] > 60) ink++;
  const exportFrac = ink / (raw.length / 3);
  ok('export: the exported frame carries the same rich text as the preview (ink fraction within 12%)', raw.length > 0 && Math.abs(exportFrac - before.frac) < before.frac * 0.12, `preview ${before.frac.toFixed(4)} vs export ${exportFrac.toFixed(4)}`);
}

// ================================================================ 6) 자막 단어장
if (want('vocab')) {
  const r = await S(() => {
    const v = window.__hanra.vocab;
    const V = ['피지컬뷰티', '데드리프트', 'PBCUT', '코치코치'];
    const tok = (a) => a.map((text, i) => ({ text, t0: i, t1: i + 1 }));
    const m = v.correctTokens(tok(['오늘은', '피지컬', '뷰디가', '좋아요']), V);
    return {
      t1: v.correctText('오늘은 피지컬 뷰디를 소개합니다', V),
      t2: v.correctText('피지컬뷰디는 좋습니다', V),
      t3: v.correctText('데드리프드를 해 봅시다', V),
      t4: v.correctText('pb cut 으로 편집합니다', V),
      t5: v.correctText('코치 코치에서 만나요', V),
      same: v.correctText('오늘 날씨가 좋네요 스쿠터를 탔어요', ['스쿼트']),
      exact: v.correctText('피지컬뷰티는 그대로', V),
      mergedText: m.toks.map((t) => t.text).join(' '),
      merged: m.toks[1],
      changes: m.changes,
      dist: [v.jamoDistance('뷰티', '뷰디'), v.jamoDistance('뷰티', '구구'), v.jamoDistance('피지컬뷰티', '피지컬뷰티')],
      prompt: v.vocabPrompt(V),
      norm: v.normalizeVocab(Array.from({ length: 40 }, (_, i) => '용어' + i).concat(['용어1'])).length,
    };
  });
  ok('vocab: misspelling with a similar sound is corrected to the dictionary spelling ("피지컬 뷰디를" → 피지컬뷰티를)', r.t1 === '오늘은 피지컬뷰티를 소개합니다', r.t1);
  ok('vocab: fixes a one-letter sound-alike inside one word ("피지컬뷰디는" → 피지컬뷰티는) and keeps the particle', r.t2 === '피지컬뷰티는 좋습니다', r.t2);
  ok('vocab: 「데드리프드」 → 「데드리프트」, and spaced 「코치 코치」 is merged into 「코치코치」', r.t3 === '데드리프트를 해 봅시다' && r.t5 === '코치코치에서 만나요', `${r.t3} | ${r.t5}`);
  ok('vocab: Latin terms match ignoring case/spaces ("pb cut" → PBCUT)', r.t4 === 'PBCUT 으로 편집합니다', r.t4);
  ok('vocab: unrelated words (스쿠터 vs 스쿼트) are left alone; exact words untouched', r.same === '오늘 날씨가 좋네요 스쿠터를 탔어요' && r.exact === '피지컬뷰티는 그대로', `${r.same} | ${r.exact}`);
  ok('vocab: merged words keep the first start and last end time (word highlight stays in sync)', r.merged?.text === '피지컬뷰티가' && r.merged.t0 === 1 && r.merged.t1 === 3 && r.mergedText === '오늘은 피지컬뷰티가 좋아요' && r.changes.length === 1, JSON.stringify(r.merged));
  ok('vocab: jamo distance — sound-alike ㅌ/ㄷ < 1, different word large, same 0', r.dist[0] > 0 && r.dist[0] < 0.6 && r.dist[1] > 2 && r.dist[2] === 0, r.dist.join(' / '));
  ok('vocab: whisper prompt text, and the list is capped at 25 unique terms', r.prompt === '용어: 피지컬뷰티, 데드리프트, PBCUT, 코치코치.' && r.norm === 25, `${r.prompt} · ${r.norm}`);
  // 이미 만든 자막에 적용
  await fresh('1:1');
  const n = await S(() => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    const id = st.addText('오늘은 피지컬 뷰디', 'basic', { start: 0, duration: 3 });
    st.updateClip(id, { caption: true, words: [{ t0: 0, t1: 1, text: '오늘은' }, { t0: 1, t1: 2, text: '피지컬' }, { t0: 2, t1: 3, text: '뷰디' }] }, false);
    const cnt = h.applyVocabToCaptions(['피지컬뷰티']);
    const c = h.useEditor.getState().find(id).clip;
    return { cnt, text: c.text, words: c.words.map((w) => `${w.text}@${w.t0}-${w.t1}`) };
  });
  ok('vocab: "apply to existing captions" rewrites text and word timings', n.cnt === 1 && n.text === '오늘은 피지컬뷰티' && n.words[1] === '피지컬뷰티@1-3', JSON.stringify(n));
}

// ================================================================ 6b) 단어장 → 실제 받아쓰기(맥 say + whisper)
if (want('whisper') && process.platform === 'darwin' && whisperModel()) {
  const aiff = join(out, 'vocab-say.aiff');
  const wav = join(out, 'vocab-say.wav');
  spawnSync('/usr/bin/say', ['-v', 'Yuna', '-r', '150', '-o', aiff, '오늘은 피지컬뷰티 센터에서 데드리프트를 합니다.']);
  if (existsSync(aiff)) {
    execFileSync(vbin('ffmpeg'), ['-v', 'error', '-y', '-i', aiff, '-ar', '16000', '-ac', '1', wav]);
    const r = await S(async ({ wav }) => {
      const v = window.__hanra.vocab;
      v.saveVocab(['피지컬뷰티', '데드리프트']);
      const segs = await v.transcribeWithVocab('vocab-test', wav, { language: 'ko' });
      v.saveVocab([]);
      return segs.map((s) => s.text).join(' ').trim();
    }, { wav });
    ok('vocab end-to-end: whisper (with the prompt) + correction spells 피지컬뷰티 and 데드리프트 as registered', r.replace(/\s/g, '').includes('피지컬뷰티') && r.replace(/\s/g, '').includes('데드리프트'), r);
  }
}

// ================================================================ 7) 글꼴 더 받기(인터넷 필요)
if (want('font')) {
  const cat = await S(async () => {
    const list = await window.api.fontsList();
    return { n: list.length, ko: list.filter((f) => f.cat === 'ko').length, en: list.filter((f) => f.cat === 'en').length };
  });
  ok('fonts: catalogue of downloadable OFL fonts (Korean + Latin)', cat.n >= 20 && cat.ko >= 8 && cat.en >= 10, JSON.stringify(cat));
  const dl = await S(async () => {
    const f = window.__hanra.fontsExtra;
    const t = performance.now();
    try {
      await f.downloadFont('gasoekone');
      await f.downloadFont('bebasneue');
    } catch (e) {
      return { err: String(e) };
    }
    const c = document.createElement('canvas').getContext('2d');
    const w = (font, s) => ((c.font = `900 100px ${font}`), c.measureText(s).width);
    // 한글은 글자 폭이 모두 1em 이라 폭이 같다 → 한글은 먹이 차지하는 폭(잉크)으로 잰다
    const ink = (font, s) => ((c.font = `900 100px ${font}`), (() => { const m = c.measureText(s); return m.actualBoundingBoxLeft + m.actualBoundingBoxRight; })());
    return {
      ms: Math.round(performance.now() - t),
      loaded: document.fonts.check('100px "Gasoek One"', '가나다') && document.fonts.check('100px "Bebas Neue"', 'ABC'),
      koDef: ink('Pretendard', '가나다라마바사'), koNew: ink('"Gasoek One", Pretendard', '가나다라마바사'),
      enDef: w('Pretendard', 'PHYSICAL BEAUTY'), enNew: w('"Bebas Neue", Pretendard', 'PHYSICAL BEAUTY'),
      installed: (await window.api.fontsList()).filter((x) => x.installed).map((x) => x.id),
    };
  });
  ok('fonts: downloaded (Gasoek One, Bebas Neue), registered with the document and listed as installed', !dl.err && dl.loaded && dl.installed.includes('gasoekone') && dl.installed.includes('bebasneue'), dl.err ?? `${dl.ms}ms · ${dl.installed}`);
  ok('fonts: the new fonts render with a different text width than the default font', !dl.err && Math.abs(dl.koNew / dl.koDef - 1) > 0.02 && Math.abs(dl.enNew / dl.enDef - 1) > 0.1, dl.err ?? `ko ${dl.koDef.toFixed(0)}→${dl.koNew.toFixed(0)} · en ${dl.enDef.toFixed(0)}→${dl.enNew.toFixed(0)}`);
  if (!dl.err) {
    await fresh('1:1');
    const id = await mk('PHYSICAL BEAUTY', {}, { size: 0.1 });
    const def = await probe(WHITE, { at: 1.5 });
    await upd(id, { style: { ...(await S((id) => window.__hanra.useEditor.getState().find(id).clip.style, id)), font: 'Bebas Neue' } });
    await S(() => document.fonts.load('900 100px "Bebas Neue"', 'ABC'));
    const nw = await probe(WHITE, { at: 1.5 });
    ok('fonts: a text clip set to the downloaded font draws a different glyph width on the canvas', Math.abs((nw.maxX - nw.minX) - (def.maxX - def.minX)) > 0.05, `${((def.maxX - def.minX) * 1080).toFixed(0)}px → ${((nw.maxX - nw.minX) * 1080).toFixed(0)}px`);
  }
}

ok('no renderer errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await app.close();
const fail = results.filter((r) => !r.pass);
console.log(`\n${results.length - fail.length}/${results.length} passed · ${lap()}`);
process.exit(fail.length ? 1 : 0);
