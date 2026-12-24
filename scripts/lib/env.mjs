// 검증 스크립트 공통: 무엇을 실행하고 어떤 도구로 결과를 재는가.
//  - 기본(맥 개발): out/main/index.js 를 electron 으로, 도구는 vendor/bin
//  - PBCUT_EXE=<설치된 PBCUT.exe 또는 .app/Contents/MacOS/PBCUT>: 설치본을 그대로 실행, 도구는 설치본의 resources/bin
//    (실제 윈도우 PC·CI 에서 「설치한 그대로」를 검사하려고 — 2026-10-21 윈도우에서 검정 화면·소리 저장 실패를 맥 검사가 못 잡음)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
// 검사는 숨은 창으로 돌린다: 사용 중인 화면에 창이 떴다 꺼졌다 하지 않게(2026-12-16 지적). 창을 보고 싶으면 PBCUT_HEADLESS=0
process.env.PBCUT_HEADLESS ??= '1';
// 윈도우는 숨은 창을 그리지 않아 화면 찍기가 멈춘다 → 윈도우 실기(보는 사람 없는 CI)에서는 창을 보인다(확인 창은 여전히 안 뜬다)
if (process.platform === 'win32') process.env.PBCUT_SHOW ??= '1';
export const root = fileURLToPath(new URL('../..', import.meta.url));
export const EXE = process.env.PBCUT_EXE || '';
const RES = EXE ? (process.platform === 'darwin' ? join(dirname(EXE), '..', 'Resources') : join(dirname(EXE), 'resources')) : '';
export function launchOpts(extra = {}) {
  return EXE ? { executablePath: EXE, args: [], ...extra } : { args: [join(root, 'out/main/index.js')], ...extra };
}
/** ffmpeg·ffprobe·whisper-cli 경로(윈도우는 .exe, whisper·llama 하위 폴더도 찾음) */
export function vbin(name) {
  const base = RES ? join(RES, 'bin') : join(root, 'vendor', 'bin');
  const file = process.platform === 'win32' ? `${name}.exe` : name;
  for (const sub of ['', 'whisper', 'llama']) {
    const p = join(base, sub, file);
    if (existsSync(p)) return p;
  }
  return join(base, file);
}

/** 앱이 받은 받아쓰기 모델(앱 데이터 폴더 → 옛 ~/models/whisper 순). 윈도우는 %APPDATA%\PBCUT, 맥은 Application Support */
export function whisperModel() {
  const home = process.env.HOME || process.env.USERPROFILE || '';
  const data = process.platform === 'win32' ? [join(process.env.APPDATA || '', 'PBCUT')] : [join(home, 'Library/Application Support/PBCUT'), join(home, 'Library/Application Support/Electron')];
  const names = ['ggml-large-v3-turbo-q8_0.bin', 'ggml-large-v3-turbo.bin'];
  const dirs = [...data.map((d) => join(d, 'models')), join(home, 'models', 'whisper')];
  for (const d of dirs) for (const n of names) if (existsSync(join(d, n))) return join(d, n);
  return undefined;
}
/** ffmpeg 로 평균 음량(dB) — 셸 없이(윈도우엔 /bin/sh·grep 이 없다) */
import { spawnSync } from 'node:child_process';
export function meanVolume(file) {
  const r = spawnSync(vbin('ffmpeg'), ['-hide_banner', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  return +((r.stderr || '').match(/mean_volume: (-?[\d.]+)/)?.[1] ?? -99);
}
