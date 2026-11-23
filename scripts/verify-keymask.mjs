// 키프레임·마스크·추적 검증(캡컷 9.8 키프레임 그래프·효과 키프레임·펜 마스크·코너 핀·평면 추적·마스크 추적).
// 정답을 아는 합성 재료로 「결과가 실제로 바뀌는지」를 수치로 잰다.
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';

const fx = join(root, 'test-media', 'keymask');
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

// ---------- 정답을 아는 재료 ----------
const pat = join(fx, 'pattern.png');
if (!existsSync(pat)) ff('-f', 'lavfi', '-i', 'color=c=black:s=160x120', '-frames:v', '1', '-vf', "geq=r='128+120*sin(X/6.1)*cos(Y*Y/350+X/17)':g='255*mod(floor(X/10)+floor(Y/23),2)':b='128+120*sin(X*Y/300)'", pat);
const white = join(fx, 'white160.png');
if (!existsSync(white)) ff('-f', 'lavfi', '-i', 'color=c=white:s=160x120', '-frames:v', '1', white);
// 움직이며 커지는 무늬 사각형(x=120+60t, y=100+20sin2t, 폭 160+20t) — 같은 그래프에 흰 사각형을 넣은 영상이 정답
const graph = (fg) => `[0]geq=r='70+40*sin(X/37)*cos(Y/53)':g='80+30*sin(X/23+Y/41)':b='90+30*cos(X/61)'[bg];[1]scale=w='160+20*t':h=-2:eval=frame[fg];[bg][fg]overlay=x='120+60*t':y='100+20*sin(2*t)':shortest=1${fg}`;
const plane = join(fx, 'plane.mp4');
if (!existsSync(plane)) ff('-f', 'lavfi', '-i', 'color=c=0x303840:s=640x360:d=3:r=30', '-framerate', '30', '-loop', '1', '-i', pat, '-filter_complex', graph(''), '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', plane);
const truthVid = join(fx, 'plane_truth.mp4');
if (!existsSync(truthVid)) ff('-f', 'lavfi', '-i', 'color=c=black:s=640x360:d=3:r=30', '-framerate', '30', '-loop', '1', '-i', white, '-filter_complex', "[0]null[bg];[1]scale=w='160+20*t':h=-2:eval=frame[fg];[bg][fg]overlay=x='120+60*t':y='100+20*sin(2*t)':shortest=1", '-c:v', 'libx264', '-crf', '0', '-pix_fmt', 'yuv420p', truthVid);
const square = join(fx, 'moving_square.mp4');
if (!existsSync(square)) ff('-f', 'lavfi', '-i', 'color=c=black:s=640x360:d=3:r=30', '-f', 'lavfi', '-i', 'color=c=white:s=40x40:d=3:r=30', '-filter_complex', "[0][1]overlay=x='100+80*t':y='160+sin(t*2)*60'", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', square);
const quadImg = join(fx, 'quadrants.png');
if (!existsSync(quadImg)) ff('-f', 'lavfi', '-i', 'color=c=black:s=400x400', '-frames:v', '1', '-vf', "geq=r='if(lt(X,200),255,0)':g='if(lt(Y,200),if(lt(X,200),0,255),if(lt(X,200),255,0))':b='if(gte(X,200)*gte(Y,200),255,0)'", quadImg);
const red = join(fx, 'red.png');
if (!existsSync(red)) ff('-f', 'lavfi', '-i', 'color=c=0xd02020:s=320x320', '-frames:v', '1', red);
const grey = join(fx, 'grey.png');
if (!existsSync(grey)) ff('-f', 'lavfi', '-i', 'color=c=0x808080:s=320x320', '-frames:v', '1', grey);

// 정답 상자(프레임마다 흰 사각형 범위, 영상 픽셀)
const raw = execFileSync(FF, ['-v', 'error', '-i', truthVid, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 });
const truth = [];
for (let f = 0; f * 640 * 360 < raw.length; f++) {
  let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
  const o = f * 640 * 360;
  for (let y = 0; y < 360; y++)
    for (let x = 0; x < 640; x++)
      if (raw[o + y * 640 + x] > 128) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  truth.push([[x0, y0], [x1 + 1, y0], [x1 + 1, y1 + 1], [x0, y1 + 1]]);
}

const app = await electron.launch(launchOpts());
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && !/odml\.pa\.googleapis/.test(m.text()) && errors.push(m.text()));
await win.waitForSelector('.app');
const S = (fn, arg) => win.evaluate(fn, arg);
const PIX = `(async ([pts, wait]) => {
  await new Promise((r) => setTimeout(r, wait));
  const c = document.querySelector('.stage canvas');
  const g = c.getContext('2d');
  return pts.map(([x, y]) => Array.from(g.getImageData(Math.round(x * c.width), Math.round(y * c.height), 1, 1).data.slice(0, 3)));
})`;
const pix = (pts, wait = 450) => win.evaluate(`${PIX}(${JSON.stringify([pts, wait])})`);
const at = (t) => S((t) => window.__hanra.useEditor.getState().setTime(t), t);
const isRed = (c) => c[0] > 140 && c[1] < 90 && c[2] < 90;
const isBlack = (c) => c[0] < 30 && c[1] < 30 && c[2] < 30;
const fmt = (a) => JSON.stringify(a);

