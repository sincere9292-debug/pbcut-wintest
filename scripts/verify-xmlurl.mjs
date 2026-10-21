// 타임라인 XML 의 파일 주소(file://…) → 디스크 경로: 프리미어·파이널컷이 윈도우·맥에서 쓰는 모양을 모두 시험한다.
// (2026-10-21 윈도우 실기: file:///D:/… 를 /D:/… 로 읽어 가져온 클립이 0개였음)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './lib/env.mjs';
const src = readFileSync(join(root, 'src/renderer/src/lib/xmlImport.ts'), 'utf8');
const body = src.slice(src.indexOf('const urlToPath'), src.indexOf('const num ='));
const urlToPath = new Function(body.replace(/\(u: string\)/, '(u)') + '; return urlToPath;')();
const cases = [
  ['file://localhost/D:/a/pbcut/test-media/talk.mp4', 'D:\\a\\pbcut\\test-media\\talk.mp4'],
  ['file://localhost/C%3a/Users/%EC%A7%80%EC%A0%90/Videos/a%20b.mp4', 'C:\\Users\\지점\\Videos\\a b.mp4'], // 프리미어(윈도우)
  ['file:///C:/Users/x/clip.mov', 'C:\\Users\\x\\clip.mov'], // 파이널컷·다빈치 모양
  ['file://NAS/share/clip.mp4', '\\\\nas\\share\\clip.mp4'], // 서버 이름은 대소문자 구분 없음
  ['file://localhost/Users/jeongseonghyeon/Movies/a%20b.mp4', '/Users/jeongseonghyeon/Movies/a b.mp4'],
  ['file:///Volumes/SHARE/%EC%98%81%EC%83%81.mp4', '/Volumes/SHARE/영상.mp4'],
];
let ok = 0;
for (const [u, want] of cases) {
  const got = urlToPath(u);
  ok += got === want;
  console.log(`${got === want ? 'PASS' : 'FAIL'} ${u} → ${got}`);
}
console.log(`${ok}/${cases.length} passed`);
process.exit(ok === cases.length ? 0 : 1);
