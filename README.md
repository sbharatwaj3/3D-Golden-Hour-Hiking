# Golden Hour Trails

A calm 3D hiking and photography game that runs in your browser. Walk through wild places that no one has seen before, wait for the light, and take photos with a camera that behaves like a real one. A picky photo editor tells you what she thinks.

Everything is made by code: land, animals, sky, sounds and film looks. There are no downloaded pictures, models or audio files, and the game makes no network calls.

![Desert arch at sunset, shot in the game](docs/images/desert-arch.jpg)

## Run it

**On Windows:** install [Node.js](https://nodejs.org), download this project, and double-click `Play.bat`. The first start takes a minute or two. After changing code or updating, delete the `dist` folder so the game is built again.

**Put it online:** in the GitHub repository open Settings, Pages, and set Source to "GitHub Actions". Then open Actions, "Put the game online", "Run workflow". After that, every push to `main` updates the site. On GitHub's free plan the repository must be public.

**With commands:**

You need [Node.js](https://nodejs.org) 22.12 or newer and a desktop browser with WebGL 2.

```
npm install
npm run dev
```

Then open the address it prints, usually <http://127.0.0.1:5173>.

| Command | What it does |
| --- | --- |
| `npm run dev` | Play the game |
| `npm test` | Run all unit, property and speed tests |
| `npm run test:smoke` | Play the first minutes in a real browser. First time only: `npx playwright install chromium` |
| `npm run lint`, `npm run typecheck` | Check the code |
| `npm run build` | Make a finished copy in `dist/`. View it with `npm run preview` |

## How to play

1. Start a hike. The **seed** decides the world. The same words always make the same place, so you can share them.
2. Walk, and watch the clock. The best light is just after sunrise and just before sunset.
3. Raise the camera, level the horizon, focus, shoot.
4. Read what the editor says. Sell good photos to magazines. Buy lenses, film, a tripod, boots.
5. The journal has 26 assignments, a weekly contest, and a new challenge every day.

A short lesson guides your first hike.

### Controls

Every key can be changed in Settings.

| Walking | | Camera up | |
| --- | --- | --- | --- |
| Walk | `W` `A` `S` `D` | Raise or lower | `F` or right click |
| Look | Mouse | Shutter | Click or `Enter` |
| Hurry / crouch | `Shift` / `C` | Zoom | Mouse wheel |
| Jump | `Space` | Level the horizon | `Q` `E` |
| Rest at a camp | `E` | Aperture | `↑` `↓` |
| Pitch the tent | `N` | Shutter speed | `←` `→` |
| Map, journal, album | `M` `J` `P` | ISO | `,` `.` |
| Shop, weather radio | `B` `R` | Brighter, darker | `=` `-` |
| Drone | `O` | White balance | `[` `]` |
| Time slower, faster | `1` `2` | Mode P, A, S, M | `X` |
| Performance overlay | `F3` | Auto or manual focus | `V`, then `Z` `U` |
| Menu | `Esc` | Move the focus point | Hold `Alt`, move mouse |
| | | Tripod, lens, film, timer | `T` `L` `G` `Y` |
| | | Overlays | `H` |

**Gamepad:** left stick walks (zooms while framing), right stick looks, left trigger raises the camera, right trigger shoots, bumpers level the horizon, and the d-pad turns the aperture and shutter dials.

## How scoring works

Each photo gets 0 to 100 points. The game looks at the finished picture and at a second, hidden picture that says what every pixel is and how far away it is.

| Part | Points | What earns them |
| --- | --- | --- |
| Composition | 26 | A level horizon, the subject or skyline on a third, a trail or river leading in, balance, depth |
| Light | 22 | Golden hour, blue hour, backlight, light shafts, storms, fog, stars |
| Subject | 16 | Rare animals, big enough to see. Then waterfalls, landmarks and open views |
| Exposure | 15 | Nothing burned out, nothing lost in black. Night may stay dark |
| Sharpness | 13 | Focus on the subject, no hand shake, no unwanted motion blur |
| Craft | 8 | Film, manual settings, tripod, low ISO. Digital earns less |

**Moments** add up to 12 more: lightning, a rainbow, northern lights, an animal mid motion, light shafts, silky water.

A picture that is far too dark, bright or blurred loses part of everything else. The code is in `src/scoring/`, and the weights are at the top of `score.ts`.

**Quick tips**

- Hand-held, keep the shutter faster than 1 / focal length. At 200 mm that means 1/200.
- For silky water use a tripod and 1 second or longer. In bright light the lens cannot close far enough, so come at dusk.
- After rain, if the sun is low, turn your back to it and look for a rainbow.
- Crouch and stop when an animal lifts its head. It will calm down.

## Your photos

Open a photo in the album to save it as a full-resolution PNG, or as a 1080 x 1350 crop for posting that stays centred on the subject.

Photos stay in your browser, in IndexedDB. To save space the album stores them as JPEG at 96 % quality, and the PNG is made from that. Clearing the browser's site data deletes your hikes and photos.

"Stand there again" takes you back to the exact place, hour and weather of a shot, and shows the settings and where the sun was.

| | |
| --- | --- |
| ![Three Duskhorns](docs/images/duskhorns.jpg) Three Duskhorns, 110 mm at f/2.8 on Amberline | ![Northern lights over a frozen lake](docs/images/northern-lights.jpg) Northern lights, 16 mm, 6 seconds |
| ![Fog on a lake](docs/images/fog.jpg) Morning fog on Tidewater | ![The viewfinder](docs/images/viewfinder.jpg) The viewfinder |

To take your own screenshots for sharing, use the in-game camera. It draws at up to 3600 x 2400 (Settings, Photo size), more than your screen shows.

## Add a film stock

Add one entry to `FILM_STOCKS` in `src/camera/film.ts`. The shop, camera and tests pick it up by themselves.

```ts
{ id: 'mosslight', name: 'Mosslight 100', iso: 100, price: 25, balance: 5000,
  blurb: 'Soft greens for grey days.', swatch: '#7c9a6d',
  gain: 2.1,          // steepness of the shadows, about 1.9 to 2.4
  latitude: 1.8,      // stops of room before highlights burn out
  contrast: 1.1, saturation: 0.95, mono: 0,
  shadowTint: [0.97, 1.02, 1.0], highlightTint: [1.0, 1.01, 0.96],
  crosstalk: 0.05,    // how far colours bleed into each other
  grain: 0.06, grainSize: 1.6,
  halation: 0.02 },   // red glow around bright lights
```

`npm test` checks that the curve rises smoothly and puts mid-tones in the right place. One test expects exactly six stocks, so raise that number too.

## Add a biome

1. **Name and colours:** add an entry to the end of `BIOMES` in `src/world/biomes.ts`.
2. **Where it grows:** in `biomeWeights`, in the same file, take a share of `rest` for it, based on height, moisture and temperature, and write it to the next `out[...]` slot. The shares must still add up to 1.
3. **Plants:** add one number to the end of every row in `BIG_DENSITY` in `src/world/foliage.ts`, and a term in `plantSmall` if it should have grass or flowers.
4. **Shape of the land (optional):** change `base` in `src/world/terrain.ts`.
5. **Life (optional):** add the biome's id to some animals in `src/game/wildlife/species.ts`, and a landmark in `src/world/worldgen.ts`.
6. Run `npm test`. The tests check that shares add up, trails still connect, and every world contains all biomes.

## If it runs slowly

Press `F3` to see frames per second, draw calls and chunks. The game lowers its drawing resolution by itself when frames come late. In Settings, "Low" quality draws fewer plants and simpler water. Also check that the browser uses your graphics card: hardware acceleration must be on.

## How the code is laid out

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the pieces fit together.