/** 새 프로젝트에 사진/영상 하나(꽉 채우기) */
const setup = (path, aspect = '1:1', fit = 'cover') =>
  S(async ({ path, aspect, fit }) => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    st.setAspect(aspect);
    st.commit((p) => {
      for (const t of p.tracks) t.clips = [];
      p.background = { mode: 'color', color: '#000000', blur: 40 };
    });
    const [id] = await h.importPaths([path]);
    const cid = h.useEditor.getState().placeMedia(id, { start: 0 });
    h.useEditor.getState().updateClip(cid, { fit, duration: 2 }, false);
    h.useEditor.getState().select([cid]);
    h.useEditor.getState().setTime(0.5);
    return cid;
  }, { path, aspect, fit });
const patch = (id, p) => S(({ id, p }) => window.__hanra.useEditor.getState().updateClip(id, p, false), { id, p });

// ================= 1) 베지어 이징 =================
const ease = await S(() => {
  const { types, keymask } = window.__hanra;
  const kfLin = [{ t: 0, v: 0, ease: 'linear' }, { t: 1, v: 1, ease: 'linear' }];
  const kfBz = [{ t: 0, v: 0, ease: 'linear', bz: [0.8, 0, 0.2, 1] }, { t: 1, v: 1, ease: 'linear' }];
  const lin = types.sampleKey(kfLin, 0.25, 0), bz = types.sampleKey(kfBz, 0.25, 0), bzMid = types.sampleKey(kfBz, 0.5, 0);
  // 프리셋 호환: inOut 프리셋 손잡이 ≈ inOut 공식, bz 없으면 예전 그대로
  const pb = keymask.presetBezier('inOut');
  let maxd = 0;
  for (let u = 0; u <= 1; u += 0.02) maxd = Math.max(maxd, Math.abs(types.cubicBezierEase(pb, u) - types.easeOf('inOut')(u)));
  const old = types.sampleKey([{ t: 0, v: 0, ease: 'inOut' }, { t: 1, v: 1, ease: 'inOut' }], 0.25, 0);
  return { lin, bz, bzMid, maxd, old };
});
ok('bezier ease: midway value differs from linear', Math.abs(ease.bz - ease.lin) > 0.15 && Math.abs(ease.bzMid - 0.5) < 0.02, `u=.25 linear ${ease.lin.toFixed(3)} vs bezier ${ease.bz.toFixed(3)}; u=.5 ${ease.bzMid.toFixed(3)}`);
ok('7 presets compatible: inOut preset handles ≈ inOut curve, no-bz keys unchanged', ease.maxd < 0.06 && Math.abs(ease.old - 0.0625) < 1e-9, `max diff ${ease.maxd.toFixed(3)}, inOut(.25)=${ease.old}`);

// 렌더 위치로: 가로 위치 0.2→0.8, t=0.5 에서 선형이면 0.35, 베지어면 훨씬 덜 감
let cid = await setup(red, '1:1', 'contain');
await patch(cid, { transform: { x: 0.5, y: 0.5, scale: 0.3, rotation: 0, opacity: 1 }, keyframes: { x: [{ t: 0, v: 0.2, ease: 'linear' }, { t: 2, v: 0.8, ease: 'linear' }] } });
await at(0.5);
await pix([[0, 0]]);
const cxLin = await S((id) => window.__hanra.player.bounds.get(id).cx / 1080, cid);
await patch(cid, { keyframes: { x: [{ t: 0, v: 0.2, ease: 'linear', bz: [0.8, 0, 0.2, 1] }, { t: 2, v: 0.8, ease: 'linear' }] } });
await at(0.5 + 1e-4);
await pix([[0, 0]]);
const cxBz = await S((id) => window.__hanra.player.bounds.get(id).cx / 1080, cid);
ok('bezier ease changes rendered position (preview)', Math.abs(cxLin - 0.35) < 0.005 && cxBz < 0.3, `linear ${cxLin.toFixed(3)} · bezier ${cxBz.toFixed(3)}`);

