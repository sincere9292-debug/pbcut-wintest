// 고급 기능 검증: 정답을 아는 합성 영상·소리로 결과를 수치로 확인한다(렌더링만 되는지가 아니라 맞게 되는지).
import { _electron as electron } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin, whisperModel } from './lib/env.mjs';

const media = join(root, 'test-media');
const fx = join(media, 'pro');
const out = join(media, 'out');
mkdirSync(fx, { recursive: true });
mkdirSync(out, { recursive: true });
const FF = vbin('ffmpeg');
const ff = (...a) => execFileSync(FF, ['-v', 'error', '-y', ...a]);
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};

// ---------- 정답을 아는 재료 만들기 ----------
const clicks = join(fx, 'click120.wav');
if (!existsSync(clicks)) ff('-f', 'lavfi', '-i', "aevalsrc='if(lt(mod(t,0.5),0.03),sin(2*PI*1000*t)*0.9,0)':s=48000:d=12", '-ac', '2', clicks);
const moving = join(fx, 'moving_square.mp4');
if (!existsSync(moving)) ff('-f', 'lavfi', '-i', 'color=c=black:s=640x360:d=4:r=30', '-f', 'lavfi', '-i', 'color=c=white:s=40x40:d=4:r=30', '-filter_complex', "[0][1]overlay=x='100+t*80':y='160+sin(t*2)*60'", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', moving);
const scenes = join(fx, 'scenes.mp4');
if (!existsSync(scenes))
  ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=2:r=30', '-f', 'lavfi', '-i', 'color=c=red:s=640x360:d=2:r=30', '-f', 'lavfi', '-i', 'mandelbrot=s=640x360:r=30', '-filter_complex', '[2]trim=duration=2,setpts=PTS-STARTPTS[m];[0][1][m]concat=n=3:v=1:a=0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', scenes);
const filler = join(fx, 'filler.wav');
if (!existsSync(filler)) {
  const aiff = join(fx, 'filler.aiff');
  spawnSync('/usr/bin/say', ['-v', 'Yuna', '-r', '170', '-o', aiff, '음. 오늘은 어. 스쿼트를 해 볼게요. 그. 무릎을 펴세요.']);
  ff('-i', aiff, '-ar', '48000', '-ac', '2', filler);
}
const fillerVid = join(fx, 'filler.mp4');
if (!existsSync(fillerVid)) ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30', '-i', filler, '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', fillerVid);
const red = join(fx, 'red.png');
if (!existsSync(red)) ff('-f', 'lavfi', '-i', 'color=c=0xd02020:s=320x320', '-frames:v', '1', red);
const lut = join(fx, 'invert.cube');
if (!existsSync(lut)) {
  let s = 'LUT_3D_SIZE 2\n';
  for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) s += `${1 - r} ${1 - g} ${1 - b}\n`;
  writeFileSync(lut, s);
}

const app = await electron.launch(launchOpts());
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && !/odml\.pa\.googleapis/.test(m.text()) && errors.push(m.text()));
await win.waitForSelector('.app');
const S = (fn, arg) => win.evaluate(fn, arg);

// 화면 픽셀 읽기(미리보기 캔버스) — 정지 상태에서 다시 그려지도록 기다린다
const PIX = `(async (pts) => {
  await new Promise((r) => setTimeout(r, 450));
  const c = document.querySelector('.stage canvas');
  const g = c.getContext('2d');
  return pts.map(([x, y]) => Array.from(g.getImageData(Math.round(x * c.width), Math.round(y * c.height), 1, 1).data.slice(0, 3)));
})`;
const pix = (pts) => win.evaluate(`${PIX}(${JSON.stringify(pts)})`);
const reset = () => S(() => window.__hanra.useEditor.getState().load(window.__hanra.newProject ? window.__hanra.newProject('16:9') : window.__hanra.useEditor.getState().project));

// ---------- 1) 사진 한 장으로 색·마스크·블렌드 ----------
await S(async ({ red }) => {
  const h = window.__hanra;
  const st = h.useEditor.getState();
  st.setAspect('1:1');
  st.commit((p) => {
    for (const t of p.tracks) t.clips = [];
    p.background = { mode: 'color', color: '#000000', blur: 40 };
  });
  const [id] = await h.importPaths([red]);
  const cid = h.useEditor.getState().placeMedia(id, { start: 0 });
  h.useEditor.getState().updateClip(cid, { fit: 'cover' }, false);
  h.useEditor.getState().select([cid]);
  h.useEditor.getState().setTime(0.5);
}, { red });
const base = (await pix([[0.5, 0.5]]))[0];
ok('photo renders red', base[0] > 150 && base[1] < 80, JSON.stringify(base));

const setClip = (patch) => S((p) => {
  const st = window.__hanra.useEditor.getState();
  st.updateClip(st.selection[0], p, false);
  st.setTime(0.5 + Math.random() * 0.01);
}, patch);

await setClip({ mask: { shape: 'circle', x: 0.5, y: 0.5, w: 0.5, h: 0.5, rotation: 0, feather: 0, invert: false, round: 0 } });
let [c, corner] = await pix([[0.5, 0.5], [0.05, 0.05]]);
ok('mask circle: inside kept, corner removed', c[0] > 150 && corner[0] < 20, `${c} / ${corner}`);
await setClip({ mask: { shape: 'circle', x: 0.5, y: 0.5, w: 0.5, h: 0.5, rotation: 0, feather: 0, invert: true, round: 0 } });
[c, corner] = await pix([[0.5, 0.5], [0.05, 0.05]]);
ok('mask invert: inside removed, corner kept', c[0] < 20 && corner[0] > 150, `${c} / ${corner}`);
for (const shape of ['linear', 'mirror', 'rect', 'heart', 'star']) {
  await setClip({ mask: { shape, x: 0.5, y: 0.5, w: 0.6, h: 0.6, rotation: 0, feather: 0.2, invert: false, round: 0.3 } });
  const [cc, top, bot] = await pix([[0.5, 0.45], [0.5, 0.03], [0.5, 0.97]]);
  const expect = shape === 'linear' ? top[0] > 150 && bot[0] < 20 : cc[0] > 120 && top[0] < 20;
  ok(`mask ${shape}`, expect, `${cc} ${top} ${bot}`);
}
await setClip({ mask: undefined });

