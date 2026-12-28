# Incursion

An interactive 3D piece: two Earths from two universes close in on each other over eight hours, like an incursion in Marvel's comics. The visitor can watch from orbit, from between the worlds or from the ground, and can end one world to save the other.

It began as a Claude Design piece. The job now is to turn it into a public website.

**What the owner asked for:** user experience comes first, and it must be very smooth on phones and desktop.

## Where things stand

| Part | State |
|---|---|
| Engine (`src/engine.ts` and friends) | Works. TypeScript, three.js 0.160, WebGL2, custom shaders |
| Interface (`index.html`, `src/interface.ts`, `src/styles.css`) | Ported from the Claude Design piece. Every screen, control, caption and panel |
| Performance readout (`src/perf.ts`) | Works. Add `?perf` to the address |
| Phone performance | iPhone 12: about 59 fps in every view, 49 to 53 in the blasts, at pixel ratio 1.00. No Android phone measured |
| Hosting | Public since 27 December 2026 at incursion-point.vercel.app (Vercel project `incursion`), not the portfolio domain. incursion-neon.vercel.app, the name Vercel first gave it, shows the same thing. `vercel deploy --environment preview` uploads a private test version, behind a Vercel login. `vercel deploy --prod` changes the public site, so only on the owner's word. Merging deploys nothing |

## Run it

    npm install
    npm run dev        # also reachable from a phone on the same Wi-Fi
    npm run check      # types only
    npm run format     # Prettier: TypeScript, HTML, CSS
    npm run build      # type-check, then static files in dist/

With the dev server running: `python3 tools/test/flow.py` walks every path through the timeline, and `python3 tools/test/perf.py` times every scene.

Prettier skips the shaders, which are text inside the `.ts` files, and does not know C or Python. Those were laid out with clang-format (`.clang-format`) and `ruff format --line-length 100`. Keep new code in the same style.

## Decisions already made

- Vite and TypeScript, shipped as static files.
- The two typefaces are served from the site itself, not from Google.
- No React or Next.js. There is one screen, about ten controls and no data. The work is in the graphics chip, and a framework does not touch that.
- Keep three.js. The whole engine is about 155 KB compressed, so replacing it would gain little.
- Stay on WebGL2. WebGPU would mean rewriting every shader and still keeping this version for older phones.

## Plan

Do these in order. Measure on a real phone before and after each change, and drop any that make no difference.

1. Put up a private test version. (The interface and the hidden readout are done.)
2. Measure on the owner's iPhone and one mid-range Android.
3. Fix the slowest thing, then measure again. Candidates:
   - Stop drawing when paused and nothing is moving. Today the full picture is redrawn on every frame, always.
   - Draw at about 65% size and sharpen. The space background and the city are drawn at full resolution on every frame.
   - Change resolution without rebuilding buffers. `resize()` recreates them, which can cause a hitch.
   - Let quality recover. Once `this.cap` is set in `loop()`, it never goes back up.
   - Hold a steady 30 fps on weaker phones, because phones slow down as they heat up.
4. Loading: done. The title comes first, then Orbit, then the city and the blasts while the visitor watches.
5. Send phones smaller image files. They already use smaller images on the graphics chip, but they still download and unpack the full-size files.
6. For devices that cannot run the 3D, play a pre-rendered film with the same endings.
7. Page title, icon and link preview image: done (`public/`, `index.html`). `vite.config.ts` adds the image's full address from `SITE_URL`, which `vercel.json` sets.
8. Launch: done. `docs/launch.md` has the checks and how to go back. Browsers keep the images for 30 days, so a changed image needs a new name.

Target: a steady 60 fps on recent phones and 30 fps on older ones.

### Measured so far

- Download: about 5 MB in total. Orbit needs about half of it.
- Loading on the same small laptop, nothing cached, at 9 Mbps: title 1.4 s (was 18.4 s), Orbit 4.9 s (was 18.3 s), everything 25 s (was 18 s). At 1.6 Mbps: title 5.3 s (was 42.2 s), Orbit 17.7 s (was 42.1 s), everything 41 s (was 42 s).
- On a small laptop chip (Intel UHD 605, page 1363 x 640): Ground 10 to 13 fps and Orbit about 15 fps, once the engine has lowered its resolution to about 954 x 448. Ground was 3 fps before the sky and the river were split into two shaders.
- Image memory, worked out from image sizes: about 200 MB on desktop and 80 MB on phones, before render buffers.
- Time per frame in a software renderer, useful only for comparing scenes: most scenes 210 to 270 ms, and the blast from ending theirs 350 to 460 ms. That blast is the heaviest scene.