// 그래프 편집기 화면: 손잡이를 마우스로 끌면 베지어가 생긴다
await patch(cid, { keyframes: { x: [{ t: 0, v: 0.2, ease: 'inOut' }, { t: 2, v: 0.8, ease: 'linear' }] } });
await S((id) => window.__hanra.useEditor.getState().select([id]), cid);
await win.waitForSelector('svg.kgraph', { timeout: 5000 }).catch(() => {});
const nh = await win.locator('svg.kgraph circle[data-handle]').count();
let dragged = null;
if (nh) {
  const hd = win.locator('svg.kgraph circle[data-handle="0-0"]');
  await hd.scrollIntoViewIfNeeded();
  const bb = await hd.boundingBox();
  await win.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await win.mouse.down();
  await win.mouse.move(bb.x + bb.width / 2 + 25, bb.y + bb.height / 2 - 30, { steps: 5 });
  await win.mouse.up();
  dragged = await S((id) => window.__hanra.useEditor.getState().find(id).clip.keyframes.x[0].bz ?? null, cid);
}
ok('graph editor UI: handles shown, dragging a handle writes a bezier', nh >= 2 && Array.isArray(dragged) && dragged.length === 4, `handles ${nh}, bz ${fmt(dragged)}`);
const speedView = await win.locator('.sect:has(svg.kgraph) .seg button', { hasText: '속도' }).count();
ok('graph editor has value/speed views', speedView === 1);

// ================= 2) 확장 키프레임: 효과·필터·색 보정·글자 =================
cid = await setup(red);
await patch(cid, { effects: [{ type: 'letterbox', intensity: 0 }], keyframes: { 'fx.letterbox': [{ t: 0, v: 0, ease: 'linear' }, { t: 2, v: 1, ease: 'linear' }] } });
await at(0.05);
let [lb0] = await pix([[0.5, 0.04]]);
await at(1.0);
let [lb1a, lb1b] = await pix([[0.5, 0.04], [0.5, 0.08]]);
await at(1.95);
let [lb2] = await pix([[0.5, 0.08]]);
ok('effect intensity keyframe changes pixels over time (letterbox 0→1)', isRed(lb0) && isBlack(lb1a) && isRed(lb1b) && isBlack(lb2), `t0 ${lb0} · t1 ${lb1a}/${lb1b} · t1.95 ${lb2}`);

cid = await setup(grey);
await patch(cid, { keyframes: { 'adjust.brightness': [{ t: 0, v: -0.8, ease: 'linear' }, { t: 2, v: 0.8, ease: 'linear' }] } });
await at(0.02);
const [b0] = await pix([[0.5, 0.5]]);
await at(1.98);
const [b1] = await pix([[0.5, 0.5]]);
ok('color adjust keyframe (brightness) changes pixels over time', b1[0] - b0[0] > 80, `t0 ${b0} → t2 ${b1}`);

const bwId = await S(() => window.__hanra.presets.FILTERS.find((f) => /grayscale\(1\)/.test(f.css ?? ''))?.id);
cid = await setup(red);
await patch(cid, { filter: bwId, filterAmount: 0, keyframes: { filterAmount: [{ t: 0, v: 0, ease: 'linear' }, { t: 2, v: 1, ease: 'linear' }] } });
await at(0.02);
const [fa0] = await pix([[0.5, 0.5]]);
await at(1.98);
const [fa1] = await pix([[0.5, 0.5]]);
ok('filter strength keyframe changes pixels over time', fa0[0] - fa0[1] > 100 && fa1[0] - fa1[1] < 40, `${bwId}: t0 ${fa0} → t2 ${fa1}`);

// 글자 색·크기
const txt = await S(async () => {
  const h = window.__hanra;
  const st = h.useEditor.getState();
  st.commit((p) => {
    for (const t of p.tracks) t.clips = [];
  });
  const id = st.addText('가나다', undefined, { start: 0, duration: 2 });
  const c = h.useEditor.getState().find(id).clip;
  h.useEditor.getState().updateClip(id, { animIn: { type: 'none', duration: 0 }, animOut: { type: 'none', duration: 0 }, transform: { ...c.transform, y: 0.5 }, style: { ...c.style, size: 0.2, color: '#ff0000', strokeWidth: 0, shadow: 0, bgColor: 'transparent' }, keyframes: { 'style.color': [{ t: 0, v: 0xff0000, ease: 'linear' }, { t: 2, v: 0x0000ff, ease: 'linear' }] } }, false);
  h.useEditor.getState().select([id]);
  return id;
});
const REGION = `(async () => {
  await new Promise((r) => setTimeout(r, 450));
  const c = document.querySelector('.stage canvas');
  const g = c.getContext('2d');
  const d = g.getImageData(0, Math.round(c.height * 0.3), c.width, Math.round(c.height * 0.4)).data;
  let red = 0, blue = 0, lit = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] + d[i + 1] + d[i + 2] > 120) lit++;
    if (d[i] > 150 && d[i + 2] < 100) red++;
    if (d[i + 2] > 150 && d[i] < 100) blue++;
  }
  return { red, blue, lit };
})()`;
await at(0.02);
const tc0 = await win.evaluate(REGION);
await at(1.98);
const tc1 = await win.evaluate(REGION);
ok('text color keyframe: red → blue over time', tc0.red > 2000 && tc0.blue < 50 && tc1.blue > 2000 && tc1.red < 50, `t0 ${fmt(tc0)} · t2 ${fmt(tc1)}`);
await patch(txt, { keyframes: { 'style.size': [{ t: 0, v: 0.05, ease: 'linear' }, { t: 2, v: 0.2, ease: 'linear' }] } });
await at(0.02);
const ts0 = await win.evaluate(REGION);
await at(1.98);
const ts1 = await win.evaluate(REGION);
ok('text size keyframe grows glyphs over time', ts1.lit > ts0.lit * 6, `lit px ${ts0.lit} → ${ts1.lit}`);
const kfUi = await win.locator('.inspector button.kf[aria-label^="글자색 키프레임"]').count();
ok('keyframe ◇ buttons on new targets (text color)', kfUi === 1);