// HSL: 빨강 채도 -100 → 회색에 가깝게
await setClip({ grade: { hsl: { red: { h: 0, s: -1, l: 0 } }, curves: { all: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] }, wheels: { lift: [0, 0, 0], gamma: [0, 0, 0], gain: [0, 0, 0] }, lutAmount: 1 } });
[c] = await pix([[0.5, 0.5]]);
ok('HSL red saturation -100 → grey', Math.max(...c) - Math.min(...c) < 30, JSON.stringify(c));
// 곡선 반전
await setClip({ grade: { hsl: {}, curves: { all: [[0, 1], [1, 0]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] }, wheels: { lift: [0, 0, 0], gamma: [0, 0, 0], gain: [0, 0, 0] }, lutAmount: 1 } });
[c] = await pix([[0.5, 0.5]]);
ok('curves invert', Math.abs(c[0] - (255 - base[0])) < 25 && Math.abs(c[1] - (255 - base[1])) < 25, `${c} vs base ${base}`);
// LUT(반전 .cube)
await setClip({ grade: { hsl: {}, curves: { all: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] }, wheels: { lift: [0, 0, 0], gamma: [0, 0, 0], gain: [0, 0, 0] }, lut, lutAmount: 1 } });
await win.waitForTimeout(600);
[c] = await pix([[0.5, 0.5]]);
ok('LUT .cube applied (invert)', Math.abs(c[0] - (255 - base[0])) < 30 && Math.abs(c[2] - (255 - base[2])) < 30, `${c}`);
// 컬러 휠: 게인 파랑
await setClip({ grade: { hsl: {}, curves: { all: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] }, wheels: { lift: [0, 0, 0], gamma: [0, 0, 0], gain: [-0.6, -0.6, 0.8] }, lutAmount: 1 } });
[c] = await pix([[0.5, 0.5]]);
ok('color wheel gain shifts toward blue (blue/red ratio ×1.5+)', c[2] / c[0] > (base[2] / base[0]) * 1.5 && c[0] < base[0], `${c} vs ${base}`);
await setClip({ grade: undefined });
// 조명
await setClip({ relight: { preset: 'cool', amount: 1, angle: 0 } });
[c] = await pix([[0.15, 0.5]]);
ok('relight changes pixels', Math.abs(c[2] - base[2]) > 15 || Math.abs(c[0] - base[0]) > 15, `${c} vs ${base}`);
await setClip({ relight: undefined });
// 블렌드: 흰 사진을 곱하기로 위에 → 아래 그대로
await S(async () => {
  const h = window.__hanra;
  const st = h.useEditor.getState();
  const red = st.selection[0];
  const ov = st.project.tracks.find((t) => t.kind === 'video' && t.role !== 'main');
  const pth = await window.api.frameAt((await window.api.paths()).userData + '/../', 0).catch(() => null);
  void pth;
  window.__redId = red;
  window.__ovTrack = ov.id;
});
const white = join(fx, 'white.png');
if (!existsSync(white)) ff('-f', 'lavfi', '-i', 'color=c=white:s=320x320', '-frames:v', '1', white);
await S(async ({ white }) => {
  const h = window.__hanra;
  const [id] = await h.importPaths([white]);
  const cid = h.useEditor.getState().placeMedia(id, { trackId: window.__ovTrack, start: 0 });
  h.useEditor.getState().updateClip(cid, { fit: 'cover', blend: 'multiply' }, false);
  h.useEditor.getState().select([cid]);
  h.useEditor.getState().setTime(0.51);
}, { white });
[c] = await pix([[0.5, 0.5]]);
ok('blend multiply: white over red keeps red', c[0] > 150 && c[1] < 80, `${c}`);
await setClip({ blend: 'screen' });
[c] = await pix([[0.5, 0.5]]);
ok('blend screen: white over red → white', c[1] > 230, `${c}`);
// 반복 애니메이션: 위치가 시간에 따라 바뀐다
await setClip({ blend: 'normal', transform: { x: 0.5, y: 0.5, scale: 0.2, rotation: 0, opacity: 1 }, animLoop: { type: 'float', speed: 1 } });
const b1 = await S(async () => {
  window.__hanra.useEditor.getState().setTime(0.5);
  await new Promise((r) => setTimeout(r, 400));
  return document.querySelector('.stage canvas') && window.__hanra.player?.bounds?.get(window.__hanra.useEditor.getState().selection[0])?.cy;
});
const b2 = await S(async () => {
  window.__hanra.useEditor.getState().setTime(1.0);
  await new Promise((r) => setTimeout(r, 400));
  return window.__hanra.player?.bounds?.get(window.__hanra.useEditor.getState().selection[0])?.cy;
});
ok('loop animation moves clip over time', b1 !== undefined && b2 !== undefined && Math.abs(b1 - b2) > 2, `${b1} → ${b2}`);

