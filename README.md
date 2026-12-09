# Nepenthes Lab

A standalone laboratory for the procedural plant engine behind a virtual-pet game about raising tropical pitcher plants (*Nepenthes*). This is **not the game** — it exists to develop, visualise and stress-test the growth and rendering algorithms.

<img src="docs/phone-first-open.png" width="200" alt="First open on a phone"> <img src="docs/phone-grown.png" width="200" alt="A grown plant on a phone"> <img src="docs/phone-closer.png" width="200" alt="A pitcher up close"> <img src="docs/phone-dazzle.png" width="200" alt="A plant grown with Dazzle on"> <img src="docs/phone-advanced.png" width="200" alt="The Advanced sheet on a phone">

![The lab with the Advanced panel open on a desktop](docs/lab.png)
![Gallery](docs/gallery.png)
![Pitcher specimen sheet](docs/pitchers.png)
![One plant grown with mutation at 0.85](docs/mutation.png)
![Conservatory backdrop](docs/backdrop-conservatory.png)
![Rainforest mist backdrop](docs/backdrop-mist.png)
![Botanical wallpaper backdrop](docs/backdrop-wallpaper.png)
![Full-grown plant with a trellis and an arch](docs/supports.png)
![An older plant: bare old stems, yellowing leaves, browning pitchers and fresh shoots](docs/ageing.png)

```bash
npm install
npm run dev        # development server
npm test           # engine tests (headless, no browser)
npm run build      # type-check + production build into dist/
npm run build:standalone   # rebuilds nepenthes-lab.html, a single self-contained file
```

## Using it

The page is laid out for a phone first. It opens on a young plant with one card: **Watch it grow**. After that the whole screen is the plant, with a dock of six buttons at the bottom:

- **Grow / Pause** runs the plant on, **Speed** steps through 1×, 2× and 4× (1, 2 and 4 plastochrons a second), **New plant** starts another seed (with a few seconds to undo it).
- **Replay** plays the plant's life back from the seedling, **Photo** saves a picture (the phone's share sheet where there is one, a download otherwise), **Sound** turns the ambient sound on.
- **Dazzle** dresses every pitcher in one of the 24 colour themes and raises the plant's mutation to 0.85, so pitchers formed from then on also vary widely in shape, pattern and ornament. Each plant draws five themes of its own from its seed (at most one of the pale or near-black ones) and one pitcher in four takes any theme, so plants differ from each other. Switching it off returns those pitchers to their natural colours and restores the mutation value; a pitcher themed or recoloured by hand in the inspector is left alone both ways. The choice is remembered in the browser. What it does not do: it does not recolour leaves or stems, shapes that grew while it was on stay as they grew, and themes it applied are saved with a plant as ordinary themes, so a saved dazzled plant loaded later is not reverted by the switch.
- Drag to look around, pinch or scroll to zoom. The camera keeps the whole plant in view while it grows until you move it yourself; **Whole plant** hands it back.
- Tap a pitcher (near is enough when it is small) for its name and **Look closer**.

**Advanced** (top right) opens everything else: seed and growth controls, genome sliders, solver weights, debug overlays, supports, the inspector with pruning and pitcher customisation, statistics, save/load and exports, and the two extra views (*Compare seeds*, *Pitcher catalogue*). It is a sheet over the lower half of a phone screen (tap the handle at its top to make it taller) and a side panel on a wide screen. In Advanced, selection works on every organ and supports can be dragged; outside it, only pitchers respond to a tap. The welcome card is shown once per browser (*Advanced → More views → Show the welcome again*).

## What it does