// ================= 3) 펜(베지어) 마스크 =================
cid = await setup(red);
const tri = { shape: 'pen', x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, feather: 0, invert: false, round: 0, pts: [{ x: -0.4, y: 0.4 }, { x: 0, y: -0.4 }, { x: 0.4, y: 0.4 }] };
await patch(cid, { mask: tri });
let [pIn, pOut1, pOut2] = await pix([[0.5, 0.7], [0.1, 0.1], [0.9, 0.2]]);
const base = pIn;
ok('pen mask: inside alpha 1, outside alpha 0', isRed(pIn) && isBlack(pOut1) && isBlack(pOut2), `in ${pIn} · out ${pOut1} ${pOut2}`);
await patch(cid, { mask: { ...tri, invert: true } });
[pIn, pOut1] = await pix([[0.5, 0.7], [0.1, 0.1]]);
ok('pen mask invert swaps inside/outside', isBlack(pIn) && isRed(pOut1), `in ${pIn} · out ${pOut1}`);
await patch(cid, { mask: { ...tri, feather: 0.3 } });
const [edge] = await pix([[0.3, 0.5]]);
const aEdge = edge[0] / base[0];
ok('pen mask feather: edge alpha partial', aEdge > 0.2 && aEdge < 0.8, `alpha ${aEdge.toFixed(2)}`);
await patch(cid, { mask: { ...tri, expand: 0.5 } });
const [ex1] = await pix([[0.27, 0.5]]);
await patch(cid, { mask: { ...tri, expand: -0.5 } });
const [ex2] = await pix([[0.33, 0.5]]);
await patch(cid, { mask: tri });
const [ex0a, ex0b] = await pix([[0.27, 0.5], [0.33, 0.5]]);
ok('mask expand grows (+) / shrinks (−) the shape', isBlack(ex0a) && isRed(ex0b) && isRed(ex1) && isBlack(ex2), `just outside: ${ex0a}→${ex1} · just inside: ${ex0b}→${ex2}`);
const sq = { shape: 'pen', x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, feather: 0, invert: false, round: 0, pts: [{ x: -0.3, y: -0.3 }, { x: 0.3, y: -0.3 }, { x: 0.3, y: 0.3 }, { x: -0.3, y: 0.3 }] };
await patch(cid, { mask: sq });
const [bzOff] = await pix([[0.5, 0.12]]);
await patch(cid, { mask: { ...sq, pts: [{ x: -0.3, y: -0.3, ox: 0.1, oy: -0.25 }, { x: 0.3, y: -0.3, ix: -0.1, iy: -0.25 }, sq.pts[2], sq.pts[3]] } });
const [bzOn] = await pix([[0.5, 0.12]]);
ok('pen mask bezier handles bend the edge', isBlack(bzOff) && isRed(bzOn), `${bzOff} → ${bzOn}`);
// 모양 키프레임: t=0 모양 기록 → t=1.5 에서 모든 점을 오른쪽으로
await patch(cid, { mask: sq, keyframes: {} });
await at(0);
await S((id) => window.__hanra.keymask.penShapeKey(id), cid);
await at(1.5);
await S((id) => {
  const k = window.__hanra.keymask;
  const c = window.__hanra.useEditor.getState().find(id).clip;
  c.mask.pts.forEach((p, i) => k.setPenPoint(id, i, { x: p.x + 0.15 }, false));
}, cid);
await at(0.0);
const [sk0L, sk0R] = await pix([[0.25, 0.5], [0.9, 0.5]]);
await at(1.5);
const [sk1L, sk1R] = await pix([[0.25, 0.5], [0.9, 0.5]]);
ok('pen mask shape keyframes animate the shape', isRed(sk0L) && isBlack(sk0R) && isBlack(sk1L) && isRed(sk1R), `t0 L${sk0L} R${sk0R} · t1.5 L${sk1L} R${sk1R}`);
// 마스크 위치 키프레임(원)
await patch(cid, { keyframes: {}, mask: { shape: 'circle', x: 0.25, y: 0.5, w: 0.3, h: 0.3, rotation: 0, feather: 0, invert: false, round: 0 } });
await patch(cid, { keyframes: { 'mask.x': [{ t: 0, v: 0.25, ease: 'linear' }, { t: 2, v: 0.75, ease: 'linear' }], 'mask.feather': [{ t: 0, v: 0, ease: 'linear' }, { t: 2, v: 0, ease: 'linear' }] } });
await at(0.02);
const [mk0L, mk0R] = await pix([[0.25, 0.5], [0.75, 0.5]]);
await at(1.98);
const [mk1L, mk1R] = await pix([[0.25, 0.5], [0.75, 0.5]]);
ok('mask position keyframe moves the mask', isRed(mk0L) && isBlack(mk0R) && isBlack(mk1L) && isRed(mk1R), `t0 ${mk0L}/${mk0R} · t2 ${mk1L}/${mk1R}`);
// 펜 UI: 점 찍기 모드에서 미리보기를 누르면 점이 늘어난다
await patch(cid, { keyframes: {}, mask: sq });
await at(0.5);
await S((id) => window.__hanra.keymask.setKmMode({ kind: 'pen', clipId: id, adding: true }), cid);
await win.waitForTimeout(300);
const npt0 = await win.locator('.km-pen-pt').count();
const stage = await win.locator('.stage').boundingBox();
await win.mouse.click(stage.x + stage.width * 0.5, stage.y + stage.height * 0.12);
await win.waitForTimeout(250);
const npt1 = await S((id) => window.__hanra.useEditor.getState().find(id).clip.mask.pts.length, cid);
const [added] = await pix([[0.5, 0.15]]);
await S(() => window.__hanra.keymask.setKmMode(null));
ok('pen UI: points shown, click adds a point that reshapes the mask', npt0 === 4 && npt1 === 5 && isRed(added), `handles ${npt0}, pts → ${npt1}, (0.5,0.15) ${added}`);

