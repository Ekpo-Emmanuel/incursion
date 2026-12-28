![Incursion: two Earths, one blue and one red, either side of a glowing seam](docs/banner.jpg)

# Incursion

Another Earth is in our sky. In eight hours it reaches us. End theirs, end ours, or lose both.

Incursion is an interactive 3D piece for the browser. Two Earths from two universes close in on each other, and you can watch from orbit, from between the worlds or from the ground. Hold a button to destroy one world and save the other, or do nothing and see what happens.

> **Unofficial fan work.** This is a fan-made project inspired by the incursions in Marvel's comics. It is not made, endorsed or sponsored by Marvel or Disney, and it uses none of their logos, characters, music or film images.

**Live demo:** [incursion-point.vercel.app](https://incursion-point.vercel.app)

## Three places to watch from

### Orbit

Both worlds in frame, with the seam between their universes.

![Orbit view: both Earths side by side with the countdown below](docs/orbit.jpg)

### Between

In the gap, as it closes.

![Between view: the two planets almost touching across a bright seam](docs/between.jpg)

### Ground

On our Earth, looking up as theirs turns red in our shadow.

![Ground view: a huge red Earth hanging over a city skyline at night](docs/ground.jpg)

## Features

- **Three endings.** End our world, end theirs, or let them collide.
- **A timeline you can drag.** Run the eight hours, and the collision after them, forwards or backwards.
- **A simulated collision.** The impact plays back particle simulations made for this project, with two Earth-mass planets meeting at about 25 km/s.
- **Two worlds, two typefaces.** Ours speaks in Roboto Serif and theirs in Roboto Flex, and the title and countdown split where the universes meet.
- **Generated sound.** Two drones, one per world, slide into unison at contact. There are no audio files.
- **Made for touch, mouse and keyboard,** and it respects the reduced motion setting.

The info panel in the piece explains which parts are real physics and which are invented.

## Built with

- [TypeScript](https://www.typescriptlang.org/) and [Vite](https://vite.dev/)
- [three.js](https://threejs.org/) on WebGL2, with custom GLSL shaders
- The Web Audio API
- C for the collision simulations and the cloud noise
- Python and Blender for the city skyline

There is no interface framework and no server. It builds to static files.

## Run it

You need [Node.js](https://nodejs.org/) 20.19 or later (or 22.12 or later).

```sh
npm install
npm run dev
```

Then open the address it prints, usually `http://localhost:5173`. Add `?perf` to the address to see the frame rate.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server, also reachable from a phone on the same Wi-Fi |
| `npm run build` | Checks the types and writes the site to `dist/` |
| `npm run preview` | Serves the finished build |
| `npm run check` | Checks the types only |
| `npm run format` | Formats the TypeScript, HTML and CSS |

It needs a browser with WebGL2 and a reasonable graphics chip. Ground view is the heaviest, and is slow on small laptop chips.

## Where things are

| Path | Contents |
| --- | --- |
| `src/engine.ts` | Timeline, camera and rendering |
| `src/ground.ts`, `src/impact.ts` | The view from the ground, and the collision |
| `src/*glsl.ts` | Shaders |
| `src/interface.ts`, `src/styles.css` | Controls, captions and layout |
| `public/assets/` | Planet maps, city, clouds and simulation data |
| `tools/` | Scripts that made the assets, and tests |

## Credits and licence

The code is under the [MIT licence](LICENSE). That does not cover the planet images, the typefaces or other third-party material, which keep their own licences. It gives no rights to anything owned by Marvel or Disney.

- Planet images adapted from [Solar System Scope](https://www.solarsystemscope.com/textures/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- Building outlines for the skyline from [deck.gl-data](https://github.com/visgl/deck.gl-data), MIT
- Roboto Serif and Roboto Flex, SIL Open Font License

The full list is in [CREDITS.md](CREDITS.md).
