// Every file the engine loads.
export interface BlastMeta {
  GX: number;
  GR: number;
  nf: number;
  TH: number;
  NTR: number;
  R: number;
  L: number[];
  t: number[];
}
export interface BlastFiles {
  meta: string;
  f: string;
  s: string;
}
export interface Manifest {
  day: string;
  night: string;
  brc: string;
  cA: string;
  cE: string;
  cM: string;
  cD: string;
  cloud: string;
  two: BlastFiles;
  one: BlastFiles;
}
const A = import.meta.env.BASE_URL + 'assets/';
const run = (n: string): BlastFiles => ({
  meta: `${A}blast/${n}.json`,
  f: `${A}blast/${n}_f.webp`,
  s: `${A}blast/${n}_s.png`,
});
export const manifest = (): Manifest => ({
  day: A + 'earth/day.jpg',
  night: A + 'earth/night.jpg',
  brc: A + 'earth/bump-rough-cloud.jpg',
  cA: A + 'city/A.webp',
  cE: A + 'city/E.webp',
  cM: A + 'city/M.webp',
  cD: A + 'city/D.webp',
  cloud: A + 'clouds.webp',
  two: run('two'),
  one: run('one'),
});
/** What Orbit and Between need. Everything else can arrive while the visitor watches. */
export const first = (m: Manifest) => [m.day, m.night, m.brc];
export const later = (m: Manifest) => [
  m.cA,
  m.cE,
  m.cM,
  m.cD,
  m.cloud,
  ...[m.two, m.one].flatMap((b) => [b.meta, b.f, b.s]),
];

const started = new Map<string, Promise<Blob>>();
/** Starts a download, or joins one already under way. Low priority, so the typefaces and the title come first. */
export function file(url: string): Promise<Blob> {
  let p = started.get(url);
  if (!p) {
    p = fetch(url, { priority: 'low' }).then((r) => {
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return r.blob();
    });
    // nobody may be waiting for it yet; whoever asks for it later still gets the error
    p.catch(() => {});
    started.set(url, p);
  }
  return p;
}
/** The same, for whoever uses the file: forgets it, so its memory can be freed. */
export async function take(url: string) {
  try {
    return await file(url);
  } finally {
    started.delete(url);
  }
}