// ================= 4) 코너 핀(원근) =================
cid = await setup(quadImg, '1:1', 'contain');
const dstQ = [[0.15, 0.25], [0.75, 0.1], [0.92, 0.95], [0.1, 0.7]];
await patch(cid, { pin: { abs: true, pts: dstQ.flat() } });
const probes = [[0.03, 0.03, 'r'], [0.25, 0.25, 'r'], [0.75, 0.25, 'g'], [0.75, 0.75, 'b'], [0.25, 0.75, 'y'], [0.46, 0.46, 'r'], [0.54, 0.54, 'b'], [0.54, 0.46, 'g'], [0.46, 0.54, 'y']];
const mapped = await S(({ dstQ, probes }) => {
  const H = window.__hanra.homography;
  const h = H.unitToQuad(dstQ);
  // 선형(쌍선형) 보간이라면 갔을 자리와의 차이 — 원근이 실제로 반영되는지
  const bil = (u, v) => [0, 1].map((k) => (1 - u) * (1 - v) * dstQ[0][k] + u * (1 - v) * dstQ[1][k] + u * v * dstQ[2][k] + (1 - u) * v * dstQ[3][k]);
  return probes.map(([u, v]) => ({ p: H.applyH(h, u, v), b: bil(u, v) }));
}, { dstQ, probes });
const colorOk = (c, k) => (k === 'r' ? c[0] > 180 && c[1] < 80 && c[2] < 80 : k === 'g' ? c[1] > 180 && c[0] < 80 && c[2] < 80 : k === 'b' ? c[2] > 180 && c[0] < 80 && c[1] < 80 : c[0] > 180 && c[1] > 180 && c[2] < 80);
const pinCheck = async (label) => {
  const cols = await pix([...mapped.map((m) => m.p), [0.05, 0.05], [0.5, 0.03], [0.97, 0.5]]);
  const inside = probes.map((p, i) => colorOk(cols[i], p[2]));
  const outside = cols.slice(probes.length).every(isBlack);
  const path = await S(() => window.__hanra.cornerPin.pinDebug.lastPath);
  ok(`corner pin (${label}): each mapped point shows its corner color, outside empty`, inside.every(Boolean) && outside, `${path} · ${inside.map((x) => (x ? 1 : 0)).join('')} · out ${outside} · ${fmt(cols.slice(5, 9))}`);
  return cols;
};
const gpuCols = await pinCheck('GPU');
const perspPx = Math.max(...mapped.map((m) => Math.hypot(m.p[0] - m.b[0], m.p[1] - m.b[1]) * 1080));
ok('corner pin is a true perspective (differs from bilinear by > 5px)', perspPx > 5, `max ${perspPx.toFixed(1)} px`);
await S(() => (window.__hanra.cornerPin.pinDebug.forceCpu = true));
await at(0.5001);
const cpuCols = await pinCheck('CPU fallback');
await S(() => (window.__hanra.cornerPin.pinDebug.forceCpu = false));
const gcDiff = Math.max(...gpuCols.map((c, i) => Math.max(...c.map((v, k) => Math.abs(v - cpuCols[i][k])))));
ok('corner pin GPU and CPU agree', gcDiff < 40, `max channel diff ${gcDiff}`);
// 상대 핀: 왼위 모서리만 상자 안쪽으로 → 원래 왼위 구석은 비고 가운데는 그대로
await patch(cid, { pin: { pts: [0.3, 0.3, 0, 0, 0, 0, 0, 0] } });
await at(0.5002);
const [rp0, rp1] = await pix([[0.1, 0.1], [0.75, 0.75]]);
ok('corner pin (box-relative): moving one corner reshapes the clip', isBlack(rp0) && colorOk(rp1, 'b'), `${rp0} / ${rp1}`);
// 핀 키프레임: 왼쪽 두 모서리를 0→2초에 오른쪽으로
await patch(cid, { pin: { abs: true, pts: dstQ.flat() }, keyframes: { 'pin.0': [{ t: 0, v: 0.15, ease: 'linear' }, { t: 2, v: 0.45, ease: 'linear' }], 'pin.6': [{ t: 0, v: 0.1, ease: 'linear' }, { t: 2, v: 0.45, ease: 'linear' }] } });
await at(0.02);
const [pk0] = await pix([[0.3, 0.5]]);
await at(1.98);
const [pk1] = await pix([[0.3, 0.5]]);
ok('corner pin keyframes animate the corners', !isBlack(pk0) && isBlack(pk1), `t0 ${pk0} · t2 ${pk1}`);
// 핀 UI: 모서리 손잡이 4개, 끌면 값이 바뀐다
await patch(cid, { pin: { pts: [0, 0, 0, 0, 0, 0, 0, 0] }, keyframes: {} });
await at(0.5);
await S((id) => window.__hanra.keymask.setKmMode({ kind: 'pin', clipId: id }), cid);
await win.waitForTimeout(400);
const npin = await win.locator('.km-pin-pt').count();
const h0 = await win.locator('.km-pin-pt[data-i="0"]').boundingBox();
await win.mouse.move(h0.x + h0.width / 2, h0.y + h0.height / 2);
await win.mouse.down();
await win.mouse.move(h0.x + 60, h0.y + 40, { steps: 4 });
await win.mouse.up();
const pinAfter = await S((id) => window.__hanra.useEditor.getState().find(id).clip.pin.pts.slice(0, 2), cid);
await S(() => window.__hanra.keymask.setKmMode(null));
ok('corner pin UI: 4 corner handles, dragging moves the corner', npin === 4 && pinAfter[0] > 0.05 && pinAfter[1] > 0.03, `handles ${npin}, TL offset ${fmt(pinAfter.map((v) => +v.toFixed(3)))}`);