- **Persistent plant graph.** A plant is JSON: vines → growth nodes → leaf → tendril → pitcher, each with a permanent id (`v0.n7.pitcher`), stored geometry, depth and developmental state.
- **Additive growth.** A growth event appends organs with their final geometry. Nothing already placed is moved, resized or re-rolled (covered by a test).
- **Seeded and reproducible.** Every organ draws from its own id-keyed random stream; the same seed and event sequence gives identical geometry. `Math.random` is only used by the "randomise seed" buttons.
- **Candidate-based spatial solver.** Each new node proposes N arrangements (default 48), scores them against the existing plant through a spatial hash of collision circles, and keeps the best valid one. If a pitcher cannot be placed cleanly it is retried smaller / nearer / on a different tendril, then deferred.
- **Depth is resolved at placement.** A new pitcher is lifted just in front of any leaf or stem it overlaps, and a new leaf that would cross an existing pitcher is tucked behind it. Stored depths of existing organs never change.
- **Anchor-based artwork.** Asset definitions hold anchors in normalised asset space; one transform per organ maps them to the world. Leaf tip → tendril → pitcher attachment are derived top-down every frame, so they cannot separate during growth or sway.
- **Botany.** Full juvenile rosette (lower pitchers often resting on the soil) that elongates into a climbing stem which zig-zags at its nodes and bends over under its own weight once it outgrows its support; spiral or alternate phyllotaxis; lower pitchers (winged, facing their tendril) and upper pitchers (attached at the back, often on a coiled tendril); nine pitcher families; lateral branches from leaf axils and basal shoots; five growth habits and an optional trellis.
- **Development.** Leaves emerge, unfurl and expand; pitchers go tendril → bud → inflation → closed → lid opening → mature (→ optional senescence). All of it is a pure function of the plant's clock.
- **2.5D.** Every organ has a depth that drives scale, tint, foreshortening and cast shadows, and is one input to the draw order (see Limitations).
- **Pitcher artwork.** Nine families with distinct silhouettes (cylindrical, bulbous, hourglass, flared, funnel, globose urn, trumpet, slender tubular, saccate), nine patterns (plain, speckled, blotched, striped, flushed, tiger bands, veined net, leopard rosettes, dipped), twelve natural colour schemes, and ornaments: peristome teeth, fangs under the lid, bristles, a ruffled rim, a long neck and four lid shapes. Each pitcher is layered: wings and fringe, body gradient, pattern, fluid showing through the wall, veins, hip crease, a volume gradient with core shadow, reflected light and glint that follow the light direction, interior, ribbed peristome, and lid with keel, veins, spur and specks. The **Pitchers** tab draws every family, ornament, developmental stage and theme with the same component the scene uses.
- **Mutation.** A genome value from 0 to 1 (slider under *Plant generation*). Each new pitcher may depart from the plant's type in family, colour scheme, pattern, ornaments and proportions, each with a chance that rises with the value. It uses its own random stream, so a plant at 0 is unchanged, and results are deterministic per seed. Seeds give most plants 0–0.16 and about one in eight 0.35–0.7. It applies to pitchers formed from then on; *Regrow with this mutation* regrows the whole plant.
- **Presentation.** A terracotta pot with saucer and sphagnum topping on a tabletop with a light pool and cast shadow, leaves shaded from base to tip with a gloss streak, and stems with a lit and a shaded side.
- **Backdrops.** Three procedural backdrops seeded by the plant (*View & debug → Backdrop*): conservatory windows with a washed-out garden beyond the glass, rainforest mist (ridges, trunks, lianas, light shafts) and a botanical wallpaper; plus a plain lit wall and plain paper. The far backdrop is a separate element drawn once and then only shifted slightly with the camera (a small parallax), so it adds no paint work while the plant moves. SVG export does not include it.
- **Bending stems.** Each internode turns about the joint it starts from, pushed by wind (as a wave travelling up the vine) and pulled down by the weight it carries beyond that joint: leaves, pitchers (heaviest when full grown, lighter as they wither) and side shoots. Thick, woody stems are stiff; nodes within reach of a support are held seven times stiffer. Render-only, and only while *Ambient animation* is on: stored geometry, collision shapes and debug overlays stay at the rest pose.
- **Small life and sound.** Flies loiter round open pitcher mouths and cross between them, drops gather on tendrils and fall to the table or the moss, dust drifts in the light. *Sound* (off by default) synthesises moving air and leaf rustle that follow the gusts, a drip when a drop lands (panned by position) and a faint buzz when a fly is near the centre of a close-up. No sound files. All decorative: nothing is caught and nothing is saved.
- **Wear and irregularity.** Leaf margins wave and occasionally carry a bite; blades have a faint fold, mottling and, on a third of plants, a red-flushed midrib. Leaves collect spots and a yellowing-to-brown tip as they age (three stages, by leaf age), and droop further before they drop. Stems swell at the nodes, keep a scar where a leaf fell, crack into bark as they turn woody, and old nodes near the soil send down aerial roots. Moss creeps over the pot rim and water stains run down the pot over time. Outlines are lighter on the lit side and heavier in shade. Mottling, folds, bark and the split line weights are only drawn when the organ is large enough on screen (see `fine` in `src/render/views.tsx`).
- **Tendrils grip supports.** A tendril with no pitcher that can reach a stake, trellis rail or arch ends on it and winds a few turns round it instead of coiling in the air; a gripped node is held stiffer against sag and wind. In the test in `tests/lifecycle.test.ts`, 34 of 60 pitcherless tendrils on trellised climbers took hold.

