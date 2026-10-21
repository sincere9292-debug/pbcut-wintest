// media://local/<encodeURIComponent(절대 경로)> → 디스크 경로.
// ⚠️ 윈도우: 경로가 C:\… 또는 \\서버\… 라서 앞에 '/' 를 붙이면 「/C:\…」가 되어 파일을 못 찾는다
//   → 영상이 검게 나오고 재생·편집이 안 됐다(2026-10-20 윈도우 PC 실사용 보고). 맥·리눅스만 '/' 로 시작하게 맞춘다.
export function mediaPathFromUrl(url: string, platform: string = process.platform) {
  const u = new URL(url);
  let p = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (platform === 'win32') {
    if (/^\/[A-Za-z]:[\\/]/.test(p)) p = p.slice(1); // /C:/… → C:/…
    return p;
  }
  return p.startsWith('/') ? p : '/' + p;
}