// 저장/불러오기(.hcut) 후 같은 결과
await patch(cid, { pin: { abs: true, pts: dstQ.flat() }, mask: { ...tri, invert: false }, keyframes: { 'mask.feather': [{ t: 0, v: 0, ease: 'linear', bz: [0.3, 0, 0.7, 1] }, { t: 2, v: 0, ease: 'linear' }] } });
await at(0.5);
const beforeSave = await pix([[0.5, 0.5], [0.3, 0.3], [0.7, 0.3]]);
const hcut = join(out, 'keymask.hcut');
await S(async (path) => {
  const h = window.__hanra;
  await window.api.saveProject(path, JSON.stringify(h.useEditor.getState().project));
  h.useEditor.getState().load(h.newProject ? h.newProject('1:1') : { ...h.useEditor.getState().project, tracks: h.useEditor.getState().project.tracks.map((t) => ({ ...t, clips: [] })) });
  await new Promise((r) => setTimeout(r, 200));
  await h.openPath(path);
  h.useEditor.getState().setTime(0.5);
}, hcut);
const afterLoad = await pix([[0.5, 0.5], [0.3, 0.3], [0.7, 0.3]], 700);
const loaded = await S(() => {
  const c = window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips)[0];
  return { pin: !!c?.pin?.abs, pen: c?.mask?.pts?.length, bz: !!c?.keyframes?.['mask.feather']?.[0]?.bz };
});
ok('.hcut save/load keeps pin, pen mask, bezier keys and renders the same', loaded.pin && loaded.pen === 3 && loaded.bz && beforeSave.every((c, i) => c.every((v, k) => Math.abs(v - afterLoad[i][k]) < 6)), `${fmt(loaded)} ${fmt(beforeSave)} vs ${fmt(afterLoad)}`);

