import { Engine } from './engine';
import type { Options } from './engine';
import { manifest } from './assets';
import { start } from './interface';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const query = new URLSearchParams(location.search);

if (import.meta.env.DEV && query.has('test')) {
  // The scripts in tools/test build their own engine and drive it by hand.
  Object.assign(window, { create: (o: Options) => new Engine(canvas, o), manifest });
} else {
  void start(canvas).then((engine) => {
    if (import.meta.env.DEV) Object.assign(window, { E: engine });
    // Hidden readout for measuring real devices: add ?perf to the address.
    if (engine && query.has('perf')) void import('./perf').then((m) => m.showPerf(engine));
  });
}