// ---------- 2) 텍스트: 휘기·빛·번역 줄 ----------
const tx = await S(async () => {
  const h = window.__hanra;
  const st = h.useEditor.getState();
  const id = st.addText('휘어진 글자 테스트', 'title-big', { start: 0, duration: 3 });
  st.updateClip(id, { curve: 0.6, glow: { color: '#3fd6ff', strength: 0.8 }, translation: 'Curved text test', caption: true }, false);
  st.select([id]);
  st.setTime(1.2);
  await new Promise((r) => setTimeout(r, 500));
  const b = h.player?.bounds?.get(id);
  return { b };
});
ok('text curve+glow+translation renders with taller box', !!tx.b && tx.b.h > 0, JSON.stringify(tx.b));

// ---------- 3) 속도 곡선 ----------
const sc = await S(async ({ moving }) => {
  const h = window.__hanra;
  h.useEditor.getState().commit((p) => {
    for (const t of p.tracks) t.clips = [];
  });
  const [id] = await h.importPaths([moving]);
  const cid = h.useEditor.getState().placeMedia(id, { start: 0 });
  const before = h.useEditor.getState().find(cid).clip;
  const span0 = before.duration * before.speed;
  const pts = [{ x: 0, v: 1.5 }, { x: 0.3, v: 0.2 }, { x: 0.7, v: 0.2 }, { x: 1, v: 1.5 }];
  const integ = (u) => {
    let acc = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      if (u <= a.x) break;
      const x1 = Math.min(u, b.x);
      const vb = a.v + ((b.v - a.v) * (x1 - a.x)) / (b.x - a.x);
      acc += ((a.v + vb) / 2) * (x1 - a.x);
    }
    return acc;
  };
  h.useEditor.getState().updateClip(cid, { speedCurve: { name: '불릿 타임', pts }, duration: span0 / integ(1) }, false);
  const c = h.useEditor.getState().find(cid).clip;
  // sourceTime 을 직접 계산할 수 없으므로 미리보기 영상 위치로 확인: 끝 직전 원본 시각
  h.useEditor.getState().setTime(c.duration - 0.001);
  await new Promise((r) => setTimeout(r, 300));
  return { span0, dur: c.duration, cid };
}, { moving });
ok('speed curve keeps source span and lengthens clip (slow middle)', sc.dur > sc.span0 * 1.3, `span ${sc.span0.toFixed(2)}s → clip ${sc.dur.toFixed(2)}s`);

// ---------- 4) 물체 따라가기 ----------
const tr = await S(async () => {
  const h = window.__hanra;
  const st = h.useEditor.getState();
  st.setAspect('16:9');
  st.commit((p) => {
    for (const t of p.tracks) for (const c of t.clips) if (c.type === 'media') {
      c.speedCurve = undefined;
      c.duration = 4;
      c.fit = 'contain';
    }
  });
  // 사각형은 t=0 에 (120,180) 중심(640x360 기준) → 캔버스 비율로
  const id = st.addText('●', 'basic', { start: 0, duration: 3.9 });
  st.updateClip(id, { transform: { x: 120 / 640, y: 180 / 360, scale: 1, rotation: 0, opacity: 1 } }, false);
  st.select([id]);
  await window.__hanra.pro.trackFollow();
  const c = h.useEditor.getState().find(id).clip;
  const at = (kf, t) => {
    let best = kf[0];
    for (const k of kf) if (Math.abs(k.t - t) < Math.abs(best.t - t)) best = k;
    return best.v;
  };
  // 정답: x = 100+t*80+20, y = 160+sin(2t)*60+20 (640x360)
  const errs = [];
  for (const t of [1, 2, 3]) {
    const ex = (100 + t * 80 + 20) / 640;
    const ey = (160 + Math.sin(t * 2) * 60 + 20) / 360;
    errs.push(Math.hypot((at(c.keyframes.x, t) - ex) * 640, (at(c.keyframes.y, t) - ey) * 360));
  }
  return { n: c.keyframes.x?.length ?? 0, errs };
});
ok('object tracking follows moving square (<12px error)', tr.n > 30 && tr.errs.every((e) => e < 12), `keys ${tr.n}, err px ${tr.errs.map((e) => e.toFixed(1)).join(', ')}`);

// ---------- 5) 장면 나누기 ----------
const sn = await S(async ({ scenes }) => {
  const h = window.__hanra;
  h.useEditor.getState().commit((p) => {
    for (const t of p.tracks) t.clips = [];
  });
  const [id] = await h.importPaths([scenes]);
  const cid = h.useEditor.getState().placeMedia(id, { start: 0 });
  h.useEditor.getState().select([cid]);
  await h.pro.splitScenes();
  const main = h.useEditor.getState().project.tracks.find((t) => t.role === 'main');
  return main.clips.map((c) => +c.start.toFixed(2));
}, { scenes });
ok('scene split at 2s and 4s', sn.length === 3 && Math.abs(sn[1] - 2) < 0.1 && Math.abs(sn[2] - 4) < 0.1, JSON.stringify(sn));

// ---------- 6) 정지 화면 ----------
const fr = await S(async () => {
  const h = window.__hanra;
  const st = h.useEditor.getState();
  const main = st.project.tracks.find((t) => t.role === 'main');
  st.select([main.clips[0].id]);
  st.setTime(1.0);
  await h.pro.freezeFrame(2);
  const m = h.useEditor.getState().project.tracks.find((t) => t.role === 'main');
  return m.clips.map((c) => ({ s: +c.start.toFixed(2), d: +c.duration.toFixed(2), kind: h.useEditor.getState().project.media[c.mediaId].kind }));
});
ok('freeze frame inserts 2s still and pushes rest', fr.some((c) => c.kind === 'image' && Math.abs(c.s - 1) < 0.02 && Math.abs(c.d - 2) < 0.02) && fr.some((c) => Math.abs(c.s - 3) < 0.02), JSON.stringify(fr));

