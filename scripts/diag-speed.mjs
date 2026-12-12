// 느린 PC 속도 진단(2026-12-12 「숏츠 자동 완성을 그래픽카드 없는 팀원 PC 에서 빠르게」): 설치본 도구로
//  ① 받아쓰기 스레드 수(-t 2 / -t 4 / 코어 수) — 앱 자막(빔1)·엔진 조각(더듬음 점검) 두 모양, 결과 글이 같은지
//  ② 말 빠르기 사본 인코딩(예전 medium·CRF14 / 지금 veryfast·CRF11) 걸린 초·SSIM
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { root, vbin, whisperModel } from './lib/env.mjs';

const out = join(root, 'test-media', 'out');
mkdirSync(out, { recursive: true });
let model = whisperModel();
if (!model) {
  model = join(tmpdir(), 'ggml-large-v3-turbo-q8_0.bin');
  if (!existsSync(model)) {
    console.log('모델 받는 중…');
    const r = await fetch('https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q8_0.bin');
    writeFileSync(model, Buffer.from(await r.arrayBuffer()));
  }
}
const n = cpus().length;
console.log(`CPU ${cpus()[0]?.model} × ${n}`);
const src = join(root, 'test-media', 'fitness', 'ci_fitness.mp4');
const wav60 = join(out, 'spd60.wav');
spawnSync(vbin('ffmpeg'), ['-v', 'error', '-y', '-i', src, '-t', '60', '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav60]);
const clip = join(out, 'spdclip.wav');
spawnSync(vbin('ffmpeg'), ['-v', 'error', '-y', '-ss', '20', '-t', '3', '-i', src, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', clip]);
const W = (label, file, extra) => {
  const base = join(out, 'spd-' + label.replace(/[^a-z0-9]/gi, '_'));
  const t0 = Date.now();
  const r = spawnSync(vbin('whisper-cli'), ['-m', model, '-f', file, '-l', 'ko', '-ojf', '-of', base, '-nfa', '-dtw', 'large.v3.turbo', ...extra], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const sec = (Date.now() - t0) / 1000;
  let txt = '';
  try {
    txt = JSON.parse(readFileSync(base + '.json', 'utf8')).transcription.map((s) => s.text).join('');
  } catch {}
  console.log(`RESULT asr ${label}: ${sec.toFixed(1)}초 code=${r.status} 글자 ${txt.length}`);
  return { sec, txt };
};
const ths = [...new Set([2, 4, n])].filter((t) => t >= 1);
const res = {};
for (const t of ths) res['clip' + t] = W(`조각3초 -t ${t}`, clip, ['-t', String(t)]);
for (const t of ths) res['cap' + t] = W(`자막60초 빔1 -t ${t}`, wav60, ['-t', String(t), '-bs', '1', '-bo', '1', '-ml', '0']);
const same = (a, b) => (res[a]?.txt ?? '') === (res[b]?.txt ?? '');
console.log(`RESULT 같은 글(스레드 수 무관): 조각 ${ths.every((t) => same('clip' + t, 'clip2'))} · 자막 ${ths.every((t) => same('cap' + t, 'cap2'))}`);

// 말 빠르기 사본(엔진 speed.py): 30초 구간
const seg = join(out, 'spdseg.mp4');
spawnSync(vbin('ffmpeg'), ['-v', 'error', '-y', '-ss', '10', '-t', '30', '-i', src, '-c', 'copy', seg]);
for (const [p, crf] of [['medium', '14'], ['veryfast', '11']]) {
  const o = join(out, `spd-${p}${crf}.mp4`);
  const t0 = Date.now();
  spawnSync(vbin('ffmpeg'), ['-v', 'error', '-nostdin', '-y', '-i', seg, '-filter_complex', '[0:v]setpts=PTS/1.080000,fps=30/1[v];[0:a]atempo=1.080000[a]', '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', p, '-crf', crf, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', o]);
  const sec = (Date.now() - t0) / 1000;
  const s = spawnSync(vbin('ffmpeg'), ['-v', 'info', '-i', seg, '-i', o, '-filter_complex', '[0:v]setpts=PTS/1.080000,fps=30/1,format=yuv420p[r];[r][1:v]ssim', '-f', 'null', '-'], { encoding: 'utf8' });
  console.log(`RESULT 말빠르기사본 ${p} CRF${crf}: ${sec.toFixed(1)}초 ${(s.stderr.match(/All:[\d.]+/) ?? [''])[0]}`);
}
console.log('done');
