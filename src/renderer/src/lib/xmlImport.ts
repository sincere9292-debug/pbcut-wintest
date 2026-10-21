// 다른 편집기 타임라인 가져오기(캡컷 「Import AAF, XML, and FCPXML」 대응):
//  - 프리미어·다빈치의 FCP7 XML(xmeml): sequence > media > video|audio > track > clipitem(start·end·in·out 프레임, file pathurl)
//  - 파이널컷 FCPXML: resources(asset·format) + spine(asset-clip·clip·gap, 연결된 클립은 lane)
// 영상·소리 위치와 자르기(in·out)만 옮긴다. 효과·전환·색 보정은 옮기지 않는다(형식마다 달라 같은 결과를 보장할 수 없음)
import { useEditor, newProject, newMediaClip, uid } from '../store/editor';
import type { MediaClip, Track } from '../engine/types';
import { importPaths } from './importer';

type XClip = { path: string; kind: 'video' | 'audio'; lane: number; start: number; in: number; dur: number; name?: string };
type XSeq = { name: string; width: number; height: number; fps: number; clips: XClip[] };

const urlToPath = (u: string) => {
  try {
    if (!/^file:/i.test(u)) return u;
    const url = new URL(u.replace(/^file:\/\/localhost\//i, 'file:///'));
    const p = decodeURIComponent(url.pathname);
    // 윈도우: file:///C:/… → /C:/… 이라 앞 '/' 를 뗀다, file://서버/공유/… → \\서버\공유\…
    if (/^\/[A-Za-z]:\//.test(p)) return p.slice(1).replace(/\//g, '\\');
    if (url.hostname) return `\\\\${url.hostname}${p.replace(/\//g, '\\')}`;
    return p;
  } catch {
    return u;
  }
};
const num = (el: Element | null | undefined, sel: string) => {
  const t = el?.querySelector(sel)?.textContent;
  return t == null ? NaN : +t;
};

function parseXmeml(doc: Document): XSeq {
  const seq = doc.querySelector('sequence')!;
  const tb = num(seq, ':scope > rate > timebase') || 30;
  const ntsc = (seq.querySelector(':scope > rate > ntsc')?.textContent ?? '').toUpperCase() === 'TRUE';
  const fps = ntsc ? (tb * 1000) / 1001 : tb;
  const sc = seq.querySelector('media > video > format > samplecharacteristics');
  const files = new Map<string, string>();
  doc.querySelectorAll('file').forEach((f) => {
    const p = f.querySelector(':scope > pathurl')?.textContent;
    if (f.id && p) files.set(f.id, urlToPath(p));
  });
  const clips: XClip[] = [];
  for (const kind of ['video', 'audio'] as const) {
    seq.querySelectorAll(`:scope > media > ${kind} > track`).forEach((tr, lane) => {
      tr.querySelectorAll(':scope > clipitem').forEach((ci) => {
        const start = num(ci, ':scope > start');
        const end = num(ci, ':scope > end');
        const inF = num(ci, ':scope > in');
        if (!(start >= 0) || !(end > start)) return; // 전환에 걸린 -1 등은 건너뜀
        const f = ci.querySelector(':scope > file');
        const path = f?.querySelector(':scope > pathurl')?.textContent ? urlToPath(f.querySelector(':scope > pathurl')!.textContent!) : files.get(f?.id ?? '');
        if (!path) return;
        clips.push({ path, kind, lane, start: start / fps, in: (inF >= 0 ? inF : 0) / fps, dur: (end - start) / fps, name: ci.querySelector(':scope > name')?.textContent ?? undefined });
      });
    });
  }
  return { name: seq.querySelector(':scope > name')?.textContent ?? '가져온 시퀀스', width: num(sc, 'width') || 1920, height: num(sc, 'height') || 1080, fps, clips };
}

// FCPXML 시간: "1001/30000s" · "5s" · "0s"
const ft = (s: string | null) => {
  if (!s) return 0;
  const m = s.match(/^(-?\d+)(?:\/(\d+))?s$/);
  return m ? +m[1] / (m[2] ? +m[2] : 1) : 0;
};

function parseFcpxml(doc: Document): XSeq {
  const assets = new Map<string, { path: string; hasVideo: boolean }>();
  doc.querySelectorAll('resources > asset').forEach((a) => {
    const src = a.getAttribute('src') ?? a.querySelector('media-rep')?.getAttribute('src');
    if (src) assets.set(a.id, { path: urlToPath(src), hasVideo: a.getAttribute('hasVideo') !== '0' });
  });
  const seq = doc.querySelector('sequence')!;
  const fmt = doc.querySelector(`resources > format[id="${seq.getAttribute('format')}"]`);
  const fd = ft(fmt?.getAttribute('frameDuration') ?? '1/30s');
  const clips: XClip[] = [];
  // 부모 클립의 원본 시각 → 타임라인 시각으로 연결 클립(lane) 위치를 옮긴다
  const walk = (el: Element, base: (t: number) => number, lane: number) => {
    for (const c of Array.from(el.children)) {
      const tag = c.tagName;
      if (!['asset-clip', 'clip', 'video', 'audio', 'gap', 'ref-clip', 'sync-clip'].includes(tag)) continue;
      const myLane = c.hasAttribute('lane') ? lane + +c.getAttribute('lane')! : lane;
      const off = ft(c.getAttribute('offset'));
      const start = ft(c.getAttribute('start'));
      const dur = ft(c.getAttribute('duration'));
      const tl = base(off);
      const ref = c.getAttribute('ref');
      const a = ref ? assets.get(ref) : undefined;
      if (a && dur > 0) clips.push({ path: a.path, kind: tag === 'audio' || !a.hasVideo || myLane < 0 ? 'audio' : 'video', lane: Math.abs(myLane), start: tl, in: start, dur, name: c.getAttribute('name') ?? undefined });
      // 자식(연결 클립·clip 안의 video)은 이 클립의 원본 시각(start 기준)으로 놓인다
      walk(c, (t) => tl + (t - start), myLane);
    }
  };
  const spine = seq.querySelector(':scope > spine');
  if (spine) walk(spine, (t) => t, 0);
  return { name: doc.querySelector('project')?.getAttribute('name') ?? '가져온 프로젝트', width: +(fmt?.getAttribute('width') ?? 1920), height: +(fmt?.getAttribute('height') ?? 1080), fps: fd ? 1 / fd : 30, clips };
}

export function parseTimelineXml(text: string): XSeq {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('XML 을 읽을 수 없습니다');
  if (doc.querySelector('fcpxml')) return parseFcpxml(doc);
  if (doc.querySelector('xmeml')) return parseXmeml(doc);
  throw new Error('프리미어(FCP7 XML)·파이널컷(FCPXML) 형식이 아닙니다');
}

export async function importTimelineXml(text: string) {
  const st = useEditor.getState();
  const seq = parseTimelineXml(text);
  if (!seq.clips.length) throw new Error('타임라인에 클립이 없습니다');
  const p = newProject(seq.width >= seq.height ? '16:9' : '9:16');
  p.width = Math.round(seq.width / 2) * 2;
  p.height = Math.round(seq.height / 2) * 2;
  p.fps = Math.round(seq.fps * 100) / 100;
  p.name = seq.name;
  st.load(p, null);
  const paths = [...new Set(seq.clips.map((c) => c.path))];
  const ids = await importPaths(paths);
  const idOf = new Map(paths.map((x, i) => [x, ids[i]]));
  const missing = paths.filter((x) => useEditor.getState().project.media[idOf.get(x)!]?.status !== 'ready');
  useEditor.getState().commit((pp) => {
    const vLanes = new Map<number, Track>();
    const aLanes = new Map<number, Track>();
    const main = pp.tracks.find((t) => t.role === 'main')!;
    vLanes.set(0, main);
    const voice = pp.tracks.find((t) => t.role === 'voice')!;
    aLanes.set(0, voice);
    for (const c of seq.clips) {
      const m = pp.media[idOf.get(c.path)!];
      if (!m || m.status !== 'ready') continue;
      const lanes = c.kind === 'video' ? vLanes : aLanes;
      let tr = lanes.get(c.lane);
      if (!tr) {
        tr = { id: uid(), kind: c.kind, name: c.kind === 'video' ? `비디오 ${c.lane + 1}` : `오디오 ${c.lane + 1}`, muted: false, hidden: false, locked: false, clips: [] };
        // 비디오 위 레인은 메인 위에, 오디오는 아래에
        if (c.kind === 'video') pp.tracks.splice(pp.tracks.indexOf(main), 0, tr);
        else pp.tracks.push(tr);
        lanes.set(c.lane, tr);
      }
      const clip: MediaClip = newMediaClip(m, c.start, c.kind);
      clip.in = Math.max(0, c.in);
      clip.duration = c.dur;
      if (c.name) clip.name = c.name;
      // 영상의 소리가 따로 오디오 트랙에 있으면(프리미어 방식) 영상 클립 소리는 끈다
      if (c.kind === 'video' && seq.clips.some((x) => x.kind === 'audio' && x.path === c.path && Math.abs(x.start - c.start) < 0.05)) clip.muted = true;
      tr.clips.push(clip);
    }
    for (const t of pp.tracks) t.clips.sort((a, b) => a.start - b.start);
  });
  useEditor.getState().notify(`가져왔습니다: 클립 ${seq.clips.length}개${missing.length ? ` · 찾을 수 없는 파일 ${missing.length}개` : ''}. 효과·전환·색 보정은 옮기지 않습니다.`, missing.length ? 'info' : 'ok');
}