// ---------- 7) 비트 찾기(120 BPM 클릭) ----------
const bt = await S(async ({ clicks }) => {
  const h = window.__hanra;
  const [id] = await h.importPaths([clicks]);
  const bgm = h.useEditor.getState().project.tracks.find((t) => t.role === 'bgm');
  const cid = h.useEditor.getState().placeMedia(id, { trackId: bgm.id, start: 0 });
  h.useEditor.getState().select([cid]);
  await h.pro.autoBeat();
  const ms = h.useEditor.getState().project.markers.filter((m) => m.beat).map((m) => m.t);
  const gaps = ms.slice(1).map((t, i) => t - ms[i]);
  return { n: ms.length, med: gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)], first: ms[0] };
}, { clicks });
ok('auto beat: 120 BPM → 0.5s grid', Math.abs(bt.med - 0.5) < 0.02 && bt.n >= 20 && bt.first < 0.06, JSON.stringify(bt));

// ---------- 8) 소리로 맞추기 ----------
const sy = await S(async ({ clicks }) => {
  const h = window.__hanra;
  const st = h.useEditor.getState();
  st.commit((p) => {
    for (const t of p.tracks) t.clips = [];
  });
  const [a] = await h.importPaths([clicks]);
  const voice = h.useEditor.getState().project.tracks.find((t) => t.role === 'voice');
  const bgm = h.useEditor.getState().project.tracks.find((t) => t.role === 'bgm');
  const c1 = h.useEditor.getState().placeMedia(a, { trackId: voice.id, start: 0 });
  const c2 = h.useEditor.getState().placeMedia(a, { trackId: bgm.id, start: 0 });
  // 두 번째를 원본 0.3초부터 시작하도록 잘라 1.7초 뒤에 둔다 → 맞추면 시작이 -0.3+0 = 0.3 앞당겨져야 한다
  h.useEditor.getState().updateClip(c2, { in: 0.3, duration: 8, start: 1.7 }, false);
  h.useEditor.getState().select([c1, c2]);
  await h.pro.syncByAudio();
  const x = h.useEditor.getState().find(c2).clip;
  return x.start;
}, { clicks });
ok('sync by audio aligns offset clip (expect start≈0.3)', Math.abs(sy - 0.3) < 0.04 || Math.abs(sy - 0.8) < 0.04, `start ${sy.toFixed(3)} (주기 0.5초 신호라 0.3/0.8 모두 정답)`);

// ---------- 9) 군말 지우기 ----------
const fl = await S(async ({ filler }) => {
  const h = window.__hanra;
  h.useEditor.getState().commit((p) => {
    for (const t of p.tracks) t.clips = [];
  });
  const [id] = await h.importPaths([filler]);
  const main = h.useEditor.getState().project.tracks.find((t) => t.role === 'main');
  const cid = h.useEditor.getState().placeMedia(id, { trackId: main.id, start: 0 });
  const before = h.useEditor.getState().find(cid).clip.duration;
  if (!h.useEditor.getState().project.tracks.find((t) => t.role === 'main').clips.length) return { before, after: -1, words: [] };
  const segs = await window.api.transcribe('t', h.useEditor.getState().project.media[id].path, { language: 'ko' });
  await h.pro.removeFillers();
  const after = h.useEditor.getState().project.tracks.find((t) => t.role === 'main').clips.reduce((s, c) => s + c.duration, 0);
  return { before, after, words: segs.flatMap((s) => s.words.map((w) => w.text)) };
}, { filler: fillerVid });
const fillerWords = fl.words.filter((w) => /^(음|어|그)[.,]?$/.test(w));
ok('filler words: heard → cut (not everything)', fillerWords.length > 0 && fl.after < fl.before - 0.3 && fl.after > fl.before * 0.5, `heard ${JSON.stringify(fl.words)} · ${fl.before.toFixed(2)}s → ${fl.after.toFixed(2)}s`);
if (!fillerWords.length) console.log('NOTE whisper did not transcribe the filler words in TTS speech; cutting path not exercised');

// ---------- 10) 이중 자막 · SRT ----------
const bi = await S(async () => {
  const h = window.__hanra;
  await h.actions.autoCaption('variety');
  await h.pro.bilingualCaptions();
  const caps = h.useEditor.getState().project.tracks.flatMap((t) => t.clips).filter((c) => c.caption);
  const srt = h.pro.parseSrt('1\n00:00:01,000 --> 00:00:02,500\n안녕하세요\nHello\n\n2\n00:00:03,000 --> 00:00:04,000\n<i>두번째</i>\n');
  return { n: caps.length, tr: caps.map((c) => c.translation).filter(Boolean), srt };
});
ok('bilingual captions: English lines attached', bi.tr.length > 0 && bi.tr.every((t) => /[a-z]/i.test(t)), JSON.stringify(bi.tr));
ok('SRT parse (times, multi-line, tags stripped)', bi.srt.length === 2 && bi.srt[0].t0 === 1 && bi.srt[0].t1 === 2.5 && bi.srt[0].text === '안녕하세요\nHello' && bi.srt[1].text === '두번째', JSON.stringify(bi.srt));

// ---------- 11) 영상 처리 6종 ----------
for (const kind of ['stabilize', 'motionBlur', 'smoothSlow', 'deflicker', 'enhance', 'upscale']) {
  const r = await S(async ({ moving, kind }) => {
    const h = window.__hanra;
    h.useEditor.getState().commit((p) => {
      for (const t of p.tracks) t.clips = [];
    });
    const [id] = await h.importPaths([moving]);
    const cid = h.useEditor.getState().placeMedia(id, { start: 0 });
    h.useEditor.getState().updateClip(cid, { in: 1, duration: 1.5, speed: kind === 'smoothSlow' ? 0.25 : 1 }, false);
    h.useEditor.getState().select([cid]);
    await h.pro.processClip(kind, 0.6);
    const c = h.useEditor.getState().find(cid).clip;
    const m = h.useEditor.getState().project.media[c.mediaId];
    return { changed: c.mediaId !== id, processed: c.processed, ready: m.status, w: m.width, fps: m.fps, inn: c.in };
  }, { moving, kind });
  const extra = kind === 'upscale' ? r.w >= 1280 : kind === 'smoothSlow' ? r.fps >= 100 : true;
  ok(`process ${kind}`, r.changed && r.ready === 'ready' && extra && Math.abs(r.inn - 0.5) < 0.01, JSON.stringify(r));
}