![An old plant close up](docs/organic.png)
![Tendrils wound round a trellis](docs/grip.png)

- **Pitchers hang and swing.** A pitcher stays upright and hangs straight below its leaf tip however its stem leans, and swings as a pendulum with its own period (long tendrils and big pitchers are slow) driven by gusts, turbulence and the movement of the leaf it hangs from. A tendril holding a support keeps its end on the rail while the stem moves.
- **Growing toward light and supports.** New leaves turn up to about 10° toward the light and stems lean toward it; the light is the scene's *Light direction* at the time each node grows (`scene.light`), so moving the light changes later growth, not what is already there. A tip out of reach of a support but within 240 units leans toward it (climbers most), and the last internodes of a growing shoot sweep slowly as if searching. In `tests/biology.test.ts`, 5 of 6 climbers found a stake standing 150 units to the side.
- **Transition pitchers.** For two nodes either side of the change from lower to upper pitchers, pitchers are intermediates: colours blended between the two types, either family's shape with either form's orientation, and wings that shrink away (38 of 54 pitchers in the zone showed both forms across 8 seeds).
- **Flowering.** A mature climbing stem occasionally sends up a flower spike beside its newest node: it lengthens, opens four-tepalled flowers from the bottom up, browns, bows over and is shed after about 24 plastochrons. One spike per vine at a time; a plant is male or female for life. Spikes are stored with the plant, saved, selectable in the inspector, and removed with a pruned stem.

![A flower spike](docs/flower.png)

