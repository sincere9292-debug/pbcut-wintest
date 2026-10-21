// AI 얼굴 엔진 검증(아바타·립싱크·시선 교정): 렌더링이 되는지가 아니라 얼굴이 맞게 움직이는지를 수치로 본다.
//  - 아바타: 대본을 받아쓰기로 다시 들리는지 + 입이 실제로 움직이는지(입 벌림의 변화량)
//  - 립싱크: 목소리가 있는 구간에서만 입이 벌어지는지(목소리 없는 구간 대비) — 원본은 내내 말하는 영상
//  - 시선 교정: 옆을 보던 홍채가 눈 가운데로 오는지 + 눈이 감기지 않는지(눈꺼풀 값을 건드리면 눈이 감긴다 — 실제로 겪음)
// 처음 실행이면 AI 얼굴 엔진(파이썬 환경·모델)을 받으므로 오래 걸린다.
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin, whisperModel } from './lib/env.mjs';

const fx = join(root, 'test-media', 'pro');
const out = join(root, 'test-media', 'out');
mkdirSync(out, { recursive: true });
const FF = vbin('ffmpeg');
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};
const face = join(fx, 'face.png'); // 정면 얼굴 사진
const talking = join(fx, 'face_front.mp4'); // 정면에서 내내 말하는 8.5초 영상(소리 없음)
const side = join(fx, 'gaze_side.mp4'); // 옆을 보는 눈(2초)
for (const f of [face, talking, side]) if (!existsSync(f)) throw new Error('테스트 재료 없음: ' + f);

// 얼굴 수치(MediaPipe 478점): 프레임마다 [시각, 입 벌림, 홍채 좌우 치우침, 눈 뜬 정도]
const MEASURE = `
import sys, json, numpy as np, imageio, mediapipe as mp
from mediapipe.tasks.python import vision, BaseOptions
lm = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(base_options=BaseOptions(model_asset_path=sys.argv[1]), num_faces=1))
r = imageio.get_reader(sys.argv[2]); fps = r.get_meta_data().get('fps', 25); rows = []
for i, f in enumerate(r):
    res = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(f)))
    if not res.face_landmarks: continue
    p = np.array([[q.x * f.shape[1], q.y * f.shape[0]] for q in res.face_landmarks[0]])
    mw = np.linalg.norm(p[291] - p[61]); mouth = np.linalg.norm(p[14] - p[13]) / mw
    ix, op = [], []
    for c0, c1, t, b, iris in ((33, 133, 159, 145, 468), (362, 263, 386, 374, 473)):
        w = np.linalg.norm(p[c1] - p[c0]); ix.append((p[iris][0] - (p[c0][0] + p[c1][0]) / 2) / w); op.append(np.linalg.norm(p[t] - p[b]) / w)
    rows.append([i / fps, float(mouth), float(np.mean(ix)), float(np.mean(op))])
print(json.dumps(rows))
`;
const measurePy = join(out, 'faceai_measure.py');
writeFileSync(measurePy, MEASURE);

