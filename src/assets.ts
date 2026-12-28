// Every file the engine loads. The last argument of Engine.load reports progress from 0 to 1.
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
  meta: BlastMeta;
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
const run = async (n: string): Promise<BlastFiles> => ({
  meta: await (await fetch(`${A}blast/${n}.json`)).json(),
  f: `${A}blast/${n}_f.webp`,
  s: `${A}blast/${n}_s.png`,
});
export async function manifest(): Promise<Manifest> {
  const [two, one] = await Promise.all([run('two'), run('one')]);
  return {
    day: A + 'earth/day.jpg',
    night: A + 'earth/night.jpg',
    brc: A + 'earth/bump-rough-cloud.jpg',
    cA: A + 'city/A.webp',
    cE: A + 'city/E.webp',
    cM: A + 'city/M.webp',
    cD: A + 'city/D.webp',
    cloud: A + 'clouds.webp',
    two,
    one,
  };
}
