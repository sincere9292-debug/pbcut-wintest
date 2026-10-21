import { fileURLToPath } from 'node:url';
// 윈도우 경로가 media:// 주소를 거쳐 제대로 되돌아오는지(렌더러 mediaUrl → 메인 mediaPathFromUrl)
import { build } from 'esbuild';
const r = await build({ entryPoints: [fileURLToPath(new URL('../src/main/mediaPath.ts', import.meta.url))], bundle: true, write: false, format: 'esm', platform: 'node' });
const { mediaPathFromUrl } = await import('data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].text).toString('base64'));
const mediaUrl = (p) => 'media://local/' + encodeURIComponent(p);
const cases = [
  ['win32', 'C:\\Users\\지점\\Videos\\KakaoTalk_Video 1.mp4'],
  ['win32', 'D:/촬영/바벨로우 #2.mov'],
  ['win32', '\\\\NAS\\share\\clip.mp4'],
  ['win32', 'C:\\Users\\a\\AppData\\Roaming\\PBCUT\\cache\\proxy\\x.mp4'],
  ['darwin', '/Users/jeongseonghyeon/Movies/a b%c.mp4'],
  ['darwin', '/Volumes/SHARE/영상.mp4'],
];
let ok = 0;
for (const [pf, p] of cases) {
  const got = mediaPathFromUrl(mediaUrl(p), pf);
  const pass = got === p;
  ok += pass;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${pf} ${p} → ${got}`);
}
console.log(`${ok}/${cases.length} passed`);
process.exit(ok === cases.length ? 0 : 1);
