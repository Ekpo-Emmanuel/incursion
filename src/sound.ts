// Two drones, one per world. They start a sour interval apart and slide into unison at contact.
import { clamp as cl } from './math';
import type { Info } from './engine';

interface Voice {
  f: BiquadFilterNode;
  g: GainNode;
  os: [OscillatorNode, number][];
}
/** Everything that exists once the visitor has turned sound on. */
interface Graph {
  c: AudioContext;
  m: GainNode;
  b: AudioBuffer;
  a: Voice;
  z: Voice;
  rf: BiquadFilterNode;
  rg: GainNode;
}

export class Sound {
  on = false;
  private n?: Graph;
  private mv?: number;
  private init(): Graph | undefined {
    const A =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!A) return undefined;
    const c = new A();
    const m = c.createGain();
    m.gain.value = 0;
    const lim = c.createDynamicsCompressor();
    lim.threshold.value = -14;
    lim.ratio.value = 8;
    m.connect(lim);
    lim.connect(c.destination);
    const n = c.sampleRate * 3,
      b = c.createBuffer(1, n, c.sampleRate),
      d = b.getChannelData(0);
    let l = 0;
    for (let i = 0; i < n; i++) {
      l = l * 0.985 + (Math.random() * 2 - 1) * 0.13;
      d[i] = l;
    }
    const voice = (pan: number): Voice => {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 220;
      f.Q.value = 3;
      const g = c.createGain();
      g.gain.value = 0.0;
      const os = [1, 2.003, 3.01].map((k, i): [OscillatorNode, number] => {
        const o = c.createOscillator();
        o.type = i ? 'triangle' : 'sawtooth';
        const q = c.createGain();
        q.gain.value = [0.5, 0.3, 0.12][i];
        o.connect(q);
        q.connect(f);
        o.start();
        return [o, k];
      });
      f.connect(g);
      if (c.createStereoPanner) {
        const p = c.createStereoPanner();
        p.pan.value = pan;
        g.connect(p);
        p.connect(m);
      } else g.connect(m);
      return { f, g, os };
    };
    const a = voice(-0.6),
      z = voice(0.6);
    const r = c.createBufferSource();
    r.buffer = b;
    r.loop = true;
    const rf = c.createBiquadFilter();
    rf.type = 'lowpass';
    rf.frequency.value = 90;
    const rg = c.createGain();
    rg.gain.value = 0;
    r.connect(rf);
    rf.connect(rg);
    rg.connect(m);
    r.start();
    return (this.n = { c, m, b, a, z, rf, rg });
  }
  set(on: boolean) {
    if (on && !this.n && !this.init()) return false;
    this.on = on;
    const n = this.n;
    if (n) {
      if (on) void n.c.resume();
      n.m.gain.setTargetAtTime(on ? 0.8 : 0, n.c.currentTime, 0.25);
    }
    return on;
  }
  boom(v: number) {
    if (!this.on || !this.n) return;
    const { c, m, b } = this.n,
      t = c.currentTime,
      o = c.createOscillator(),
      g = c.createGain();
    o.frequency.setValueAtTime(88, t);
    o.frequency.exponentialRampToValueAtTime(24, t + 2.6);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(1.1 * v, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + 4.2);
    o.connect(g);
    g.connect(m);
    o.start(t);
    o.stop(t + 4.4);
    const s = c.createBufferSource(),
      f = c.createBiquadFilter(),
      q = c.createGain();
    s.buffer = b;
    s.loop = true;
    f.type = 'lowpass';
    f.frequency.setValueAtTime(3800, t);
    f.frequency.exponentialRampToValueAtTime(70, t + 5);
    q.gain.setValueAtTime(1.3 * v, t);
    q.gain.exponentialRampToValueAtTime(0.001, t + 6);
    s.connect(f);
    f.connect(q);
    q.connect(m);
    s.start(t, Math.random());
    s.stop(t + 6.2);
  }
  update(i: Info) {
    if (!this.n || !this.on) return;
    const { c, m: master, a, z, rf, rg } = this.n;
    {
      const v = 0.8 * (1 - (i.hush || 0));
      if (Math.abs(v - (this.mv ?? 0.8)) > 0.01) {
        this.mv = v;
        master.gain.setTargetAtTime(v, c.currentTime, v < 0.4 ? 0.05 : 0.2);
      }
    }
    const t = c.currentTime,
      S = (p: AudioParam, v: number, k = 0.12) => p.setTargetAtTime(v, t, k),
      base = 55,
      live = i.mode === 'live',
      k = i.k,
      run = i.playing ? 1 : 0.45;
    const det = live ? (1 - k) * 0.43 : (1 - k) * 0.43 * cl(1 - i.s / 6),
      dying = i.post ? cl(1 - (i.tc - 17) / 3) : live ? 1 : cl(1 - (i.s - 5) / 7) * 0.8 + 0.2;
    a.os.forEach(([o, m]) => S(o.frequency, base * m));
    z.os.forEach(([o, m]) => S(o.frequency, base * (1 + det) * m));
    const cut = 160 + 620 * k * k + (i.post ? 500 * cl(i.tc / 10) : 0);
    S(a.f.frequency, cut);
    S(z.f.frequency, cut);
    const lv = (0.1 + 0.16 * k) * dying * run;
    S(a.g.gain, live || i.mode === 'theirs' ? lv : lv * cl(1 - i.s / 4));
    S(z.g.gain, live || i.mode === 'ours' ? lv : lv * cl(1 - i.s / 4));
    const ro = i.roar || 0;
    if (ro > 0) {
      S(rf.frequency, 90 + 1100 * ro * ro);
      S(rg.gain, (0.3 + 1.5 * ro) * run);
      return;
    }
    S(rf.frequency, i.post ? 260 + 500 * cl(i.tc / 14) : 70 + 160 * k ** 3);
    S(
      rg.gain,
      (i.post
        ? 0.9 * cl(1.2 - Math.abs(i.tc - 9) / 16) * dying
        : 0.35 * k ** 4 * (live ? 1 : dying)) * run,
    );
  }
  stop() {
    void this.n?.c.close();
  }
}