## Rules the design follows

- **Two worlds, two typefaces.** Ours is Roboto Serif in pale blue, theirs is Roboto Flex in pale red. Any mention of a world is set in its own face, inside captions too.
- **The join falls on the seam.** The title and the countdown are split where the universes meet: down the middle in landscape, across the middle in portrait. The countdown digits get narrower and heavier as the gap closes.
- **One short line at a time,** spoken by people on our Earth. If ours is gone, the interface switches to their typeface.
- **Both planets stay fully in frame in Orbit,** between the tabs and the caption.
- **Stay where the visitor is standing.** Ending a world, scrubbing, "Choose again" and "Start over" keep the current view. Orbit takes over only when the ground no longer exists.
- **Never leave it unclear which world died.** An earlier version moved the visitor to the other world's ground after ours ended, and it read as the wrong planet being destroyed. Label both worlds.
- With reduced motion on, whiteouts become a fade to black, and there is no camera shake.
- Touch targets are at least 44 px. Text stays readable over bright scenes.

## How the engine works

- `u` runs from 0 to 1. Contact is at `U_CONTACT` (0.6). After that `tc` counts seconds of collision. `mode` is `live`, `ours` or `theirs` (the world being ended), and `s` counts seconds of an ending.
- `view` is `space` (Orbit), `gap` (Between) or `ground`.
- On the ground, contact starts a 5.6 s fall (`T_HIT`), then a whiteout, then Orbit at 8.2 s (`G_END`). Ending ours hands over to Orbit at 5.5 s (`S_SWAP`).
- `ground.js` `story()` holds everything that happens in the last seconds on the ground, as plain numbers.
- `impact.js` plays back two particle simulations stored as images: `two` (the collision) and `one` (a single planet blown apart).
- Loading has two stages. `loadWorlds()` brings what Orbit and Between need. `loadRest()` then brings the city and the blasts in small steps, because the visitor is already watching. Until `complete`, the clock stops just short of contact, and going to the ground or ending a world waits and then happens by itself.
- `warm()` draws one hidden frame of each scene ahead of time, then the real picture straight after, so the hidden one is never seen. Without it, each ending freezes when it first plays.
- `eng.pad` is the share of the screen height covered by the bottom controls. The interface must keep it up to date, because the camera frames the planets around it.

### Things that went wrong before

- One shader that chose between sky and river made Direct3D work out both for every pixel: 466 ms together, 182 ms apart. Keep them as separate passes (`mSky`, `mRiver`).
- Reading the full-size city images for every reflection cost most of the river. The water reads a small copy drawn once per frame (`mCity`).
- On lighter devices the clouds refresh half their rows per frame (`HALF`), so anything that fills the sky from scratch needs `turns` times as many passes.
- Drawing while still loading made loading far slower on small graphics chips. `loading` holds the engine back until both worlds have arrived.
- Preparing the later shaders all at once, or filling the whole sky for each hidden frame, froze Orbit for up to 3.6 s. Prepare them one at a time (`compile()`), and draw each pass once while `rehearsing`.
- When timing loading, use a fresh browser profile. Chrome keeps compiled shaders between runs, which hides the freezes.
- Pressing one hold button takes focus from the other, which used to cancel the new hold. Each button may only cancel its own.
- A hold ends on a timer, not on a drawn frame, or slow phones miss it.
- The planet looked like an egg from the ground. A flat wide-angle picture stretches anything far from its centre, so `toPlanet()` draws the planet through its own lens.
- Take texture derivatives before any early return in a shader, or edges can break into dots on phones.
- Clear the depth buffer before filming the blast (`film()`), or the crust turns hollow.
- Entering a whiteout, hide the controls. White text on white is unreadable.

## What is real and what is invented

Keep this honest in the info panel. The collision follows our own simulation, about 24.6 km/s and 2.2 times escape velocity, compared with a published study of head-on collisions (MNRAS stae2134). The red planet follows the physics of a lunar eclipse. The slow eight-hour approach, the glowing seam, the cracks before contact and whatever sets off a planet when a button is held are made up.

## Before launch

- Keep the credits in `CREDITS.md` visible on the site. Some licences require it.
- Keep the note that this is unofficial fan work. Do not sell it or run ads on it without checking the legal side.
- Do not add Marvel or Disney logos, characters, music or film images.