- **Continuous development.** Everything on screen is a pure function of the clock. A new internode elongates from the previous node over one plastochron while its leaf rides the tip, then the leaf unfurls, the tendril extends and the pitcher inflates and opens. `tests/continuity.test.ts` steps the clock in 0.05-plastochron increments across growth events and checks that no anchor jumps (worst measured step 6.3 px) and that leaves first appear at about 11% of mature length. A timeline slider and **Replay growth** re-pose the stored plant at any earlier clock.
- **Light, depth and wind.** Render-only look settings (`src/render/look.ts`): light direction moves cast shadows, pitcher and stem highlights, and brightens blades lying square to the light; shadow strength; depth haze fades far layers; wind bends the stems (see *Bending stems*) on top of the per-leaf and per-pitcher sway, with gusts travelling across the scene. A leaf, its tendril and its pitcher are drawn under their node's matrix, so attachments stay exact.
- **Finite size.** Each vine is given its final length when it is born (the main vine's comes from the genome, side shoots are shorter) and stops for good when it reaches it. The plant also has a vine limit and a node allowance; when every vine is finished and no room is left it is full grown and growth events do nothing. Twelve test seeds finish at 67–150 nodes and 52–114 pitchers, between 510 and 1,480 px wide.
- **Pruning.** Select a leaf (or its tendril or pitcher) to cut its vine just above that leaf, or select a side shoot to remove it whole. The lab shows what will be destroyed and asks for confirmation; the removed leaves, pitchers and side shoots are gone for good. Nothing that remains is altered, the cut vine never regrows from its end, and the freed length lets the plant start a new shoot — from just below the cut when it can, otherwise from the base. Cuts are recorded in the event log. A cut that removes six or more nodes wakes two buds instead of one, room permitting.
- **Supports.** Stakes, trellis panels and arches can be added, resized and dragged sideways. A growing tip that comes within reach follows the nearest rail and does not sag while it is on one; existing stems never move. In the tests a stake takes a spreading vine from 375 px to 1,218 px tall.
- **Life cycle.** Every leaf and pitcher is given a lifespan at birth. A pitcher browns, shrivels, closes its lid and drops, leaving its tendril bare; a leaf yellows, browns, sags, curls and drops, taking its tendril and pitcher with it. Stems stay, bare and woody. A side shoot that has lost every leaf and carries no shoots of its own dies back and is removed. The plant's allowance counts living leaves, so as old growth dies the plant starts new shoots on its own. Left alone for 1,500 plastochrons, five test seeds kept between 39 and 110 living leaves, never fewer than 11 pitchers, produced 484–731 pitchers each, and stayed under 1,600 px wide. A pitcher can be marked **Keep**: it and its leaf then never age. Ageing can be switched off per plant.
- **Lab UI.** A simple dock for everyday use (see *Using it*) and, under *Advanced*: seed and growth controls, genome sliders, solver weights, ten debug overlays, inspector, per-pitcher customisation with 24 colour themes (they recolour and set the pattern; shape and ornaments stay the pitcher's own), gallery mode, pitcher specimen sheet, statistics, save/load, JSON/SVG/PNG export.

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
  PlantScene.tsx     scene assembly in draw order, camera, imperative sway loop, SVG export
  DebugOverlay.tsx   developer visualisations
  animation.ts       ambient sway functions
src/ui/              the everyday dock and welcome card (Simple.tsx), inspector, gallery, specimen sheet
tests/               determinism, stability, attachment, round-trip, scale
```

A PixiJS renderer would replace `src/render/views.tsx` and `PlantScene.tsx`; `leafArt.ts` and `pitcherArt.ts` already produce plain geometry and colours.

### Conventions

World units with **y pointing down** (gravity is +y); the origin is the soil surface at the centre of the pot. Angles are radians. Depth runs from −1 (background) to +1 (nearest). Time is measured in plastochrons: one unit is the interval between nodes. Real-time growth would call `advanceTime(plant, elapsed, solver, true)` with wall-clock time converted to plastochrons.

### Replacing the procedural art

Register an `AssetDefinition` with the same id (for example `pitcher:bulbous:lower`) whose `source` is `{ kind: 'image', href }`, with `bbox` and anchors measured on the drawing. `PitcherView` already draws image-sourced assets through the same transform.

## Stress test results

These measurements lift the size limits (400-node vines, 40 vines) to see how far the engine and renderer scale; real plants now stop at roughly 70–150 nodes, well inside the comfortable range below.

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
- **Composition degrades with size (with the limits lifted).** No pitcher pairs overlap at any size, but the share of leaves whose pitcher is deferred rises from under 10% at 100 events to roughly 25–40% beyond 1,000, and the plants sprawl: about 4,800 px wide at 1,000 events and 8,000 px at 2,000, while staying under 1,600 px tall. This is what the size limits, pruning and supports were added to prevent.
- **Browser storage runs out near 2,000 events** (the save is about 2 kB per event against a quota of roughly 5 MB). JSON export has no such limit.

## Known limitations

- **The phone layout has only been tried in an emulator.** It was checked in headless Chromium emulating an iPhone 13 upright and on its side, and at 1400×900. It has not been run on a real phone: touch feel, the notch and home-bar insets, Safari's collapsing toolbar, frame rate on a real GPU, the share sheet behind *Photo* and sound on mobile are all untested. Phones start at *Detail* 0.75 to save paint time; that figure is a guess, not a measurement on a device.
- **Pitchers shift when the view crosses the sway cut-off.** Sway is skipped when the plant is drawn very small (which a tall plant on a phone screen is), so pitchers there are drawn at rest; zooming in starts their swing and they settle up to about a pitcher's width from where they were. *Look closer* follows the pitcher while it zooms, so it lands on it, but the shift itself is still there.
- **Image assets are untested with real artwork**, and only pitchers have the image path. Leaves bend, so a raster or hand-drawn leaf needs a mesh warp (or a set of pre-bent variants); that is not built. Per-pitcher recolouring of image assets (customisation masks) is declared in the asset type but not implemented.
- **Flowers and light are simple.** A flower spike takes no part in placement or collision, is not counted in the plant's bounds (a tall one can poke out of *Fit plant*), sets no seed and has no effect on growth. Light is one direction for the whole scene: there is no shading of one leaf by another and no reaching out of shade. Plants regrown from the genome panel or the gallery use the default light for the regrowth. Roots below the soil are not modelled. Leaf angle, support seeking and transition pitchers changed what existing seeds grow (algorithm 0.9.0); saved plants load unchanged.
- **Organic detail is drawn, not simulated.** Wear follows an organ's age only: nothing damages a leaf, and there is no leaf twist, tip curl or tendril kinking. A dead pitcher browns, closes and fades out; it does not stay on as a dry husk. Aerial roots and moss are decoration and take no part in growth or collision. Wear and stem detail changed what existing seeds look like but not their geometry, except tendrils that now reach a support (algorithm 0.8.0).
- **Tendril grips.** Only tendrils that never carried a pitcher grip. When a support is moved, added or removed, those tendrils are re-evaluated: one whose rail has gone hangs free again or takes another rail in reach, and a free one takes a rail that has arrived. That re-shapes the tendril (nothing else moves), which is the one place stored geometry changes after placement other than pruning. The winding is a few drawn turns on the rail, not a modelled coil.
- **Draw order is a painter's order, decided pair by pair.** The picture is painted back to front one whole piece at a time: an internode of stem, a leaf, a tendril, a pitcher, a flower spike. `src/render/drawOrder.ts` decides which of two pieces is in front only for pieces that overlap on screen, and decides it where they overlap; the painting order is then a walk through the graph of those decisions. Nothing is written to the plant. Decisions, strongest first. *Attachment*: a leaf in front of its stem is painted over the internodes it grows from; a leaf is behind its own tendril and pitcher. *Reading*: stems are the armature, so a pitcher is in front of every stem and leaf base it overlaps, a leaf blade is in front of every stem that is not its own joint, and a tendril is in front of whatever it crosses. *Depth*: everything else goes by stored depth at the place of overlap (a leaf's depth runs from its stem's at the base to its own from mid blade). Two softer preferences sit between reading and depth: a blade is painted over another leaf's base rather than under it, so no leaf seems to sprout from another, and a leaf that stands behind its stem is painted behind it. Limits: (1) Pieces are painted whole, so two organs still cannot weave through each other, and decisions can contradict in a ring (A over B over C over A); the weakest single decision in the ring is then given up, and that is repeated until an order exists. Over the 19 test plants about 7% of overlapping pairs go against some decision, nearly all of them depth; attachment and reading are never given up. The commonest visible effect is a leaf that belongs behind its stem being painted in front of it (308 leaves across those plants). (2) The rules are a drawing convention, not optics: a stem in front of a leaf in the stored depths is still painted behind that leaf's blade. (3) Measured by `tests/draworder.test.ts` with the engine's collision circles, against sorting on one stored depth per organ: stems over pitchers 42 to 0, stems over blades not their own 727 to 4, tendrils cut 452 to 0, leaves sprouting from another organ 150 to 28. The check is as approximate as the circles. (4) The order is remembered from one growth event to the next. Two pieces that were already painted, and that overlap or come within 8 units of each other, stay the way round they were painted unless a new piece's tidiness, reading or attachment decision cannot be met otherwise; a new piece's depth and side decisions give way first. Grown one node at a time over 330 steps, 174 overlapping pairs changed order (0.5 per step) against 728 when the order is worked out from nothing each time, and the faults at the end are the same within a few. Each remaining change shows as one small pop. The price is that the picture depends on how the plant was grown: a plant loaded from a file is ordered from nothing and can differ in places from the same plant grown on screen, and a decision given up once stays given up while both pieces live. (5) The order is worked out for mature, unbent geometry and is not re-run as stems bend or organs develop; it takes about 10 ms for a 140-node plant in Node once warm (35 to 55 ms on a first call) and 25 to 55 ms in headless Chromium, once per growth event, which is a dropped frame or two on a large plant. (6) Supports are still drawn behind the whole plant: a vine never passes behind a rail. Stems rooted in the pot are clipped at the soil line so they rise from behind the rim.
- **Collision geometry is circles**, not exact silhouettes. It is good for composition scoring but approximate: across 12 seeds at 70 events (638 pitchers) the benchmark in `tests/composition.test.ts` counts 0 overlapping pitcher pairs, 2 pitchers partly behind nearer leaves and 33 deferred pitchers. Those counts come from the same circles the solver uses, so small visual overlaps (a lid tip over a neighbour's rim) still occur.
- **Pitcher artwork is procedural vector art**, not painted. Ornaments are drawn, not modelled: teeth, fangs and bristles do not take part in collision. A mutated pitcher's size and shape do. Adding families and colour schemes changed what existing seeds grow (algorithm 0.7.0); saved plants load unchanged, with mutation 0 and no ornaments.
- **The richer rendering costs paint time.** In headless software rendering a 32-node plant fitted to the window runs at about 29 fps at full detail. *Detail* under *View & debug* below 1 updates sway at half rate and simplifies small organs sooner: about 57 fps fitted and 39 fps in a close-up in the same test. Plants with more than 90 leaves also sway at half rate. React rewrites a growing or dying organ at its rest pose whenever it re-renders it, so after every render the scene puts back the pose the sway last wrote; before that was added, those organs snapped between rest and swayed pose during automatic growth on large plants. Turning wind off stops per-frame repainting altogether. Not measured in a real browser with a GPU.
- **Tendrils may cross other pitchers.** The solver does not prevent it; the renderer draws a crossing tendril in front of the pitcher it crosses so it is never half hidden.
- **Motion is approximate physics, drawn only.** Stem turns are computed from load and stiffness with fixed constants and clamped (about 0.34 rad of sag per vine) and have no momentum of their own. Pitchers do: each is a damped pendulum (`src/render/swing.ts`) that lags, overshoots and settles, so the picture now depends on the recent past, not only on the clock; the stored plant does not. Pitchers that swing into each other are pushed apart, but nothing else is re-checked: a bent stem, a leaf or a flower spike can still pass through a neighbour. A pitcher resting on the soil stays where it was placed even if its stem sags. Constants were tuned by eye in a headless browser, not against measurements of real plants.
- **Small life is decoration.** Flies never enter a pitcher, there is no prey mechanic, and there is no spider web. The sound could not be listened to in the test environment: it starts without errors, but its balance is untested by ear.
- **The backdrop casts and receives no shadows**, and the plant's shadow on the table is a soft ellipse, not its shape.
- **The timeline replays geometry, not history of edits.** Viewing an earlier clock shows organs at their age then, but with today's themes, colours and genome colours; debug overlays and statistics still describe the present plant. Stem elongation assumes at most one node per vine per plastochron (true for all built-in growth paths); an internode is treated as complete as soon as its successor exists.
- **No camera parallax.** Depth affects order, tint, haze and shadows only. Parallax would shift organs at different depths by different amounts and pull attached organs apart, so it was left out.
- **Lighting is stylised.** Shadows are offset copies of each organ's own outline, not shadows cast onto the specific organs behind it, and they are hard-edged. Pitcher shadows ignore the pitcher's tilt.
- **Supports only steer stems.** Tendrils do not coil around them, pitchers and leaves are not kept clear of them (they are drawn behind the plant), and a vine is not tied on — it simply grows alongside while within reach. Dragging moves a support sideways only; height and width use the sliders.
- **Pruning and shedding are permanent and not replayable.** The timeline cannot show organs that were pruned away or have died, and although cuts are logged, rebuilding a plant from its seed and event log is not implemented.
- **A vine's length is fixed at its birth.** The vine-length slider affects vines started afterwards, not existing ones.
- **Debug overlays are drawn at rest pose**, so with animation on they do not follow the sway.
- **Performance is paint-bound.** See the stress test results above.
- **Solver settings are not part of the plant's event log.** Reproducing a plant needs the same seed, genome edits, event sequence *and* solver settings; the save file stores the settings current at save time, not their history.
- **Genome slider edits are not logged as events**, so a plant grown with mid-life genome changes can be saved and loaded exactly, but not regrown from its seed alone.
- **Format migration** covers versions 1 and 2 to 3 (tested with a synthetic version-1 file, not a file saved by an older build).
- **Old plants get leggy unless pruned.** The main vine never dies back, and a bare side shoot stays as long as a living shoot grows from it, so bare stems accumulate (a test plant holds up to about 2.5 times its leaf allowance in nodes). Tidying that up is what pruning is for; nothing does it automatically.
- **Pitcher numbers swing.** Organs born together die together, so a plant's first generation of pitchers fades over a short span before the replacements mature. In the long-run test the count dips to 11–24 between peaks.
- **Dropped organs vanish.** They fade out on the plant; nothing falls or lies on the ground. One pitcher per leaf, as in the real plant: a leaf whose pitcher has dropped never makes another.
- **Lifespans are fixed numbers, not care-driven.** Nothing yet shortens or extends a life (watering, feeding, light); that belongs to the game.
- **Plants saved before this version load with ageing switched off**, so they do not suddenly shed; it can be turned on in the lab.
