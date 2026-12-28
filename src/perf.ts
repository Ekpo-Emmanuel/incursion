import type { Engine } from './engine';

/** A small readout for testing on real devices. Shown only when the address has ?perf in it. */
export function showPerf(engine: Engine) {
  const box = document.createElement('pre');
  box.className = 'perf';
  box.setAttribute('aria-hidden', 'true');
  document.querySelector('#stage')!.append(box);

  const gl = engine.r.getContext(),
    ext = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  const ua = navigator.userAgent,
    device = ua.match(/\(([^)]*)\)/)?.[1] ?? ua;

  let times: number[] = [],
    last = performance.now(),
    shown = last;
  const tick = (now: number) => {
    requestAnimationFrame(tick);
    const dt = now - last;
    last = now;
    if (dt < 1000) times.push(dt);
    if (now - shown < 500 || !times.length) return;
    shown = now;
    const sorted = [...times].sort((a, b) => a - b),
      mean = times.reduce((a, b) => a + b, 0) / times.length,
      p95 = sorted[Math.floor((sorted.length - 1) * 0.95)];
    box.textContent = [
      `${(1000 / mean).toFixed(0)} fps   ${mean.toFixed(1)} ms   95% ${p95.toFixed(1)}   worst ${sorted[sorted.length - 1].toFixed(0)}`,
      `drawing ${engine.W} x ${engine.H}   page ${engine.w} x ${engine.h}`,
      `pixel ratio ${engine.pr.toFixed(2)} of ${engine.maxPR.toFixed(2)}${engine.cap ? '   lowered' : ''}   ${engine.low ? 'light' : 'full'} detail`,
      `${engine.view}, ${engine.mode}, ${(engine.u * 100).toFixed(0)}%`,
      gpu,
      device,
    ].join('\n');
    times = times.slice(-120);
  };
  requestAnimationFrame(tick);
}
