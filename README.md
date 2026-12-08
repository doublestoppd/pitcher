# Nepenthes Lab

A standalone laboratory for the procedural plant engine behind a virtual-pet game about raising tropical pitcher plants (*Nepenthes*). This is **not the game** — it exists to develop, visualise and stress-test the growth and rendering algorithms.

![Lab](docs/lab.png)
![Gallery](docs/gallery.png)
![Pitcher specimen sheet](docs/pitchers.png)

```bash
npm install
npm run dev        # development server
npm test           # engine tests (headless, no browser)
npm run build      # type-check + production build into dist/
npm run build:standalone   # rebuilds nepenthes-lab.html, a single self-contained file
```

## What it does

- **Persistent plant graph.** A plant is JSON: vines → growth nodes → leaf → tendril → pitcher, each with a permanent id (`v0.n7.pitcher`), stored geometry, depth and developmental state.
- **Additive growth.** A growth event appends organs with their final geometry. Nothing already placed is moved, resized or re-rolled (covered by a test).
- **Seeded and reproducible.** Every organ draws from its own id-keyed random stream; the same seed and event sequence gives identical geometry. `Math.random` is only used by the "randomise seed" buttons.
- **Candidate-based spatial solver.** Each new node proposes N arrangements (default 48), scores them against the existing plant through a spatial hash of collision circles, and keeps the best valid one. If a pitcher cannot be placed cleanly it is retried smaller / nearer / on a different tendril, then deferred.
- **Depth is resolved at placement.** A new pitcher is lifted just in front of any leaf or stem it overlaps, and a new leaf that would cross an existing pitcher is tucked behind it. Stored depths of existing organs never change.
- **Anchor-based artwork.** Asset definitions hold anchors in normalised asset space; one transform per organ maps them to the world. Leaf tip → tendril → pitcher attachment are derived top-down every frame, so they cannot separate during growth or sway.
- **Botany.** Full juvenile rosette (lower pitchers often resting on the soil) that elongates into a climbing stem which zig-zags at its nodes and bends over under its own weight once it outgrows its support; spiral or alternate phyllotaxis; lower pitchers (winged, facing their tendril) and upper pitchers (attached at the back, often on a coiled tendril); five pitcher families; lateral branches from leaf axils and basal shoots; five growth habits and an optional trellis.
- **Development.** Leaves emerge, unfurl and expand; pitchers go tendril → bud → inflation → closed → lid opening → mature (→ optional senescence). All of it is a pure function of the plant's clock.
- **2.5D.** Every organ has a depth that drives draw order, scale, tint, foreshortening and cast shadows.
- **Pitcher artwork.** Five families with distinct silhouettes. Each pitcher is layered: wings and fringe, body gradient, pattern, longitudinal veins, hip crease, form shading, interior with back wall and spots, ribbed peristome (striped on some individuals, wide and wavy on the flared family) rising to a neck, and an ovate lid with keel, spur and specks. The **Pitchers** tab draws every family, morph, developmental stage and theme with the same component the scene uses.
- **Continuous development.** Everything on screen is a pure function of the clock. A new internode elongates from the previous node over one plastochron while its leaf rides the tip, then the leaf unfurls, the tendril extends and the pitcher inflates and opens. `tests/continuity.test.ts` steps the clock in 0.05-plastochron increments across growth events and checks that no anchor jumps (worst measured step 6.3 px) and that leaves first appear at about 11% of mature length. A timeline slider and **Replay growth** re-pose the stored plant at any earlier clock.
- **Light, depth and wind.** Render-only look settings (`src/render/look.ts`): light direction moves cast shadows, pitcher and stem highlights, and brightens blades lying square to the light; shadow strength; depth haze fades far layers; wind leans whole vines (child vines inherit their parent's motion) on top of the per-leaf and per-pitcher sway, with gusts travelling across the scene. A leaf, its tendril and its pitcher are drawn under the same vine matrix, so attachments stay exact.
- **Lab UI.** Seed and growth controls, genome sliders, solver weights, ten debug overlays, inspector, per-pitcher customisation with themes, gallery mode, pitcher specimen sheet, statistics, save/load, JSON/SVG/PNG export.

## Layout

```
src/engine/          no React, no DOM — usable headlessly
  types.ts           Plant, Genome, Vine, GrowthNode, Leaf, Tendril, Pitcher, AssetDefinition, versions
  rng.ts             seeded streams keyed by organ id
  genome.ts          genome from seed; slider metadata
  geometry.ts        vectors, Béziers, matrices, path builders
  leafShape.ts       leaf templates; normalised (u, v) → local frame (the leaf's "asset transform")
  pitcherShape.ts    pitcher families, unit-space geometry, developmental pose
  assets.ts          asset registry, anchors, anchor → world
  pose.ts            current pose of a leaf → tendril → pitcher chain; stem geometry
  spatial.ts         collision circles, hash grid, bounds, collision counts
  solver.ts          candidate generation, scoring, adjustment and deferral
  growth.ts          events (extend / branch / basal / develop), clock, statistics
  themes.ts          pitcher colour themes
  persistence.ts     versioned save file, localStorage
src/render/          SVG renderer (consumes plant state, decides nothing biological)
  leafArt.ts, pitcherArt.ts   renderer-agnostic layer geometry and palettes
  views.tsx          Leaf, Tendril, Pitcher, Vine, Pot components
  PlantScene.tsx     depth sorting, camera, imperative sway loop, SVG export
  DebugOverlay.tsx   developer visualisations
  animation.ts       ambient sway functions
src/ui/              control panel, inspector, gallery, specimen sheet
tests/               determinism, stability, attachment, round-trip, scale
```

A PixiJS renderer would replace `src/render/views.tsx` and `PlantScene.tsx`; `leafArt.ts` and `pitcherArt.ts` already produce plain geometry and colours.

### Conventions

World units with **y pointing down** (gravity is +y); the origin is the soil surface at the centre of the pot. Angles are radians. Depth runs from −1 (background) to +1 (nearest). Time is measured in plastochrons: one unit is the interval between nodes. Real-time growth would call `advanceTime(plant, elapsed, solver, true)` with wall-clock time converted to plastochrons.

### Replacing the procedural art

Register an `AssetDefinition` with the same id (for example `pitcher:bulbous:lower`) whose `source` is `{ kind: 'image', href }`, with `bbox` and anchors measured on the drawing. `PitcherView` already draws image-sourced assets through the same transform.

## Stress test results

`npm run stress` grows two seeds to 2,000 growth events and checks the engine; the renderer numbers below were measured with headless Chromium (software rendering, no GPU), so treat frame rates as a lower bound that has not been confirmed on real hardware.

| Growth events | Pitchers | Solver time per event | Overlapping pitcher pairs | Deferred pitchers | Save size |
|---|---|---|---|---|---|
| 100 | 60–76 | 4–10 ms | 0 | 2–13 | 0.2 MB |
| 500 | 314–376 | 6–8 ms | 0 | 55–75 | 1.1 MB |
| 1,000 | 546–661 | 10–11 ms | 0 | 171–246 | 2.0 MB |
| 2,000 | 901–1,051 | 14–16 ms | 0 | 506–754 | 3.9 MB |

- **The engine is not the limit.** Growth cost stays near-constant per event, posing every organ of a 2,000-event plant takes about 20–27 ms, and saving or loading takes tens of milliseconds.
- **Painting is the limit.** A CPU profile of a growth step shows about 15% JavaScript and the rest browser paint. Two renderer measures were added: level of detail (organs that are small on screen are drawn as a few flat paths) and viewport culling (organs outside the camera's surroundings are not in the DOM; exports still draw everything at full detail). Showing a whole 1,000-event plant now needs about 10,000 SVG elements instead of 40,000, and a whole 250-event plant animates at 27 fps instead of 13.
- **Dense close-ups are still slow.** Zoomed in near the pot of a 500–1,000-event plant with wind on: about 19–23 fps, about 10 fps during automatic growth. Culling cannot help when hundreds of detailed organs really are on screen.
- **Composition degrades with size.** No pitcher pairs overlap at any size, but the share of leaves whose pitcher is deferred rises from under 10% at 100 events to roughly 25–40% beyond 1,000, and the plants sprawl: about 4,800 px wide at 1,000 events and 8,000 px at 2,000, while staying under 1,600 px tall. Vines never stop growing and nothing supports them, so long vines run sideways in mid-air.
- **Browser storage runs out near 2,000 events** (the save is about 2 kB per event against a quota of roughly 5 MB). JSON export has no such limit.

## Known limitations

- **Image assets are untested with real artwork**, and only pitchers have the image path. Leaves bend, so a raster or hand-drawn leaf needs a mesh warp (or a set of pre-bent variants); that is not built. Per-pitcher recolouring of image assets (customisation masks) is declared in the asset type but not implemented.
- **Collision geometry is circles**, not exact silhouettes. It is good for composition scoring but approximate: across 12 seeds at 70 events (625 pitchers) the benchmark in `tests/composition.test.ts` counts 0 overlapping pitcher pairs, 2 pitchers partly behind nearer leaves and 42 deferred pitchers. Those counts come from the same circles the solver uses, so small visual overlaps (a lid tip over a neighbour's rim) still occur.
- **Pitcher artwork is procedural vector art**, not painted. Families differ in silhouette, rim and lid, but individuals within a family differ only in proportions, colour, pattern and rim striping; there are no teeth, hairs or per-species lid appendages. The same seed grows a different plant than before this pass (algorithm 0.4.0), because pitcher proportions feed the solver.
- **The timeline replays geometry, not history of edits.** Viewing an earlier clock shows organs at their age then, but with today's themes, colours and genome colours; debug overlays and statistics still describe the present plant. Stem elongation assumes at most one node per vine per plastochron (true for all built-in growth paths); an internode is treated as complete as soon as its successor exists.
- **No camera parallax.** Depth affects order, tint, haze and shadows only. Parallax would shift organs at different depths by different amounts and pull attached organs apart, so it was left out.
- **Lighting is stylised.** Shadows are offset copies of each organ's own outline, not shadows cast onto the specific organs behind it, and they are hard-edged. Pitcher shadows ignore the pitcher's tilt.
- **Vine sway is a lean, not a bend.** Each vine shears as a whole about its origin; stems do not flex along their length. With wind on, a 122-leaf plant measured 22 fps and a 32-leaf plant 36 fps in headless software rendering.
- **Tendrils do not coil around supports.** Upper-pitcher tendrils can carry a free loop; nothing wraps the trellis, which acts only as a growth attractor.
- **Debug overlays are drawn at rest pose**, so with animation on they do not follow the sway.
- **Performance is paint-bound.** See the stress test results above.
- **Solver settings are not part of the plant's event log.** Reproducing a plant needs the same seed, genome edits, event sequence *and* solver settings; the save file stores the settings current at save time, not their history.
- **Genome slider edits are not logged as events**, so a plant grown with mid-life genome changes can be saved and loaded exactly, but not regrown from its seed alone.
- **Format migration** has a version check and a hook, but only version 1 exists.
- **Senescence** only browns pitchers; they do not wither or drop, and leaves never age.