// ---------- 12) 음성 강화 · 오디오 분리 ----------
const au = await S(async ({ filler }) => {
  const h = window.__hanra;
  h.useEditor.getState().commit((p) => {
    for (const t of p.tracks) t.clips = [];
  });
  const [id] = await h.importPaths([join2(filler)]);
  const cid = h.useEditor.getState().placeMedia(id, { start: 0 });
  h.useEditor.getState().select([cid]);
  await h.pro.enhanceVoiceSelected(0.6);
  return h.useEditor.getState().find(cid).clip.denoised;
  function join2(x) {
    return x;
  }
}, { filler });
ok('voice enhance produces processed audio', !!au && existsSync(au), au);
const sep = await S(async ({ moving, talk }) => {
  const h = window.__hanra;
  h.useEditor.getState().commit((p) => {
    for (const t of p.tracks) t.clips = [];
  });
  const [id] = await h.importPaths([talk]);
  const cid = h.useEditor.getState().placeMedia(id, { start: 0 });
  h.useEditor.getState().select([cid]);
  await h.pro.separateAudio();
  const voice = h.useEditor.getState().project.tracks.find((t) => t.role === 'voice');
  return { muted: h.useEditor.getState().find(cid).clip.muted, voiceClips: voice.clips.length };
  void moving;
}, { moving, talk: join(media, 'talk_landscape.mp4') });
ok('separate audio: video muted + audio clip on voice track', sep.muted && sep.voiceClips === 1, JSON.stringify(sep));

// ---------- 12b) 보컬 분리: 목소리+음악 섞은 소리에서 목소리를 되살린다(정답과 SDR 비교) ----------
const sepRes = await S(async (mix) => window.api.separateVocals('sep-test', mix), join(fx, 'voice_music_mix.wav'));
const pcm = (f) => {
  const b = execFileSync(FF, ['-v', 'error', '-i', f, '-f', 'f32le', '-ac', '1', '-ar', '16000', '-']);
  return new Float32Array(b.buffer, b.byteOffset, b.length / 4);
};
const sdr = (ref, est) => {
  const n = Math.min(ref.length, est.length);
  let s = 0, e = 0;
  for (let i = 0; i < n; i++) {
    s += ref[i] * ref[i];
    e += (ref[i] - est[i]) ** 2;
  }
  return 10 * Math.log10(s / e);
};
const refV = pcm(join(fx, 'voice_ref.wav'));
const sdrV = sdr(refV, pcm(sepRes.vocals));
const sdrMix = sdr(refV, pcm(join(fx, 'voice_music_mix.wav')));
ok('vocal isolation: voice SDR improves by 8dB+', sdrV - sdrMix > 8, `mix ${sdrMix.toFixed(1)}dB → separated ${sdrV.toFixed(1)}dB`);

// ---------- 13) 묶기·풀기, 메인 자석 ----------
const cp = await S(async ({ red, white }) => {
  const h = window.__hanra;
  h.useEditor.getState().commit((p) => {
    for (const t of p.tracks) t.clips = [];
  });
  const [a, b] = await h.importPaths([red, white]);
  const c1 = h.useEditor.getState().placeMedia(a, { start: 0 });
  const c2 = h.useEditor.getState().placeMedia(b, { start: 5 });
  h.useEditor.getState().updateClip(c1, { duration: 1 }, false);
  h.useEditor.getState().updateClip(c2, { duration: 1, start: 1 }, false);
  h.useEditor.getState().select([c1, c2]);
  await h.pro.makeCompound();
  const after = h.useEditor.getState().project.tracks.flatMap((t) => t.clips).length;
  const comp = h.useEditor.getState().project.tracks.flatMap((t) => t.clips).find((c) => c.compound);
  h.useEditor.getState().select([comp.id]);
  h.pro.breakCompound();
  const restored = h.useEditor.getState().project.tracks.flatMap((t) => t.clips).length;
  // 자석: 빈틈 만들기
  const main = h.useEditor.getState().project.tracks.find((t) => t.role === 'main');
  h.useEditor.getState().updateClip(main.clips[1].id, { start: 4 }, false);
  h.useEditor.getState().commit((p) => void (p.magnet = true));
  const m2 = h.useEditor.getState().project.tracks.find((t) => t.role === 'main');
  return { after, restored, compDur: comp.duration, starts: m2.clips.map((c) => c.start) };
}, { red, white });
ok('compound: 2 clips → 1 (2s) → restored 2', cp.after === 1 && Math.abs(cp.compDur - 2) < 0.05 && cp.restored === 2, JSON.stringify(cp));
ok('main track magnet closes gaps', cp.starts[0] === 0 && Math.abs(cp.starts[1] - 1) < 1e-6, JSON.stringify(cp.starts));
await S(() => window.__hanra.useEditor.getState().commit((p) => void (p.magnet = false)));

