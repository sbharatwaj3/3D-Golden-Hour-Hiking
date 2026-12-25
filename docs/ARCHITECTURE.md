# How the code fits together

```
src/
  world/     noise, land, biomes, rivers, trails, plants. Pure functions of the seed
  workers/   runs world/ on background threads, most urgent jobs first
  sky/       sun and moon paths, air colours, weather, seasons
  camera/    exposure, lenses, film, crops. No drawing code
  scoring/   judges a photo from its pixels
  game/      player, animals, quests, shop, contest, saves
  render/    three.js: materials, water, sky, the picture pipeline
  audio/     all sound, made with the Web Audio API
  ui/        menus, viewfinder, input
  app.ts     starts everything and runs the frame loop
```

Everything outside `render/`, `audio/`, `ui/`, `app.ts`, `game/game.ts`, `game/storage.ts` and `game/encode.ts` runs without a browser. That is why most of the game can be tested in Node.

## A world from a seed

`generateWorld(seed)` in `worldgen.ts` takes about 3 to 4 seconds on a worker:

1. Sample the raw land every 8 m. The layout runs from sea to mountains and from wetland to desert, bent by noise, so every seed has all six biomes.
2. Let rain flow downhill (priority flood). Small hollows become lakes; big ones are cut open.
3. Follow the water to get rivers. Steep stretches are gathered into waterfalls.
4. Pick places that can all be reached on foot, then join them with A* over slope cost. Trails never exceed `MAX_TRAIL_SLOPE`.
5. Put footbridges where trails cross rivers.

The result goes to all workers, and each builds terrain chunks and plants on request. `lod.ts` chooses chunk sizes with a quadtree. Old chunks stay until their replacements are ready, so there are no holes.

## Light

Light is kept in real units, cd/m2 and lux. Half floats cannot hold both noon and starlight, so everything is multiplied by `uPre` before drawing and divided out in the develop step. Sky colours come from a scattering model on the CPU (`atmosphere.ts`), scaled to measured twilight brightness.

A 513 x 513 texture stores, for each spot, how high the shadow of the surrounding hills reaches. Everything reads it, so valleys go dark at the right moment and fog shows real shafts of light.

## One frame

1. Land, plants, animals and sky into a float buffer.
2. Water, which reads that buffer to refract and mirror it.
3. Air: distance haze, fog marched through the valleys, rainbow.
4. Rain, snow and lightning.
5. Lens blur from the thin-lens equation.
6. Develop: exposure, white balance, film curve, grain, vignette.

## One photo

The shutter really stays open. `Engine.capture` draws 5 to 28 moments spread over the shutter time, moves the world between them, and averages them. Silky water, star trails, hand shake and running animals blur by themselves. A second pass draws the scoring buffer: what each pixel is, how much of it is trail, and its distance.

## Weather that can be forecast

`WeatherTimeline` decides all weather in advance from the seed, one spell after another, along allowed changes only. The radio reads ahead in the same list, so it is always right. It is also why a photo can be revisited in its own weather.

## Saves

`save.ts` holds the format and one migration per version. To change the format: raise `SAVE_VERSION`, add a function to `MIGRATIONS`, extend `loadSave`, and add a test. `loadSave` also repairs broken fields. Each write keeps the previous save as a backup.
