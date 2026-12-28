import { Engine, seamY } from './engine';
import type { Info, Spot, View, World } from './engine';
import { file, first, manifest } from './assets';

/** How long a world has to be held before it ends, in milliseconds. */
const HOLD_MS = 1100;

type Beat =
  | 'intro'
  | 'seen'
  | 'red'
  | 'still'
  | 'skies'
  | 'landing'
  | 'hush'
  | 'contact'
  | 'break'
  | 'follow'
  | 'nothing'
  | 'chose-ours'
  | 'chose-theirs'
  | 'saved-ours'
  | 'saved-theirs';

/** Our words, the other world's words, our words. Each world is always set in its own typeface. */
type Line = [string, string, string];
const LINES: Record<Beat, Line> = {
  intro: ['', '', ''],
  seen: ['Another Earth is in our sky.', '', ''],
  red: ['Our sky turned red. ', 'So did theirs.', ''],
  still: ['No pull. No tides. We feel nothing.', '', ''],
  skies: ['Our air is touching ', 'theirs', '.'],
  landing: ['There is no sky left.', '', ''],
  hush: ['', '', ''],
  contact: ['Contact.', '', ''],
  break: ['Ours breaks. ', 'So does theirs.', ''],
  follow: ['Both universes go with them.', '', ''],
  nothing: ['We chose neither, so we lost both.', '', ''],
  'chose-theirs': ['We chose to end ', 'theirs', '.'],
  'chose-ours': ['We chose to end ours.', '', ''],
  // `saved-x` means x is the world that was ended. After ours, the stage swaps typefaces, so these still land in the right one.
  'saved-theirs': ['', 'Theirs', ' is gone. Ours lives on.'],
  'saved-ours': ['', 'Ours', ' is gone. Theirs lives on.'],
};

function beatOf(i: Info): Beat {
  const ground = i.view === 'ground';
  if (i.mode !== 'live') {
    if (i.done || i.s > (i.mode === 'ours' ? 7 : 9)) return `saved-${i.mode}`;
    return ground && i.mode === 'ours' && i.s > 2.6 ? 'hush' : `chose-${i.mode}`;
  }
  if (i.post && ground) return i.tc < 1.4 ? 'skies' : i.tc < 5.6 ? 'landing' : 'hush';
  if (i.post)
    return i.done || i.tc > 19.5
      ? 'nothing'
      : i.tc < 4
        ? 'contact'
        : i.tc < 11
          ? 'break'
          : 'follow';
  return i.k < 0.41 ? 'seen' : i.k < 0.58 ? 'red' : i.k < 0.76 ? 'still' : 'skies';
}

const ICONS = {
  play: 'M7 4.200v15.600L20 12z',
  pause: 'M6.500 4.500h3.800v15H6.500zM13.700 4.500h3.800v15h-3.800z',
  soundOn: 'M15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a7.800 7.800 0 0 1 0 11',
  soundOff: 'M16 9.500l5 5M21 9.500l-5 5',
};

const $ = <T extends Element = HTMLElement>(id: string) => document.querySelector<T>('#' + id)!;

/** Fill `data-cut="LEFT|MIDDLE|RIGHT"` with every letter in both typefaces. The styles show one on each side of the seam. */
function fillCut(el: HTMLElement) {
  const parts = el.dataset.cut!.split('|');
  ['l', 'm', 'r'].forEach((side, n) => {
    const part = document.createElement('span');
    part.className = side;
    for (const ch of parts[n]) {
      const c = document.createElement('span');
      c.className = ch === ':' ? 'c co' : 'c';
      for (const face of ['o', 't']) {
        const g = document.createElement('i');
        g.className = face;
        g.textContent = ch;
        c.append(g);
      }
      part.append(c);
    }
    el.append(part);
  });
}