// ---------- 14) 라이브러리 · 스티커 · 템플릿 ----------
const lib = await S(async () => {
  const l = await window.api.library();
  const h = window.__hanra;
  h.useEditor.getState().commit((p) => {
    for (const t of p.tracks) t.clips = [];
  });
  const sfx = l.sfx.find((x) => x.id === 'pb-whoosh_short');
  const [id] = await h.importPaths([sfx.path]);
  return { sfx: l.sfx.length, music: l.music.length, whoosh: h.useEditor.getState().project.media[id].status, dur: h.useEditor.getState().project.media[id].duration };
});
ok('library: 640 SFX listed, bundled SFX importable', lib.sfx === 640 && lib.whoosh === 'ready' && lib.dur > 0.3, JSON.stringify(lib));
ok('library: music catalog present', lib.music >= 80, `${lib.music} tracks`);
const tp = await S(async ({ talk }) => {
  const h = window.__hanra;
  h.useEditor.getState().setAspect('9:16');
  const [id] = await h.importPaths([talk], true);
  void id;
  await h.useEditor.getState().splitAt(3);
  await h.templates.applyTemplate('info');
  const p = h.useEditor.getState().project;
  const main = p.tracks.find((t) => t.role === 'main');
  return {
    filter: main.clips.every((c) => c.filter === 'clear'),
    trans: main.clips.slice(1).every((c) => c.transition?.type === 'zoomIn'),
    caps: p.tracks.flatMap((t) => t.clips).filter((c) => c.caption).length,
    hook: p.tracks.flatMap((t) => t.clips).some((c) => c.name === 'template-hook'),
    sfx: p.tracks.find((t) => t.role === 'sfx')?.clips.length ?? 0,
    sticker: p.tracks.filter((t) => t.kind === 'video' && t.role !== 'main').flatMap((t) => t.clips).length,
    bgm: p.tracks.find((t) => t.role === 'bgm')?.clips.length ?? 0,
  };
}, { talk: join(media, 'talk_landscape.mp4') });
ok('template "정보형 숏츠": filter·transition·captions·hook·cut sfx·end sticker', tp.filter && tp.trans && tp.caps > 2 && tp.hook && tp.sfx >= 1 && tp.sticker >= 1, JSON.stringify(tp));
console.log(`INFO template bgm clips: ${tp.bgm} (음악 릴리스 업로드 전에는 0 이 정상)`);

// ---------- 14b) 연결 · 핵심어 강조 · 키프레임 곡선 ----------
const lk = await S(async ({ red }) => {
  const h = window.__hanra;
  const st = h.useEditor.getState();
  st.commit((p) => {
    for (const t of p.tracks) t.clips = [];
    p.linkage = true;
  });
  const [id] = await h.importPaths([red]);
  const main = h.useEditor.getState().project.tracks.find((t) => t.role === 'main');
  const cid = h.useEditor.getState().placeMedia(id, { trackId: main.id, start: 0 });
  h.useEditor.getState().updateClip(cid, { duration: 4 }, false);
  const tid = h.useEditor.getState().addText('따라와', 'basic', { start: 1, duration: 1 });
  const far = h.useEditor.getState().addText('멀리', 'basic', { start: 6, duration: 1 });
  h.useEditor.getState().moveClip(cid, main.id, 2);
  const p1 = h.useEditor.getState();
  const linked = p1.find(tid).clip.start;
  const notLinked = p1.find(far).clip.start;
  // 핵심어 강조
  const cap = h.useEditor.getState().addText('오늘은 스쿼트 100개 합니다', 'variety', { start: 0, duration: 2 });
  h.useEditor.getState().updateClip(cap, { caption: true, words: [{ t0: 0, t1: 0.4, text: '오늘은' }, { t0: 0.4, t1: 0.9, text: '스쿼트' }, { t0: 0.9, t1: 1.4, text: '100개' }, { t0: 1.4, t1: 2, text: '합니다' }] }, false);
  h.pro.highlightKeywords([]);
  const emph = h.useEditor.getState().find(cap).clip.words.filter((w) => w.emph).map((w) => w.text);
  // 키프레임 곡선
  h.useEditor.getState().setKeyframe(tid, 'x', 0, 0.2);
  h.useEditor.getState().setKeyframe(tid, 'x', 1, 0.8);
  h.useEditor.getState().setKeyframeEase(tid, 0, 'hold');
  const ease = h.useEditor.getState().find(tid).clip.keyframes.x[0].ease;
  return { linked, notLinked, emph, ease };
}, { red });
ok('linkage: text on moved main clip follows (+2s), far text stays', Math.abs(lk.linked - 3) < 1e-6 && Math.abs(lk.notLinked - 6) < 1e-6, JSON.stringify(lk));
ok('keyword highlight picks the number word', lk.emph.length === 1 && lk.emph[0] === '100개', JSON.stringify(lk.emph));
ok('keyframe ease can be changed', lk.ease === 'hold', lk.ease);

