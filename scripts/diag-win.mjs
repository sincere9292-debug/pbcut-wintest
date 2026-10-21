// 윈도우 실기 진단(검사가 아니라 기록): 미리보기 재생 중 영상 요소 상태, 받아쓰기 원문, 6갈래 분리 오류, 음성 목록
import { _electron as electron } from 'playwright';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { root, launchOpts, vbin, whisperModel } from './lib/env.mjs';
const [pbedit] = process.argv.slice(2);
const log = (...a) => console.log(...a);
const app = await electron.launch(launchOpts());
app.process().stdout?.on('data', (d) => process.stdout.write('[main] ' + d));
app.process().stderr?.on('data', (d) => process.stdout.write('[main!] ' + d));
const win = await app.firstWindow();
win.on('console', (m) => log(`[renderer:${m.type()}] ${m.text().slice(0, 300)}`));
win.on('pageerror', (e) => log('[pageerror]', e.message));
await win.waitForSelector('.app');

log('== 1) 미리보기 재생 상태');
await win.evaluate((p) => window.__hanra.openPath(p), pbedit);
await win.waitForTimeout(2000);
const states = await win.evaluate(async () => {
  const h = window.__hanra;
  const st = h.useEditor.getState();
  st.setTime(0);
  await new Promise((r) => setTimeout(r, 800));
  const c = document.querySelector('.stage canvas');
  const g = c.getContext('2d', { willReadFrequently: true });
  const out = [];
  const snap = (tag) => {
    const pl = h.player;
    const vids = [...(pl?.videos?.entries?.() ?? [])].map(([k, e]) => {
      const v = e.el;
      return `${k.slice(-6)} rs=${v.readyState} ns=${v.networkState} err=${v.error?.code ?? '-'}:${v.error?.message ?? ''} t=${v.currentTime.toFixed(2)} p=${v.paused} seek=${e.seeking} clip=${(e.clipId || '').slice(-4)} w=${v.videoWidth}`;
    });
    const d = g.getImageData(c.width / 2, c.height / 2, 1, 1).data;
    out.push(`${tag} t=${h.useEditor.getState().time.toFixed(2)} luma=${Math.round((d[0] + d[1] + d[2]) / 3)} | ${vids.join(' || ')}`);
  };
  snap('start');
  st.setPlaying(true);
  for (let i = 0; i < 34; i++) {
    await new Promise((r) => setTimeout(r, 200));
    snap('play');
  }
  h.useEditor.getState().setPlaying(false);
  await new Promise((r) => setTimeout(r, 1200));
  snap('paused');
  return out;
});
states.forEach((s) => log(s));

log('== 2) 받아쓰기 원문(whisper)');
const model = whisperModel();
log('model', model);
const w16 = join(root, 'test-media', 'out', 'diag16k.wav');
spawnSync(vbin('ffmpeg'), ['-v', 'error', '-y', '-i', join(root, 'test-media', 'speech.wav'), '-ar', '16000', '-ac', '1', w16]);
const ver = spawnSync(vbin('whisper-cli'), ['--version'], { encoding: 'utf8' });
log('version', (ver.stdout + ver.stderr).trim().slice(0, 200));
if (model) {
  const vadModel = join(process.env.PBCUT_EXE ? join(process.env.PBCUT_EXE, '..', 'resources') : join(root, 'vendor'), 'models', 'ggml-silero-v5.1.2.bin');
  log('vad model', vadModel);
  const exes = [['앱(설치본)', vbin('whisper-cli')], ...(process.env.WHISPER_ALT ? [['v1.9.1', process.env.WHISPER_ALT]] : [])];
  for (const [label, exe] of exes) {
    const v = spawnSync(exe, ['--version'], { encoding: 'utf8' });
    log(`--- ${label}: ${(v.stdout + v.stderr).trim().slice(0, 80)}`);
    const combos = [[], ['-nfa', '-dtw', 'large.v3.turbo'], ['-dtw', 'large.v3.turbo'], ['-fa', '-dtw', 'large.v3.turbo'], ['-nfa', '-dtw', 'large.v3.turbo', '-t', '1'], ['-nfa', '-dtw', 'large.v3.turbo', '-ng'], ['-nfa', '-dtw', 'large.v3.turbo', '-ojf', '-of', w16 + '.dtw']];
    for (const extra of combos) {
      const r = spawnSync(exe, ['-m', model, '-f', w16, '-l', 'ko', '-nt', ...extra], { encoding: 'utf8' });
      log(`args ${extra.join(' ') || '(기본)'} → code ${r.status}: ${(r.stdout || '').replace(/\s+/g, ' ').trim().slice(0, 200)}`);
      const err = (r.stderr || '').split(/\r?\n/).filter((l) => /dtw|DTW|aheads|error|fail|warn|flash|system_info|backend|n_threads/i.test(l)).slice(-12).join(' | ');
      log('   stderr:', err.slice(0, 1200));
    }
    if (existsSync(w16 + '.dtw.json')) log('dtw json head:', readFileSync(w16 + '.dtw.json', 'utf8').slice(0, 800));
  }
}

log('== 3) 6갈래 분리 오류');
const stems = await win.evaluate(async (p) => {
  try {
    const r = await window.api.separateStems6('diag-stems', p);
    return 'ok ' + JSON.stringify(r).slice(0, 300);
  } catch (e) {
    return 'ERR ' + String(e.message).slice(0, 1500);
  }
}, join(root, 'test-media', 'pro', 'song.wav'));
log(stems);

log('== 4) 음성 목록·TTS');
const voices = await win.evaluate(async () => {
  try {
    const v = await window.api.voices();
    return JSON.stringify(v);
  } catch (e) {
    return 'ERR ' + e.message;
  }
});
log('voices', voices);
const tts = await win.evaluate(async () => {
  try {
    // 영어 윈도우(검사 PC)엔 한국어 목소리가 없을 수 있어 아무 설치된 목소리로 장치 자체를 확인
    const p = await window.api.tts('PBCUT voice test. 피지컬뷰티.', 'Microsoft David Desktop', 175);
    return 'ok ' + p;
  } catch (e) {
    return 'ERR ' + e.message;
  }
});
log('tts', tts);
await app.close();