/** Shows the title, builds the engine, connects every control to it and starts loading. Returns nothing if this browser cannot draw the scene. */
export async function start(canvas: HTMLCanvasElement): Promise<Engine | undefined> {
  document.querySelectorAll<HTMLElement>('[data-cut]').forEach(fillCut);

  const stage = $('stage'),
    tagA = $('tagA'),
    tagB = $('tagB'),
    clock = $('clock'),
    hero = $('hero'),
    deck = $('deck'),
    ask = $('ask');
  const holdA = $<HTMLButtonElement>('holdA'),
    holdB = $<HTMLButtonElement>('holdB'),
    range = $<HTMLInputElement>('timeline');
  const info = $('info'),
    closeBtn = $('close'),
    views = [...document.querySelectorAll<HTMLButtonElement>('[data-view]')];
  const say = [$('sayA'), $('sayB'), $('sayC')];
  const digits = [...clock.querySelectorAll<HTMLElement>('.c:not(.co)')].map((c) => [
    ...c.children,
  ]);

  const state = {
    started: false,
    info: false,
    sound: false,
    load: 0,
    titled: false,
    ready: false,
    fail: '',
    nudge: false,
    playing: false,
    view: 'space' as View,
    done: false,
    canChoose: true,
    noGround: false,
    blind: false,
    beat: 'intro' as Beat,
    waits: '' as Info['waits'],
  };
  type State = typeof state;
  let eng: Engine | undefined;
  /** Begin was pressed before loading finished. */
  let waiting = false;

  // ------------------------------------------------------------ what the page shows for each state

  const text = (el: Element, t: string) => {
    if (el.textContent !== t) el.textContent = t;
  };
  const label = (el: HTMLElement, t: string) => {
    el.setAttribute('aria-label', t);
    el.title = t;
  };

  function render() {
    const s = state,
      has = (el: Element, name: string, on: boolean) => el.classList.toggle(name, on);
    has(stage, 'titled', s.titled);
    has(stage, 'met', s.ready);
    has(stage, 'other', s.beat === 'saved-ours');
    has(stage, 'blind', s.blind);
    has(stage, 'lit', s.beat === 'chose-ours' && s.view === 'ground');
    canvas.style.opacity = s.ready ? '1' : '0';
    has($('intro'), 'off', s.started);
    for (const id of ['deck', 'views', 'word']) has($(id), 'off', !s.started);
    has($('panel'), 'shut', !s.info);
    info.setAttribute('aria-expanded', String(s.info));

    text(
      $('status'),
      s.fail ||
        (s.ready
          ? 'Drag to look around, pinch or scroll to zoom'
          : `Loading both worlds, ${Math.round(s.load * 100)}%`),
    );
    const line: Line =
      s.fail && s.started
        ? [s.fail, '', '']
        : s.waits
          ? ['Still loading. One moment.', '', '']
          : s.nudge && s.canChoose
            ? ['Keep holding.', '', '']
            : LINES[s.beat];
    say.forEach((el, n) => text(el, line[n]));

    holdA.hidden = holdB.hidden = !s.canChoose;
    $('again').hidden = $('restart').hidden = !s.done;
    for (const b of views) {
      b.setAttribute('aria-pressed', String(b.dataset.view === s.view));
      if (b.dataset.view === 'ground') {
        b.disabled = s.noGround;
        has(b, 'coming', s.waits === 'ground');
      }
    }

    label($('play'), s.playing ? 'Pause' : 'Play');
    $('playPath').setAttribute('d', s.playing ? ICONS.pause : ICONS.play);
    label($('sound'), s.sound ? 'Turn sound off' : 'Turn sound on');
    $('soundPath').setAttribute('d', s.sound ? ICONS.soundOn : ICONS.soundOff);
  }

  function set(next: Partial<State>) {
    if (!(Object.keys(next) as (keyof State)[]).some((k) => next[k] !== state[k])) return;
    Object.assign(state, next);
    render();
  }

  const sync = (i: Info) =>
    set({
      playing: i.playing,
      view: i.view,
      done: i.done,
      blind: i.blind,
      noGround: !i.canGround,
      canChoose: !i.post && i.mode === 'live',
      beat: beatOf(i),
      waits: i.waits,
    });

  // ------------------------------------------------------------ what changes on every frame

  const was = { digits: '', face: '', clock: true, seam: '', value: -1, fill: '' };
  let scrubbing = false,
    resume = false;

  function frame(i: Info) {
    if (!eng) return;
    sync(i);

    const t = i.sec,
      two = (n: number) => String(n).padStart(2, '0'),
      now = two(Math.floor(t / 3600)) + two(Math.floor(t / 60) % 60) + two(t % 60);
    if (now !== was.digits) {
      was.digits = now;
      digits.forEach((faces, n) => {
        for (const g of faces) text(g, now[n]);
      });
    }
    // The digits get narrower and heavier as the gap closes.
    const width = Math.round(150 - 100 * i.k),
      weight = Math.round(300 + 340 * i.k),
      face = width + '_' + weight;
    if (face !== was.face) {
      was.face = face;
      const c = clock.style;
      c.setProperty('--sw', String(width));
      c.setProperty('--sg', String(weight));
      c.setProperty('--tg', String(Math.round(weight * 1.14)));
      c.setProperty('--w', (0.47 + (0.36 * (width - 50)) / 100).toFixed(3) + 'em');
    }
    const clockOn = !(i.post && i.view !== 'ground') && i.mode === 'live';
    if (clockOn !== was.clock) {
      was.clock = clockOn;
      clock.hidden = !clockOn;
    }

    // The title sits where the two universes meet.
    if (!state.started) {
      const y = ((1 - eng.mFinal.uniforms.uC.value.y) * 100).toFixed(1) + '%';
      if (y !== was.seam) {
        was.seam = y;
        hero.style.setProperty('--sy', y);
      }
    }

    const value = Math.round(i.u * 1000);
    if (!scrubbing && value !== was.value) {
      was.value = value;
      range.value = String(value);
    }
    const fill = (i.u * 100).toFixed(1) + '%';
    if (fill !== was.fill) {
      was.fill = fill;
      range.style.setProperty('--fill', fill);
      range.setAttribute(
        'aria-valuetext',
        i.post
          ? `${Math.round(i.tc)} seconds after contact`
          : `${Math.floor(t / 3600)} hours ${Math.floor(t / 60) % 60} minutes to contact`,
      );
    }

    const tags = state.started && i.view === 'space' && !i.post;
    place(tagA, i.la, i.portrait, tags && (i.mode !== 'ours' || i.s < 9));
    place(tagB, i.lb, i.portrait, tags && (i.mode !== 'theirs' || i.s < 9));

    if (hold)
      hold.el.style.setProperty('--p', String(Math.min(1, (performance.now() - hold.t) / HOLD_MS)));
  }

  function place(el: HTMLElement, at: Spot | undefined, portrait: boolean, on: boolean) {
    if (!eng || !at) return;
    const x0 = at[0] * eng.w,
      mid = eng.w / 2,
      x = portrait
        ? 18
        : Math.round(el === tagA ? Math.min(x0, mid - 205) : Math.max(x0, mid + 205));
    const y = Math.max(portrait ? 84 : 0, Math.round(at[1] * eng.h));
    el.style.opacity = on ? '1' : '0';
    el.style.transform = `translate(${x}px,${y}px) ${portrait ? 'translateY(-50%)' : 'translate(-50%,-115%)'}`;
  }

  // ------------------------------------------------------------ controls

  let hold: { el: HTMLElement; t: number; timer: number } | undefined,
    nudgeTimer = 0;
  function startHold(world: World, el: HTMLElement) {
    if (hold || !eng) return;
    // On a timer, not on a drawn frame, so a slow device still ends the world on time.
    const timer = window.setTimeout(() => {
      endHold();
      try {
        navigator.vibrate?.(120);
      } catch {
        /* not allowed here */
      }
      eng?.sacrifice(world);
    }, HOLD_MS);
    hold = { el, t: performance.now(), timer };
  }
  function endHold() {
    if (!hold) return;
    const h = hold;
    hold = undefined;
    clearTimeout(h.timer);
    h.el.style.setProperty('--p', '0');
    if (performance.now() - h.t < HOLD_MS - 100) {
      set({ nudge: true });
      clearTimeout(nudgeTimer);
      nudgeTimer = window.setTimeout(() => set({ nudge: false }), 2200);
    }
  }
  // Pressing one button takes focus from the other, so each may only cancel its own hold.
  for (const [el, world] of [
    [holdA, 'ours'],
    [holdB, 'theirs'],
  ] as const) {
    el.addEventListener('pointerdown', (e) => {
      if (!e.button) startHold(world, el);
    });
    for (const e of ['pointerup', 'pointerleave', 'pointercancel', 'keyup', 'blur'])
      el.addEventListener(e, () => {
        if (hold?.el === el) endHold();
      });
    el.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        startHold(world, el);
      }
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  function begin(sound: boolean) {
    if (!eng) return;
    // Browsers only allow sound from inside a press, so turn it on now even if the scene is still loading.
    set({ sound: eng.sound.set(sound) });
    if (state.ready) enter();
    else waiting = true;
  }
  function enter() {
    if (!eng) return;
    waiting = false;
    set({ started: true });
    measure();
    eng.seek(0);
    eng.play();
  }

  const click = (id: string, f: (e: Engine) => void) =>
    $(id).addEventListener('click', () => {
      if (eng) f(eng);
    });
  click('beginSound', () => begin(true));
  click('beginQuiet', () => begin(false));
  click('sound', (e) => set({ sound: e.sound.set(!state.sound) }));
  click('play', (e) => {
    if (e.playing) return e.pause();
    if (e.mode !== 'live' && state.done) e.rewind();
    e.play();
  });
  click('again', (e) => {
    if (e.mode !== 'live') e.rewind();
    else e.seek(0.36);
    e.play();
  });
  click('restart', (e) => {
    e.rewind();
    e.seek(0);
    e.resetCam();
    e.play();
  });
  for (const b of views)
    b.addEventListener('click', () => {
      if (!eng) return;
      const v = b.dataset.view as View;
      eng.setView(v);
      if (v === 'space') eng.resetCam();
    });

  range.addEventListener('pointerdown', () => {
    if (!eng) return;
    scrubbing = true;
    resume = eng.playing || eng.u >= 1;
    eng.playing = false;
  });
  range.addEventListener('input', () => {
    if (!eng) return;
    eng.seek(Number(range.value) / 1000);
    was.value = -1;
    eng.emit();
  });
  const drop = () => {
    if (!scrubbing) return;
    scrubbing = false;
    if (!eng) return;
    if (resume && eng.u < 1) eng.play();
    else eng.emit();
  };
  range.addEventListener('pointerup', drop);
  range.addEventListener('pointercancel', drop);

  const closeInfo = () => {
    set({ info: false });
    info.focus();
  };
  info.addEventListener('click', () => {
    if (state.info) return closeInfo();
    set({ info: true });
    // the panel is still off screen here, and older browsers would scroll the page to reach it
    closeBtn.focus({ preventScroll: true });
  });
  closeBtn.addEventListener('click', closeInfo);
  $('panel').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeInfo();
  });

  // ------------------------------------------------------------ start

  render();
  const files = manifest(),
    padNow = () => (state.started ? deck : ask).offsetHeight / Math.max(1, stage.clientHeight);
  // The title comes first. Building the scene holds the page up for a moment, so let the title appear before that.
  const face = (name: string) => document.fonts.load(`20px "${name}"`);
  await Promise.race([
    Promise.all([face('Roboto Serif'), face('Roboto Flex')]).catch(() => {}),
    new Promise((r) => setTimeout(r, 4000)),
  ]);
  const seam = seamY(stage.clientWidth, stage.clientHeight, padNow());
  first(files).forEach(file);
  hero.style.setProperty('--sy', (seam * 100).toFixed(1) + '%');
  set({ titled: true });
  await new Promise((r) => setTimeout(r, 120));

  try {
    eng = new Engine(canvas, {
      u: 0,
      onFrame: frame,
      onState: sync,
      onLost: () => set({ fail: 'Your device paused the 3D scene. Reload to bring it back.' }),
    });
  } catch {
    set({
      fail: 'This browser can’t draw the 3D scene. Try a current version of Chrome, Safari, Firefox or Edge.',
    });
    return undefined;
  }
  const engine = eng;
  // Sound has to start inside the press, which needs the engine, so these wait the moment it takes to build.
  $<HTMLButtonElement>('beginSound').disabled = $<HTMLButtonElement>('beginQuiet').disabled = false;

  // The camera frames the planets around the bottom controls, so tell it whenever their height changes.
  const measure = () => {
    engine.pad = padNow();
  };
  const watch = new ResizeObserver(measure);
  for (const el of [deck, ask, stage]) watch.observe(el);
  measure();

  const broken = () =>
    set({ ready: true, fail: 'Some of the scene did not load. Reload to try again.' });
  void engine
    .loadWorlds(files, (p) => set({ load: p }))
    .then(() => {
      set({ ready: true });
      if (waiting) enter();
      return engine.loadRest(files);
    })
    .catch(broken);
  return engine;
}
