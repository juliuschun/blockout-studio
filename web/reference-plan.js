// 참고 이미지를 고르는 규칙. 서버, 화면, 브라우저 저장소 없이 시험할 수 있다.
export const MAX = 10;

/** 씬 시각으로 고르고, 선택 구간의 시작부터 잰 초로 바꾼다. */
export function framesFor(frames, scene, { from, to }, limit = MAX) {
  return (frames ?? [])
    .filter(f => f.scene === scene && from <= f.t && f.t < to)
    .sort((a, b) => a.t - b.t)
    .slice(0, limit)
    .map(f => ({ role: 'ref', file: f.file, at: +(f.t - from).toFixed(3), note: f.note }));
}

/** 지정한 등장 구간이 없으면 카메라로 판단한다. 있으면 배우가 보이는 시간과도 겹쳐야 한다. */
export function inWindow(frames, scene, asset, { start, end }, show) {
  const directed = (frames ?? []).filter(f => f.scene === scene && f.subject === asset && f.window);
  if (!directed.length) return undefined;
  return directed.some(({ window: [a, b] }) => {
    const from = Math.max(start, a), to = Math.min(end, b);
    return from < to && (!show || show.some(([x, y]) => x < to && y > from));
  });
}

/** 직접 고른 순서를 지킨다. 자동이면 한 장씩 돌아가며 고른 뒤 같은 대상끼리 묶는다. */
export function selectPictures(list, keys, limit = MAX) {
  if (limit <= 0) return [];
  if (keys) {
    const byKey = new Map();
    for (const x of list) for (const pic of x.pics) byKey.set(pic.key, { ...pic, x });
    return keys.map(k => byKey.get(k)).filter(Boolean).slice(0, limit);
  }
  const groups = list.map(() => []);
  let remaining = limit;
  for (let slot = 0; remaining && list.some(x => x.pics[slot]); slot++) {
    for (const [i, x] of list.entries()) {
      if (!x.pics[slot]) continue;
      groups[i].push({ ...x.pics[slot], x });
      if (--remaining === 0) break;
    }
  }
  return groups.flat();
}

/** 첫·끝 화면은 @Image 번호에 들어가지 않는다. */
export function invalidLinks(prompt, images, video) {
  const count = images.filter(i => i.role === 'ref').length;
  const links = new Set(prompt.match(/@(?:Image|Video)\d+\b/g) ?? []);
  return [...links].filter(k => k.startsWith('@Video')
    ? !video || k !== '@Video1'
    : !/^@Image[1-9]\d*$/.test(k) || +k.slice(6) > count);
}

/** 컷 일부에 별도 연기 지시가 있으면 구간 밖의 사건까지 적힌 컷 요약은 빼 둔다. */
export function clipped(shot, { from, to }, hasDirection) {
  const start = Math.max(shot.start, from), end = Math.min(shot.end, to);
  const partial = start > shot.start + .02 || end < shot.end - .02;
  const clip = { ...shot, start, end };
  if (partial && hasDirection?.(start, end)) clip.action = '';
  return clip;
}