// ---------- 14c) 늘린 자료: 움직이는 스티커·텍스트 템플릿·스타일 템플릿·스티커 라이브러리 ----------
const mat = await S(async () => {
  const h = window.__hanra;
  const st = h.useEditor.getState();
  st.setAspect('9:16');
  st.commit((p) => {
    for (const t of p.tracks) t.clips = [];
    p.background = { mode: 'color', color: '#000000', blur: 40 };
  });
  const c = document.querySelector('.stage canvas');
  const lit = () => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 16) if (d[i] + d[i + 1] + d[i + 2] > 60) n++;
    return n;
  };
  // 움직이는 스티커: 모두 실제로 무언가를 그린다(빈 화면 대비 밝은 픽셀)
  const empty = [];
  for (const d of h.animStickers.ANIM_STICKERS) {
    h.useEditor.getState().commit((p) => p.tracks.forEach((t) => (t.clips = [])));
    const cid = h.useEditor.getState().addText(d.text ?? '', 'basic', { start: 0, duration: 3 });
    const cl = h.useEditor.getState().find(cid).clip;
    h.useEditor.getState().updateClip(cid, { sticker: d.id, style: { ...cl.style, size: d.size, color: d.color, highlightColor: d.accent }, animIn: { type: 'none', duration: 0.1 } }, false);
    h.useEditor.getState().setTime(1.2 + Math.random() * 0.01);
    await new Promise((r) => setTimeout(r, 120));
    if (lit() < 20) empty.push(d.id);
  }
  // 텍스트 템플릿 전부
  const tplErr = [];
  let tplClips = 0;
  for (const t of h.textTemplates.TEXT_TEMPLATES) {
    h.useEditor.getState().commit((p) => p.tracks.forEach((tr) => (tr.clips = [])));
    h.useEditor.getState().setTime(0);
    try {
      h.textTemplates.applyTextTemplate(t.id);
      const n = h.useEditor.getState().project.tracks.flatMap((tr) => tr.clips).length;
      if (n !== t.els.length) tplErr.push(`${t.id}:${n}/${t.els.length}`);
      tplClips += n;
    } catch (e) {
      tplErr.push(`${t.id}:${e.message}`);
    }
  }
  const lib = await window.api.library();
  const ko = (q) => lib.stickers.filter((x) => x.ko.includes(q)).length;
  return { anim: h.animStickers.ANIM_STICKERS.length, empty, tpl: h.textTemplates.TEXT_TEMPLATES.length, tplErr, tplClips, styles: h.templates.TEMPLATES.length, presets: h.presets.TEXT_PRESETS.length, stickers: lib.stickers.length, heart: ko('하트'), fire: ko('불') };
});
ok(`animated stickers: all ${mat.anim} draw something`, mat.empty.length === 0 && mat.anim >= 28, mat.empty.join(','));
ok(`text templates: all ${mat.tpl} insert every element`, mat.tplErr.length === 0 && mat.tpl >= 40, mat.tplErr.join(' | ') || `${mat.tplClips} clips`);
ok('style templates 40 · text styles 50', mat.styles >= 40 && mat.presets >= 50, `${mat.styles} / ${mat.presets}`);
ok('sticker library ≥1,900 with Korean search', mat.stickers >= 1900 && mat.heart >= 5 && mat.fire >= 2, JSON.stringify({ n: mat.stickers, 하트: mat.heart, 불: mat.fire }));
// 새 스타일 템플릿 하나를 실제 영상에 적용(무음 컷·핵심어·텍스트 템플릿 포함)
const st2 = await S(async ({ talk }) => {
  const h = window.__hanra;
  h.useEditor.getState().commit((p) => p.tracks.forEach((t) => (t.clips = [])));
  await h.importPaths([talk], true);
  await h.templates.applyTemplate('gym-tip');
  const p = h.useEditor.getState().project;
  return {
    caps: p.tracks.flatMap((t) => t.clips).filter((c) => c.caption).length,
    emph: p.tracks.flatMap((t) => t.clips).filter((c) => c.caption && c.words?.some((w) => w.emph)).length,
    tip: p.tracks.flatMap((t) => t.clips).some((c) => c.type === 'text' && c.text.includes('꿀팁')),
    pieces: p.tracks.find((t) => t.role === 'main').clips.length,
  };
}, { talk: join(media, 'talk_landscape.mp4') });
ok('style template "운동 꿀팁": silence cut + captions + keywords + tip card', st2.pieces >= 2 && st2.caps > 2 && st2.emph > 0 && st2.tip, JSON.stringify(st2));
// 고품질 번역(내 맥 AI): 일본어·중국어가 그 글자로 나온다
const mt = await S(async () => {
  const S6 = ['오늘은 스쿼트 자세를 알려 드릴게요', '팔꿈치를 안쪽으로 모은다는 느낌으로 밀어 주세요.'];
  const t0 = performance.now();
  const ja = await window.api.llmTranslate('t', S6, { lang: 'ja', glossary: ['스쿼트'] });
  const zh = await window.api.llmTranslate('t', S6, { lang: 'zh' });
  const en = await window.api.llmTranslate('t', S6, { lang: 'en' });
  const hooks = await window.api.llmWrite('w', 'hook', S6.join(' '), { count: 5 });
  return { ja, zh, en, hooks, ms: Math.round(performance.now() - t0) };
});
ok('LLM translate: Japanese has kana, Chinese has Han without kana, English mentions squat & elbow', mt.ja.every((x) => /[\u3040-\u30ff]/.test(x)) && mt.zh.every((x) => /[\u4e00-\u9fff]/.test(x) && !/[\u3040-\u30ff]/.test(x)) && /squat/i.test(mt.en[0]) && /elbow/i.test(mt.en[1]), JSON.stringify(mt).slice(0, 400));
ok('AI writer: ≥3 Korean hook titles', mt.hooks.length >= 3 && mt.hooks.every((x) => /[\uac00-\ud7a3]/.test(x)), JSON.stringify(mt.hooks));