// ================= 5) 평면 추적 =================
const vid = await setup(plane, '16:9', 'contain');
await patch(vid, { duration: 3 });
const ref = 1.0;
const fr = (t) => Math.floor(t * 30 + 0.003);
const toCanvas = (q) => q.map(([x, y]) => [x * 3, y * 3]);
await at(ref);
const tr = await S(async ({ vid, quad }) => window.__hanra.keymask.runPlaneTrack(vid, quad), { vid, quad: toCanvas(truth[fr(ref)]) });
let errs = [];
let back = 0, fwd = 0;
for (let i = 0; i < (tr?.times.length ?? 0); i++) {
  const t = tr.times[i];
  const gt = truth[fr(t)];
  if (!gt) continue;
  if (t < ref - 0.01) back++;
  if (t > ref + 0.01) fwd++;
  for (let k = 0; k < 4; k++) errs.push(Math.hypot(tr.quads[i][k][0] / 3 - gt[k][0], tr.quads[i][k][1] / 3 - gt[k][1]));
}
const meanE = errs.reduce((a, b) => a + b, 0) / Math.max(1, errs.length), maxE = Math.max(...errs);
ok('planar tracking: corner error vs ground truth (video px, moving + scaling plane)', errs.length > 100 && back >= 10 && fwd >= 20 && meanE < 2.5 && maxE < 6, `${tr?.times.length} times (back ${back}, fwd ${fwd}) · mean ${meanE.toFixed(2)} px · max ${maxE.toFixed(2)} px`);

// 위 트랙 사진을 평면에 붙이기
const tgt = await S(async ({ red }) => {
  const h = window.__hanra;
  const st = h.useEditor.getState();
  st.addTrack('video');
  const top = h.useEditor.getState().project.tracks.find((t) => t.kind === 'video');
  const [id] = await h.importPaths([red]);
  const c = h.useEditor.getState().placeMedia(id, { trackId: top.id, start: 0 });
  h.useEditor.getState().updateClip(c, { duration: 3, fit: 'contain' }, false);
  return c;
}, { red });
await at(ref);
await S(({ vid, tgt }) => window.__hanra.keymask.startPlaneSelect(vid), { vid, tgt });
await win.waitForTimeout(300);
const nPlanePts = await win.locator('.km-plane-pt').count();
await S(async ({ vid, tgt, quad }) => window.__hanra.keymask.planeTrackAttach(vid, tgt, quad), { vid, tgt, quad: toCanvas(truth[fr(ref)]) });
const attach = [];
for (const t of [0.3, 2.0, 2.8]) {
  await at(t);
  const g = truth[fr(t)];
  const cx = (g[0][0] + g[1][0]) / 2 / 640, cy = (g[0][1] + g[3][1]) / 2 / 360;
  const inner = [(g[0][0] + 6) / 640, (g[0][1] + 6) / 360];
  const outer = [(g[0][0] - 10) / 640, cy];
  const [c1, c2, c3] = await pix([[cx, cy], inner, outer], 900);
  attach.push({ t, ok: isRed(c1) && isRed(c2) && !isRed(c3), c1, c2, c3 });
}
const pinKeys = await S((tgt) => window.__hanra.useEditor.getState().find(tgt).clip.keyframes['pin.0']?.length ?? 0, tgt);
ok('planar track → photo pinned to the plane (inside red, just outside not) at 3 times', nPlanePts === 4 && attach.every((a) => a.ok) && pinKeys > 30, `plane handles ${nPlanePts}, pin keys ${pinKeys} · ${attach.map((a) => `${a.t}:${a.ok ? 'ok' : fmt([a.c1, a.c2, a.c3])}`).join(' ')}`);

// 추적 후 키프레임 수정: 지금 시점 왼위 모서리를 옮기면 그 시점만 바뀐다
const edit = await S(({ tgt }) => {
  const h = window.__hanra;
  const st = h.useEditor.getState();
  st.setTime(2.0);
  const c = st.find(tgt).clip;
  const n0 = c.keyframes['pin.0'].length;
  const b = h.player.bounds.get(tgt);
  h.keymask.setPinCorner(tgt, 0, 100, 100, b, false);
  const c2 = h.useEditor.getState().find(tgt).clip;
  const k = c2.keyframes['pin.0'].find((f) => Math.abs(f.t - 2.0) < 1 / 60);
  return { n0, n1: c2.keyframes['pin.0'].length, v: k?.v };
}, { tgt });
ok('tracked corners are editable keyframes', edit.n1 >= edit.n0 && Math.abs(edit.v - 100 / 1920) < 1e-6, fmt(edit));

