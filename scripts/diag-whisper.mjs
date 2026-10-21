// 윈도우 whisper 빌드 비교: 앱과 같은 입력(talk_landscape 의 소리, 중간에 쉼)·같은 옵션으로 글·단어 시각을 본다
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, vbin, whisperModel } from './lib/env.mjs';
const model = whisperModel();
const vad = join(process.env.PBCUT_EXE ? join(process.env.PBCUT_EXE, '..', 'resources') : join(root, 'vendor'), 'models', 'ggml-silero-v5.1.2.bin');
const w16 = join(root, 'test-media', 'out', 'talk16k.wav');
spawnSync(vbin('ffmpeg'), ['-v', 'error', '-y', '-i', join(root, 'test-media', 'talk_landscape.mp4'), '-vn', '-ac', '1', '-ar', '16000', w16]);
const exes = [['app-1.9.5', vbin('whisper-cli')], ...(process.env.WHISPER_ALT ? [['cpu-1.9.1', process.env.WHISPER_ALT]] : []), ...(process.env.WHISPER_BLAS ? [['blas-1.9.1', process.env.WHISPER_BLAS]] : [])];
const combos = { default: [], nfa: ['-nfa'], 'nfa+dtw': ['-nfa', '-dtw', 'large.v3.turbo'] };
for (const [label, exe] of exes) {
  if (!existsSync(exe)) { console.log(label, 'missing', exe); continue; }
  for (const [name, extra] of Object.entries(combos)) {
    const out = join(root, 'test-media', 'out', `w-${label}-${name}`);
    const r = spawnSync(exe, ['-m', model, '-f', w16, '-l', 'ko', '-ojf', '-of', out, ...extra, '-ml', '0', '--vad', '-vm', vad], { encoding: 'utf8' });
    let segs = '';
    try {
      const j = JSON.parse(readFileSync(out + '.json', 'utf8'));
      segs = j.transcription.map((s) => {
        const toks = (s.tokens || []).filter((t) => !String(t.text).startsWith('[_') && !String(t.text).startsWith('<|'));
        const first = toks[0];
        const ft = first ? (first.t_dtw !== undefined && first.t_dtw >= 0 ? `dtw ${(first.t_dtw / 100).toFixed(2)}` : `off ${(first.offsets.from / 1000).toFixed(2)}`) : '';
        return `[${(s.offsets.from / 1000).toFixed(2)}-${(s.offsets.to / 1000).toFixed(2)} ${ft}] ${s.text}`;
      }).join(' | ');
    } catch (e) { segs = 'json 없음: ' + (r.stderr || '').slice(-300); }
    console.log(`${label} ${name} code=${r.status}: ${segs.slice(0, 900)}`);
  }
}
