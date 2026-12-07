// 자동 자막 속도 진단(2026-12-07 팀원 「자막 생성이 너무 오래 걸린다」): 설치본 whisper-cli 로 같은 음성을
// 앱과 같은 옵션(빔 5·DTW) / 단순 탐색(빔 1) / 스레드 수를 바꿔 가며 걸린 초와 글자 일치도를 잰다.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { root, vbin, whisperModel } from './lib/env.mjs';

const out = join(root, 'test-media', 'out');
mkdirSync(out, { recursive: true });
let model = whisperModel();
if (!model) {
  model = join(out, 'ggml-large-v3-turbo-q8_0.bin');
  if (!existsSync(model)) {
    console.log('모델 받는 중…');
    const r = await fetch('https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q8_0.bin');
    writeFileSync(model, Buffer.from(await r.arrayBuffer()));
  }
}
const src = join(root, 'test-media', 'fitness', 'ci_fitness.mp4');
const wav = join(out, 'asr120.wav');
spawnSync(vbin('ffmpeg'), ['-v', 'error', '-y', '-i', src, '-t', '120', '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
const n = cpus().length;
console.log(`CPU ${cpus()[0]?.model} × ${n}`);
const appThreads = Math.max(4, Math.min(16, n - 1));
const runs = [
  ['앱 지금(빔5·DTW)', ['-t', String(appThreads), '-nfa', '-dtw', 'large.v3.turbo']],
  ['단순 탐색(빔1·DTW)', ['-t', String(appThreads), '-nfa', '-dtw', 'large.v3.turbo', '-bs', '1', '-bo', '1']],
  ['단순 탐색 스레드4', ['-t', '4', '-nfa', '-dtw', 'large.v3.turbo', '-bs', '1', '-bo', '1']],
];
const texts = {};
for (const [label, extra] of runs) {
  const base = join(out, 'asr-' + label.replace(/[^a-z0-9]/gi, '_'));
  const t0 = Date.now();
  const r = spawnSync(vbin('whisper-cli'), ['-m', model, '-f', wav, '-l', 'ko', '-ojf', '-of', base, '-ml', '0', ...extra], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const sec = (Date.now() - t0) / 1000;
  let txt = '';
  try { txt = JSON.parse(readFileSync(base + '.json', 'utf8')).transcription.map((s) => s.text).join(''); } catch {}
  texts[label] = txt;
  console.log(`${label}: ${sec.toFixed(1)}초 (음성 120초 · 실시간의 ${(sec / 120).toFixed(2)}배) code=${r.status} 글자 ${txt.length}`);
}
const a = texts[runs[0][0]], b = texts[runs[1][0]];
let same = 0;
for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] === b[i]) same++;
console.log(`앞부분 같은 글자 비율 ${(same / Math.max(1, a.length)).toFixed(3)}`);
console.log('done');