// ================= 6) 마스크 추적 =================
const sqv = await setup(square, '16:9', 'contain');
await patch(sqv, { duration: 3 });
// t=1 에서 흰 사각형 중심(영상 px): (100+80+20, 160+sin2·60+20)
const sqC = (t) => [(100 + 80 * t + 20) / 640, (160 + Math.sin(2 * t) * 60 + 20) / 360];
await patch(sqv, { mask: { shape: 'circle', x: sqC(1)[0], y: sqC(1)[1], w: 0.12, h: 0.2, rotation: 0, feather: 0, invert: false, round: 0 } });
await at(2.0);
const [noTrack] = await pix([sqC(2)], 900);
await at(1.0);
await S((id) => window.__hanra.keymask.trackMask(id, 'point'), sqv);
const mtr = await S((id) => window.__hanra.useEditor.getState().find(id).clip.mask.track?.length ?? 0, sqv);
const follow = [];
for (const t of [0.2, 2.0, 2.7]) {
  await at(t);
  const [c] = await pix([sqC(t)], 900);
  follow.push(c);
}
ok('mask point tracking: mask follows the moving object', isBlack(noTrack) && mtr > 30 && follow.every((c) => c[0] > 180 && c[1] > 180), `untracked t2 ${noTrack} · ${mtr} keys · tracked ${fmt(follow)}`);
// 평면 마스크 추적: 무늬 사각형 위 사각 마스크가 크기·위치를 따라간다
const pv = await setup(plane, '16:9', 'contain');
await patch(pv, { duration: 3 });
const g1 = truth[fr(1)];
const mcx = (g1[0][0] + g1[1][0]) / 2 / 640, mcy = (g1[0][1] + g1[3][1]) / 2 / 360;
await patch(pv, { mask: { shape: 'rect', x: mcx, y: mcy, w: (g1[1][0] - g1[0][0]) / 640, h: (g1[3][1] - g1[0][1]) / 360, rotation: 0, feather: 0, invert: false, round: 0 } });
await at(1.0);
await S((id) => window.__hanra.keymask.trackMask(id, 'plane'), pv);
await at(2.5);
const g2 = truth[fr(2.5)];
const inR = [(g2[1][0] - 8) / 640, (g2[2][1] - 8) / 360]; // 2.5초의 오른쪽 아래 구석 안쪽(1초 마스크 밖)
const outL = [(g1[0][0] + 6) / 640, (g1[0][1] + 6) / 360]; // 1초 왼위 구석(2.5초엔 평면 밖)
const [pIn2, pOut2b] = await pix([inR, outL], 900);
ok('mask plane tracking: mask moves/scales with the plane', !isBlack(pIn2) && isBlack(pOut2b), `inside-new ${pIn2} · old-corner ${pOut2b}`);

// ================= 7) 미리보기 = 내보내기 =================
cid = await setup(quadImg, '1:1', 'contain');
await patch(cid, { pin: { abs: true, pts: dstQ.flat() }, effects: [{ type: 'letterbox', intensity: 0 }], keyframes: { 'fx.letterbox': [{ t: 0, v: 0, ease: 'linear' }, { t: 2, v: 1, ease: 'linear' }] } });
await at(1.0);
const prevPts = [...mapped.slice(1, 5).map((m) => m.p), [0.5, 0.04], [0.05, 0.5]];
const prevCols = await pix(prevPts);
const expPath = join(out, 'keymask-export.mp4');
await S(async ({ expPath }) => {
  const h = window.__hanra;
  await h.exportProject(h.useEditor.getState().project, { path: expPath, width: 540, height: 540, fps: 30, bitrate: 6e6, loudnorm: false, range: { a: 0, b: 2 } }, () => {}, new AbortController().signal);
}, { expPath });
const frame = execFileSync(FF, ['-v', 'error', '-ss', '1.0', '-i', expPath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 26 });
const expCols = prevPts.map(([x, y]) => {
  const o = (Math.round(y * 539) * 540 + Math.round(x * 539)) * 3;
  return [frame[o], frame[o + 1], frame[o + 2]];
});
const pe = Math.max(...prevCols.map((c, i) => Math.max(...c.map((v, k) => Math.abs(v - expCols[i][k])))));
ok('export matches preview (corner pin + effect keyframe)', pe < 45, `max diff ${pe} · preview ${fmt(prevCols)} · export ${fmt(expCols)}`);

const real = errors.filter((e) => !/DevTools|Autofill|GPU stall|WebGL|INFO:/.test(e));
ok('no renderer errors', real.length === 0, real.slice(0, 6).join(' | '));
await app.close();
const fails = results.filter((r) => !r.pass);
console.log(`\n${results.length - fails.length}/${results.length} checks passed`);
process.exit(fails.length ? 1 : 0);