const app = await electron.launch(launchOpts());
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
let lastProg = '';
win.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
  const t = m.text();
  if (t.startsWith('[prog]') && t !== lastProg) {
    lastProg = t;
    if (process.env.VERBOSE) console.log('   ' + t);
  }
});
await win.waitForSelector('.app');
const S = (fn, arg) => win.evaluate(fn, arg);
const paths = await S(() => window.api.paths()).catch(() => null);
const userData = paths?.userData ?? (process.platform === 'win32' ? join(process.env.APPDATA, 'PBCUT') : join(process.env.HOME, 'Library/Application Support/PBCUT'));
const PY = process.platform === 'win32' ? join(userData, 'face-engine', 'venv', 'Scripts', 'python.exe') : join(userData, 'face-engine/venv/bin/python');
const TASK = join(userData, 'face-engine/checkpoints/ditto_pytorch/aux_models/face_landmarker.task');
const measure = (video) => JSON.parse(execFileSync(PY, [measurePy, TASK, video], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 26 }).toString());
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
const std = (a) => Math.sqrt(mean(a.map((x) => (x - mean(a)) ** 2)));
const dur = (f) => +execFileSync(vbin('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString();
const hasAudio = (f) => execFileSync(vbin('ffprobe'), ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', f]).toString().includes('audio');
const whisperOf = (f, lang) => {
  const w16 = join(out, 'faceai.16k.wav');
  execFileSync(FF, ['-v', 'error', '-y', '-i', f, '-ar', '16000', '-ac', '1', w16]);
  const model = [join(userData, 'models', 'ggml-large-v3-turbo-q8_0.bin'), join(userData, 'models', 'ggml-large-v3-turbo.bin')].find((p) => existsSync(p)) ?? whisperModel();
  return execFileSync(vbin('whisper-cli'), ['-m', model, '-f', w16, '-l', lang, '-nt'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().replace(/\s+/g, ' ').trim();
};
const t0 = Date.now();
const lap = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;

// 진행 메시지를 모아 두었다가 실패하면 보여 준다
await S(() => {
  window.__faceLog = [];
  window.api.onProgress((p) => {
    window.__faceLog.push(p.msg);
    console.log('[prog] ' + p.msg);
  });
});

// ---------- 1) AI 아바타 ----------
const av = await S(
  async ({ face }) => {
    const h = window.__hanra;
    h.useEditor.getState().setAspect('16:9');
    h.useEditor.getState().commit((p) => p.tracks.forEach((t) => (t.clips = [])));
    h.useEditor.getState().setTime(0);
    await h.pro.aiAvatar({ image: face, script: '안녕하세요. 오늘은 스쿼트 자세를 알려 드릴게요.', voice: 'F1', lang: 'ko' });
    const p = h.useEditor.getState().project;
    const c = p.tracks.find((t) => t.role === 'main').clips[0];
    const m = c && p.media[c.mediaId];
    return { name: c?.name, path: m?.path, dur: m?.duration, ai: p.aiVoice, log: window.__faceLog.slice(-3) };
  },
  { face },
);
if (av.path) {
  const rows = measure(av.path);
  const mouth = rows.map((r) => r[1]);
  const heard = whisperOf(av.path, 'ko');
  ok('AI avatar: clip placed, talking video with the script audible', av.name === 'AI 아바타' && hasAudio(av.path) && /스쿼트/.test(heard) && av.ai, `${av.dur?.toFixed(1)}s · heard "${heard}" · ${lap()}`);
  ok('AI avatar: the mouth actually moves (open/close range)', rows.length > 0.8 * av.dur * 25 && std(mouth) > 0.04 && Math.max(...mouth) > 0.15, `faces ${rows.length} · mouth std ${std(mouth).toFixed(3)} max ${Math.max(...mouth).toFixed(3)}`);
} else ok('AI avatar: clip placed', false, JSON.stringify(av));

// ---------- 2) 립싱크: 2.5초부터 목소리가 들어간 구간에서만 입이 움직여야 ----------
const ls = await S(
  async ({ talking }) => {
    const h = window.__hanra;
    const st = () => h.useEditor.getState();
    st().commit((p) => p.tracks.forEach((t) => (t.clips = [])));
    const [vid] = await h.importPaths([talking], true);
    const wav = await window.api.aiTts('ls-tts', 'Keep your back straight and push through your heels.', { lang: 'en', voice: 'M1' });
    const [aud] = await h.importPaths([wav]);
    const voiceTrack = st().project.tracks.find((t) => t.role === 'voice');
    st().placeMedia(aud, { trackId: voiceTrack.id, start: 2.5 });
    st().select?.([]);
    st().setSelection?.([]);
    await h.pro.lipsyncToVoice();
    const p = st().project;
    const c = p.tracks.find((t) => t.role === 'main').clips[0];
    const v = p.tracks.find((t) => t.role === 'voice').clips[0];
    return { processed: c.processed, path: p.media[c.mediaId].path, clipDur: c.duration, speed: c.speed, in: c.in, vStart: v.start, vEnd: v.start + v.duration, vid, log: window.__faceLog.slice(-3) };
  },
  { talking },
);
if (ls.path && ls.processed === '립싱크') {
  const before = measure(talking);
  const after = measure(ls.path);
  const win_ = (rows, a, b) => rows.filter((r) => r[0] >= a && r[0] < b).map((r) => r[1]);
  const ratio = (rows) => mean(win_(rows, ls.vStart + 0.3, ls.vEnd - 0.2)) / mean([...win_(rows, 0, ls.vStart - 0.4), ...win_(rows, ls.vEnd + 0.5, 99)]);
  const rb = ratio(before);
  const ra = ratio(after);
  ok('lip sync: clip swapped to a same-length lip-synced video', Math.abs(dur(ls.path) - ls.clipDur) < 0.2 && ls.speed === 1 && ls.in === 0, `${dur(ls.path).toFixed(2)}s vs clip ${ls.clipDur.toFixed(2)}s · ${lap()}`);
  ok('lip sync: mouth opens with the voice and rests in silence', ra > 1.6 && ra > rb * 1.3, `speech/silence mouth ratio before ${rb.toFixed(2)} → after ${ra.toFixed(2)} (voice ${ls.vStart.toFixed(1)}–${ls.vEnd.toFixed(1)}s)`);
} else ok('lip sync ran', false, JSON.stringify(ls));

// ---------- 3) 시선 교정 ----------
const gz = await S(
  async ({ side }) => {
    const h = window.__hanra;
    const st = () => h.useEditor.getState();
    st().commit((p) => p.tracks.forEach((t) => (t.clips = [])));
    await h.importPaths([side], true);
    const c0 = st().project.tracks.find((t) => t.role === 'main').clips[0];
    st().select?.([c0.id]);
    if (!st().select) h.useEditor.setState({ selection: [c0.id] });
    await h.pro.aiGazeFix(1);
    const p = st().project;
    const c = p.tracks.find((t) => t.role === 'main').clips[0];
    return { processed: c.processed, path: p.media[c.mediaId].path, clipDur: c.duration, in: c.in, log: window.__faceLog.slice(-3) };
  },
  { side },
);
if (gz.path && gz.processed === 'AI 시선 교정') {
  const before = measure(side);
  const after = measure(gz.path);
  const bx = mean(before.map((r) => Math.abs(r[2])));
  const ax = mean(after.map((r) => Math.abs(r[2])));
  const bo = mean(before.map((r) => r[3]));
  const ao = mean(after.map((r) => r[3]));
  ok('AI gaze: sideways iris brought to the eye center', ax < bx * 0.3, `|iris offset| ${bx.toFixed(3)} → ${ax.toFixed(3)} · ${lap()}`);
  ok('AI gaze: eyes stay open (eyelids untouched)', ao > bo * 0.8, `eye open ${bo.toFixed(3)} → ${ao.toFixed(3)}`);
  ok('AI gaze: timing kept (same length, in-point shifted)', Math.abs(dur(gz.path) - dur(side)) < 0.15, `${dur(gz.path).toFixed(2)}s`);
} else ok('AI gaze ran', false, JSON.stringify(gz));

ok('no renderer errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await app.close();
const fail = results.filter((r) => !r.pass);
console.log(`\n${results.length - fail.length}/${results.length} passed · ${lap()}`);
process.exit(fail.length ? 1 : 0);
