// 검증 스크립트 공통: 무엇을 실행하고 어떤 도구로 결과를 재는가.
//  - 기본(맥 개발): out/main/index.js 를 electron 으로, 도구는 vendor/bin
//  - PBCUT_EXE=<설치된 PBCUT.exe 또는 .app/Contents/MacOS/PBCUT>: 설치본을 그대로 실행, 도구는 설치본의 resources/bin
//    (실제 윈도우 PC·CI 에서 「설치한 그대로」를 검사하려고 — 2026-10-21 윈도우에서 검정 화면·소리 저장 실패를 맥 검사가 못 잡음)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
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