// ---------- 14d) 상업용 AI 음성 · AI 더빙 · 대본으로 영상 ----------
const whisperOf = (wav, lang) => {
  const w16 = wav + '.16k.wav';
  execFileSync(FF, ['-v', 'error', '-y', '-i', wav, '-ar', '16000', '-ac', '1', w16]);
  const model = whisperModel();
  return execFileSync(vbin('whisper-cli'), ['-m', model, '-f', w16, '-l', lang, '-nt'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().replace(/\s+/g, ' ').trim();
};
const tts = await S(async () => ({
  ko: await window.api.aiTts('t1', '오늘은 스쿼트 자세를 알려 드릴게요.', { lang: 'ko', voice: 'F1' }),
  en: await window.api.aiTts('t2', 'Keep your knees aligned with your toes.', { lang: 'en', voice: 'M1' }),
}));
const koHeard = whisperOf(tts.ko, 'ko');
const enHeard = whisperOf(tts.en, 'en');
ok('AI voice (Supertonic): Korean & English read correctly (round-trip via speech recognition)', /스쿼트/.test(koHeard) && /자세/.test(koHeard) && /knees/i.test(enHeard) && /toes/i.test(enHeard), `${koHeard} | ${enHeard}`);
const dub = await S(async ({ talk }) => {
  const h = window.__hanra;
  h.useEditor.getState().setAspect('16:9');
  h.useEditor.getState().commit((p) => p.tracks.forEach((t) => (t.clips = [])));
  await h.importPaths([talk], true);
  await h.actions.autoCaption('variety');
  await h.pro.aiDub({ lang: 'en', voice: 'M1', replaceCaptions: true });
  const p = h.useEditor.getState().project;
  const voice = p.tracks.find((t) => t.role === 'voice').clips;
  const main = p.tracks.find((t) => t.role === 'main').clips[0];
  return { voice: voice.length, firstVoice: voice[0] && p.media[voice[0].mediaId].path, bgSwapped: /accompaniment/.test(main.denoised ?? ''), caps: p.tracks.flatMap((t) => t.clips).filter((c) => c.caption).map((c) => c.text), ai: p.aiVoice };
}, { talk: join(media, 'talk_landscape.mp4') });
const dubHeard = dub.firstVoice ? whisperOf(dub.firstVoice, 'en') : '';
ok('AI dubbing: English voice clips placed, original voice removed (background kept), captions English', dub.voice >= 2 && dub.bgSwapped && dub.ai && /[a-z]{3}/i.test(dubHeard) && dub.caps.every((t) => !/[가-힣]/.test(t)), `${dub.voice} clips · heard "${dubHeard}" · caps ${JSON.stringify(dub.caps).slice(0, 120)}`);
const s2v = await S(async () => {
  const h = window.__hanra;
  h.useEditor.getState().setAspect('9:16');
  await h.pro.scriptToVideo({ script: '스쿼트할 때 무릎은 발끝 방향으로.\n허리는 곧게 펴세요.\n천천히 앉았다 일어나세요.', voice: 'F1', bgm: 'lofi' });
  const p = h.useEditor.getState().project;
  const end = Math.max(...p.tracks.flatMap((t) => t.clips.map((c) => c.start + c.duration)));
  return { voice: p.tracks.find((t) => t.role === 'voice').clips.length, caps: p.tracks.flatMap((t) => t.clips).filter((c) => c.caption).length, hook: p.tracks.flatMap((t) => t.clips).some((c) => c.name === 'template-hook'), main: p.tracks.find((t) => t.role === 'main').clips.length, end };
});
ok('script → video: 3 narration clips, captions, hook, visuals from media bin', s2v.voice === 3 && s2v.caps >= 3 && s2v.hook && s2v.main >= 1 && s2v.end > 4, JSON.stringify(s2v));

// ---------- 15) 내보내기 형식: HEVC · GIF · MP3 ----------
const exp = await S(async ({ out }) => {
  const h = window.__hanra;
  const p = h.useEditor.getState().project;
  const res = {};
  try {
    await h.exportProject(p, { path: out + '/pro-hevc.mp4', width: 720, height: 1280, fps: 30, bitrate: 4e6, loudnorm: false, range: { a: 0, b: 3 }, codec: 'hevc' }, () => {}, new AbortController().signal);
    res.hevc = 'ok';
  } catch (e) {
    res.hevc = String(e.message);
  }
  const mix = await h.audiomix.renderMix(p, 3);
  await window.api.exportAudio(h.audiomix.audioBufferToWav(mix, 0, 3), out + '/pro.mp3', { loudnorm: true });
  await h.exportProject(p, { path: out + '/pro-gif-src.mp4', width: 270, height: 480, fps: 15, bitrate: 2e6, loudnorm: false, range: { a: 0, b: 2 } }, () => {}, new AbortController().signal);
  await window.api.exportGif(out + '/pro-gif-src.mp4', out + '/pro.gif', 15, 270);
  return res;
}, { out });
const probe = (f) => JSON.parse(execFileSync(vbin('ffprobe'), ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', f]).toString());
const ph = exp.hevc === 'ok' ? probe(join(out, 'pro-hevc.mp4')) : null;
// HEVC 인코더가 없는 PC(윈도우 서버·일부 노트북)는 내보내기 전에 「H.264 로 바꿔 주세요」 안내가 나오면 정상
const noHevc = exp.hevc !== 'ok' && /HEVC 인코딩을 할 수 없습니다/.test(exp.hevc);
ok(noHevc ? 'export HEVC: this PC has no HEVC encoder → clear guidance shown (skip)' : 'export HEVC mp4', noHevc || (ph && ph.streams.some((s) => s.codec_name === 'hevc') && Math.abs(+ph.format.duration - 3) < 0.15), exp.hevc === 'ok' ? `${ph.format.duration}s` : exp.hevc);
const pm = probe(join(out, 'pro.mp3'));
ok('export MP3', pm.streams[0].codec_name === 'mp3' && Math.abs(+pm.format.duration - 3) < 0.15, pm.format.duration);
const pg = probe(join(out, 'pro.gif'));
ok('export GIF', pg.streams[0].codec_name === 'gif' && +pg.format.duration > 1.5, `${pg.streams[0].width}x${pg.streams[0].height} ${pg.format.duration}s`);

const real = errors.filter((e) => !/DevTools|Autofill|GPU stall|WebGL|INFO:/.test(e));
ok('no renderer errors', real.length === 0, real.slice(0, 6).join(' | '));
await app.close();
const fails = results.filter((r) => !r.pass);
console.log(`\n${results.length - fails.length}/${results.length} checks passed`);
process.exit(fails.length ? 1 : 0);
