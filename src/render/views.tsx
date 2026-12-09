import { memo } from 'react';
import { getAsset } from '../engine/assets';
import { darken, depthTint, lighten, mix } from '../engine/color';
import { add, cubic, cubicTangent, f1, f2, f3, fromAngle, matToSvg, polyPath, ribbonOutline, rotate, smoothPath, smoothstep } from '../engine/geometry';

import { chainPose, stemRadius, vineSegmentsAt } from '../engine/pose';
import { rngFor } from '../engine/rng';
import { nearestSupport, shelfShape } from '../engine/supports';
import type { ChainPose } from '../engine/pose';
import type { Leaf, Pitcher, PitcherAppearance, Plant, Vec, Vine } from '../engine/types';
import { buildLeafArt, leafColors } from './leafArt';
import { type Vary, varyAt, varyFor } from './variation';
import { DEFAULT_LOOK, castShadow, inkOf, lightDir, outlineOf } from './look';
import type { Look } from './look';
import { bow, ovalPath, signed, unit } from './organic';
import { lidArt, pitcherPalette, pitcherStaticArt } from './pitcherArt';
import { tendrilArtPath } from './tendrilArt';

/**
 * SVG views. They only draw: every position comes from engine/pose and the
 * art builders. A `clockKey` of SETTLED means "fully developed", which lets
 * React skip mature organs entirely while time advances.
 */

export const SETTLED = -1;
const hashOf = (id: string): number => {
  let h = 7;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
};
/** Age at which a settled organ is drawn: fully developed, long before any ageing starts. */
const SETTLED_AGE = 14;
const fadeOut = (decline: number): number | undefined => (decline > 0.94 ? Math.max(0, 1 - (decline - 0.94) / 0.06) : undefined);
export const ACCENT = '#d2691e';
const SHADOW = '#2c3322';

export const leafTransform = (base: Vec, rot: number): string =>
  `translate(${f2(base.x)} ${f2(base.y)}) rotate(${f2((rot * 180) / Math.PI)})`;

/** The tendril's drawn outline (see render/tendrilArt: the engine's curve, with a waver and a proper loop). */
export const tendrilPath = (c: ChainPose): string => tendrilArtPath(c);

export const domId = (uid: string, id: string): string => `${uid}-${id.replace(/\./g, '_')}`;

/* ------------------------------------------------------------------- leaf */

interface LeafProps {
  plant: Plant;
  leaf: Leaf;
  clockKey: number;
  selected: boolean;
  look?: Look;
  /** Level of detail: 0 full, 1 simplified (small on screen), 2 minimal (tiny). */
  lod?: number;
  /** False when the leaf is small on screen: the finest marks are left out. */
  fine?: boolean;
  /** Id of the scene's shared leaf-shading gradient. */
  shadeId?: string;
  /** Age bucket (0 = young): wear such as dried tips, spots and nibbled edges appears as it rises. */
  wear?: number;
}

export const LeafView = memo(function LeafView({ plant, leaf, clockKey, selected, look = DEFAULT_LOOK, lod = 0, shadeId, wear = 0, fine = true }: LeafProps) {
  const clock = clockKey === SETTLED ? leaf.bornAt + SETTLED_AGE : clockKey;
  const c = chainPose(plant, leaf, clock);
  const vary = varyAt(look, c.base.x, c.base.y);
  const colors = leafColors(plant.genome, leaf, clock - leaf.bornAt, look, c.leafDecline, vary);
  const vine = plant.vines[leaf.vineId];
  const node = plant.nodes[leaf.nodeId];
  const stemR = vine && node ? stemRadius(plant, vine, node.bornAt, clock) : 0;
  const art = buildLeafArt(c.leafGeom, leaf, colors, c.tendrilWidths ? c.tendrilWidths[0] : 0.3, stemR, wear);
  // the sheath is stem-coloured where it wraps the node and runs into the midrib colour
  const claspFill = mix(vary(depthTint(plant.genome.stemColor, leaf.depth, look.haze)), colors.midrib, 0.72);
  const claspId = `${shadeId ?? 'ls'}-c-${leaf.id}`;
  // The stem's own colour at this node (as VineView mixes it, without its light and shade): the sheath starts
  // in it, mostly opaque, so over the stem it merges and over a neighbouring leaf it still reads as stem.
  const stemVary = vine ? varyFor(look, vine.id) : vary;
  const stemGreen = stemVary(depthTint(plant.genome.stemColor, vine?.depth ?? leaf.depth, look.haze));
  const stemWood = stemVary(depthTint(mix(plant.genome.stemColor, '#6d5a41', 0.72), vine?.depth ?? leaf.depth, look.haze));
  const stemAt = mix(stemGreen, stemWood, node ? smoothstep(7, 42, clock - node.bornAt) * 0.76 : 0);
  const ld = lightDir(look);
  const reach = (4.1 + 2.2 * leaf.depth) * Math.min(1.6, 0.4 + look.shadow * 0.6);
  const off = rotate({ x: ld.x * reach, y: ld.y * reach }, -c.leafRot);
  const sw = 0.45 + 0.1 * leaf.depth;
  const ink = inkOf(look);
  const line = outlineOf(look);
  const mi = Math.floor(c.leafGeom.nrm.length / 2);
  const nearLit = c.leafGeom.nrm[mi].x * off.x + c.leafGeom.nrm[mi].y * off.y < 0;
  if (lod > 0) {
    // small on screen: flat lamina and midrib only (far fewer paths to paint). The two halves are brought
    // close together in tone: at this size a clearly paler half reads as a white rim along the leaf.
    const nearSmall = mix(colors.near, colors.far, 0.3);
    const farSmall = mix(colors.far, colors.near, 0.25);
    const ribSmall = mix(colors.midrib, colors.near, 0.35);
    return (
      <g data-oid={leaf.id} data-kind="leaf" data-anim={`leaf:${leaf.id}`} transform={leafTransform(c.base, c.leafRot)} opacity={fadeOut(c.leafDecline)}>
        {lod === 1 ? (
          <>
            <path d={art.far} fill={farSmall} />
            <path d={art.near} fill={nearSmall} />
          </>
        ) : (
          <path d={art.outline} fill={mix(colors.near, colors.far, 0.45)} />
        )}
        {(lod === 1 || selected) && <path d={art.outline} fill="none" stroke={selected ? ACCENT : colors.stroke} strokeOpacity={selected ? 1 : f2(0.6 * line)} strokeWidth={selected ? 1.4 : sw} />}
        <path d={art.midrib} fill={ribSmall} />
        {art.clasp && <path d={art.clasp} fill={claspFill} />}
      </g>
    );
  }
  return (
    <g data-oid={leaf.id} data-kind="leaf" data-anim={`leaf:${leaf.id}`} transform={leafTransform(c.base, c.leafRot)} opacity={fadeOut(c.leafDecline)}>
      {leaf.depth > -0.5 && look.shadow > 0 && <path d={art.outline} fill={SHADOW} opacity={f2(Math.min(0.3, 0.1 * castShadow(look)))} transform={`translate(${f1(off.x)} ${f1(off.y)})`} />}
      <path d={art.far} fill={colors.far} />
      <path d={art.near} fill={colors.near} />
      {/* shared gradient (see LEAF_SHADE_DEFS): deeper green where the blade leaves the stem, paler toward the tip */}
      {shadeId && <path d={art.outline} fill={`url(#${shadeId})`} />}
      {art.sheen && <path d={art.sheen} fill="none" stroke={colors.sheen} strokeOpacity={0.12} strokeWidth={f1(art.sheenWidth)} strokeLinecap="round" />}
      {art.sheen && <path d={art.sheen} fill="none" stroke={colors.sheen} strokeOpacity={0.16} strokeWidth={f1(art.sheenWidth * 0.3)} strokeLinecap="round" />}
      <path d={art.veins} fill="none" stroke={colors.vein} strokeOpacity={f2(0.2 * ink)} strokeWidth={0.4} />
      <path d={art.sideVeins || undefined} fill="none" stroke={colors.vein} strokeOpacity={f2(0.16 * ink)} strokeWidth={0.35} strokeLinecap="round" />
      {fine && <path d={art.mottle} fill={colors.sheen} opacity={0.07} />}
      {fine && art.fold && <path d={art.fold} fill="none" stroke={colors.stroke} strokeOpacity={f2(0.16 * ink)} strokeWidth={f1(art.foldWidth)} strokeLinecap="round" />}
      {art.spots && <path d={art.spots} fill="#6a5632" opacity={0.42} />}
      {art.dryTip && (
        <>
          <linearGradient id={`dt-${leaf.id}`} gradientUnits="userSpaceOnUse" x1={f1(art.dryTip[0])} y1={f1(art.dryTip[1])} x2={f1(art.dryTip[2])} y2={f1(art.dryTip[3])}>
            <stop offset="0" stopColor="#c9b45c" stopOpacity="0" />
            <stop offset="0.45" stopColor="#c2a655" stopOpacity="0.5" />
            <stop offset="0.75" stopColor="#9a7748" stopOpacity="0.75" />
            <stop offset="1" stopColor="#7d5c38" stopOpacity="0.85" />
          </linearGradient>
          <path d={art.outline} fill={`url(#dt-${leaf.id})`} />
        </>
      )}
      {selected ? (
        <path d={art.outline} fill="none" stroke={ACCENT} strokeWidth={1.4} strokeLinejoin="round" />
      ) : !fine ? (
        <path d={art.outline} fill="none" stroke={colors.stroke} strokeOpacity={f2(0.6 * line)} strokeWidth={sw} />
      ) : (
        <>
          {/* a hand-drawn line is lighter where the light falls and heavier in the shade */}
          <path d={nearLit ? art.edgeNear : art.edgeFar} fill="none" stroke={colors.stroke} strokeOpacity={f2(0.38 * line)} strokeWidth={f2(sw * 0.7)} strokeLinecap="round" />
          <path d={nearLit ? art.edgeFar : art.edgeNear} fill="none" stroke={colors.stroke} strokeOpacity={f2(0.8 * line)} strokeWidth={f2(sw * (0.9 + 0.6 * ink))} strokeLinecap="round" />
        </>
      )}
      <path d={art.midrib} fill={colors.midrib} stroke={colors.stroke} strokeOpacity={f2(0.3 * ink)} strokeWidth={0.35} />
      {art.clasp && art.claspFade && (
        <>
          {/* the sheath grows out of the stem: see `claspFade` */}
          <linearGradient id={claspId} gradientUnits="userSpaceOnUse" x1={f1(art.claspFade[0])} y1={f1(art.claspFade[1])} x2={f1(art.claspFade[2])} y2={f1(art.claspFade[3])}>
            <stop offset="0" stopColor={stemAt} stopOpacity="0.6" />
            <stop offset="0.5" stopColor={mix(stemAt, claspFill, 0.5)} stopOpacity="0.92" />
            <stop offset="1" stopColor={claspFill} stopOpacity="1" />
          </linearGradient>
          <path d={art.clasp} fill={`url(#${claspId})`} />
        </>
      )}
    </g>
  );
});

/** Gradient shared by every leaf of a scene (bounding-box units, so one definition serves them all). */
export function LeafShadeDefs({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#12200f" stopOpacity="0.3" />
        <stop offset="0.3" stopColor="#12200f" stopOpacity="0.06" />
        <stop offset="0.62" stopColor="#fbf7d0" stopOpacity="0" />
        <stop offset="1" stopColor="#fbf7d0" stopOpacity="0.16" />
      </linearGradient>
    </defs>
  );
}

/* ---------------------------------------------------------------- tendril */

export const TendrilView = memo(function TendrilView({ plant, leaf, clockKey, selected, look = DEFAULT_LOOK }: LeafProps) {
  const clock = clockKey === SETTLED ? leaf.bornAt + SETTLED_AGE : clockKey;
  const c = chainPose(plant, leaf, clock);
  if (!c.tendril) return null;
  // a tendril that has reached a support winds round it: a few turns drawn across the rail
  let wrap = '';
  // The supports are drawn behind the whole plant. Where a leaf lies over the rail the coil would wind round
  // nothing, so a short piece of rail is drawn again through the coil (it fades out at both ends).
  let rail: { x1: number; y1: number; x2: number; y2: number } | null = null;
  const grip = c.tendril.grip;
  const hit = grip && c.tendrilPts && clock - c.tendril.bornAt > 2.2 ? nearestSupport(plant.scene, grip, 5) : null;
  if (hit && c.tendrilPts) {
    const end = c.tendrilPts[c.tendrilPts.length - 1];
    const turns = Math.min(4, Math.floor((clock - c.tendril.bornAt - 2.2) / 0.7) + 1);
    const nx = -hit.tangent.y;
    const ny = hit.tangent.x;
    const up = hit.tangent.y <= 0 ? 1 : -1;
    const tx = hit.tangent.x * up;
    const ty = hit.tangent.y * up;
    const span = 1.2 + turns * 2.5;
    rail = { x1: hit.point.x - tx * 7, y1: hit.point.y - ty * 7, x2: hit.point.x + tx * (span + 7), y2: hit.point.y + ty * (span + 7) };
    for (let i = 0; i < turns; i++) {
      const ox = end.x + hit.tangent.x * up * (1.2 + i * 2.5);
      const oy = end.y + hit.tangent.y * up * (1.2 + i * 2.5);
      wrap += `M${f1(ox - nx * 3.1)} ${f1(oy - ny * 3.1)}Q${f1(ox + hit.tangent.x * up * 1.5)} ${f1(oy + hit.tangent.y * up * 1.5)} ${f1(ox + nx * 3.1 + hit.tangent.x * up * 2)} ${f1(oy + ny * 3.1 + hit.tangent.y * up * 2)}`;
    }
  }
  const col = leafColors(plant.genome, leaf, clock - leaf.bornAt, look, Math.max(c.leafDecline, c.pitcherDecline * 0.8), varyAt(look, c.base.x, c.base.y)).midrib;
  const body = (
    <path
      data-oid={wrap ? undefined : c.tendril.id}
      data-kind={wrap ? undefined : 'tendril'}
      data-anim={`tendril:${leaf.id}`}
      d={tendrilPath(c)}
      opacity={wrap ? undefined : fadeOut(c.leafDecline)}
      fill={col}
      stroke={selected ? ACCENT : darken(col, 0.3)}
      strokeOpacity={selected ? 1 : f2(outlineOf(look))}
      strokeWidth={selected ? 1.2 : 0.3}
      strokeLinejoin="round"
    />
  );
  if (!wrap) return body;
  const railId = `rl-${c.tendril.id.replace(/\./g, '_')}`;
  const railD = rail ? `M${f1(rail.x1)} ${f1(rail.y1)}L${f1(rail.x2)} ${f1(rail.y2)}` : '';
  return (
    <g data-oid={c.tendril.id} data-kind="tendril" opacity={fadeOut(c.leafDecline)}>
      {rail && (
        <>
          {[['a', IRON], ['b', IRON_LIT]].map(([k, colour]) => (
            <linearGradient key={k} id={`${railId}${k}`} gradientUnits="userSpaceOnUse" x1={f1(rail.x1)} y1={f1(rail.y1)} x2={f1(rail.x2)} y2={f1(rail.y2)}>
              <stop offset="0" stopColor={colour} stopOpacity="0" />
              <stop offset="0.3" stopColor={colour} stopOpacity="1" />
              <stop offset="0.7" stopColor={colour} stopOpacity="1" />
              <stop offset="1" stopColor={colour} stopOpacity="0" />
            </linearGradient>
          ))}
          <path d={railD} fill="none" stroke={`url(#${railId}a)`} strokeWidth={4} />
          <path d={railD} fill="none" stroke={`url(#${railId}b)`} strokeWidth={1.3} />
        </>
      )}
      {body}
      <path d={wrap} fill="none" stroke={darken(col, 0.3)} strokeWidth={2} strokeLinecap="round" />
      <path d={wrap} fill="none" stroke={col} strokeWidth={1.4} strokeLinecap="round" />
    </g>
  );
});

/* ---------------------------------------------------------------- pitcher */

interface PitcherProps {
  plant: Plant;
  leaf: Leaf;
  pitcher: Pitcher;
  appearance: PitcherAppearance;
  clockKey: number;
  selected: boolean;
  uid: string;
  look?: Look;
  lod?: number;
}

interface ArtworkProps {
  pitcher: Pitcher;
  appearance: PitcherAppearance;
  seed: number;
  tendrilColor: string;
  /** 1 = freshly formed, 0 = fully coloured. */
  youth: number;
  /** Lid opening 0..1. */
  lidOpen: number;
  senescence: number;
  selected: boolean;
  gid: string;
  look?: Look;
  lod?: number;
  /** The colour-variation field where this pitcher's leaf grows (see ./variation). */
  vary?: Vary;
}

/** The layered pitcher artwork in unit asset space (no transform of its own). */
export function PitcherArtwork({ pitcher, appearance, seed, tendrilColor, youth, lidOpen, senescence, selected, gid, look = DEFAULT_LOOK, lod = 0, vary }: ArtworkProps) {
  const art = pitcherStaticArt(pitcher, seed);
  const pal = pitcherPalette(appearance, tendrilColor, youth, senescence, pitcher.depth, look.haze, vary);
  const ld = lightDir(look);
  const lid = lidArt(pitcher, lidOpen, seed);
  // the artwork is mirrored by `facing`, so the lit side is chosen in world terms
  const lightSide = pitcher.facing * (ld.x >= 0 ? 1 : -1);
  const hi = lightSide > 0 ? 0 : 1;
  const flushed = appearance.pattern === 'flushed';
  const patternOpacity = (0.55 + appearance.patternDensity * 0.35) * (1 - youth * 0.6);
  const lidFill = mix(pal.lid, pal.lidUnder, lidOpen * 0.85);
  const ink = '#1c1712';
  const light = '#fffdf2';
  const lines = inkOf(look);
  const edge = outlineOf(look);
  if (lod > 0) {
    // small on screen: flat silhouette, mouth, rim and lid — no gradients, clips or patterns
    return (
      <>
        <path d={art.outline} fill={flushed ? mix(pal.body, pal.secondary, 0.25) : appearance.pattern === 'none' ? pal.body : mix(pal.body, pal.secondary, 0.12 + 0.2 * appearance.patternDensity * (1 - youth))} stroke={selected ? ACCENT : pal.stroke} strokeOpacity={selected ? 1 : f2(0.7 * edge)} strokeWidth={selected ? 0.02 : 0.0085} />
        {lod === 1 && <path d={art.interior} fill={pal.interior} />}
        <path d={art.rim} fill={pal.rim} fillRule="evenodd" />
        <path d={lid.path} fill={lidFill} />
      </>
    );
  }
  const dark = lightSide > 0 ? 1 : 0;
  return (
    <>
      <defs>
        <linearGradient id={`${gid}-b`} gradientUnits="userSpaceOnUse" x1="0" y1={f2(art.bottom)} x2="0" y2={f2(art.top)}>
          <stop offset="0" stopColor={pal.bodyLow} />
          <stop offset="0.3" stopColor={pal.body} />
          <stop offset="0.75" stopColor={pal.body} />
          <stop offset="1" stopColor={pal.bodyHigh} />
        </linearGradient>
        {/* volume: light falls off across the body, away from the light */}
        <linearGradient id={`${gid}-v`} gradientUnits="userSpaceOnUse" x1={f2(hi === 0 ? art.left : art.right)} y1="0" x2={f2(hi === 0 ? art.right : art.left)} y2="0">
          <stop offset="0" stopColor={ink} stopOpacity="0.1" />
          <stop offset="0.2" stopColor={light} stopOpacity="0.16" />
          <stop offset="0.42" stopColor={light} stopOpacity="0" />
          <stop offset="0.62" stopColor={ink} stopOpacity="0.04" />
          <stop offset="0.88" stopColor={ink} stopOpacity="0.36" />
          <stop offset="1" stopColor={ink} stopOpacity="0.24" />
        </linearGradient>
        {flushed && (
          <linearGradient id={`${gid}-f`} gradientUnits="userSpaceOnUse" x1="0" y1={f2(art.bottom)} x2="0" y2={f2(art.top)}>
            <stop offset="0.3" stopColor={pal.secondary} stopOpacity="0" />
            <stop offset="1" stopColor={pal.secondary} stopOpacity={f2(0.45 + appearance.patternDensity * 0.5)} />
          </linearGradient>
        )}
        {senescence > 0 && (
          // a pitcher dries from the lid downward: the top goes papery brown while the base is still alive
          <linearGradient id={`${gid}-d`} gradientUnits="userSpaceOnUse" x1="0" y1={f2(art.top)} x2="0" y2={f2(art.bottom)}>
            <stop offset="0" stopColor="#6b5334" stopOpacity={f2(Math.min(0.9, senescence * 1.3))} />
            <stop offset={f2(Math.min(0.95, 0.15 + senescence * 0.8))} stopColor="#8a6f48" stopOpacity={f2(senescence * 0.7)} />
            <stop offset="1" stopColor="#8a6f48" stopOpacity={f2(Math.max(0, senescence - 0.6))} />
          </linearGradient>
        )}
        {/* The fluid in the lower part and the shade under the rim are soft washes with no edge of their own:
            drawn as a filled shape with a line along its top, and as a stroked arc, they cut across the body. */}
        <linearGradient id={`${gid}-q`} gradientUnits="userSpaceOnUse" x1="0" y1={f2(art.liquidTop + (art.top - art.bottom) * 0.1)} x2="0" y2={f2(art.bottom)}>
          <stop offset="0" stopColor={ink} stopOpacity="0" />
          <stop offset="0.45" stopColor={ink} stopOpacity="0.1" />
          <stop offset="1" stopColor={ink} stopOpacity="0.15" />
        </linearGradient>
        <linearGradient id={`${gid}-u`} gradientUnits="userSpaceOnUse" x1="0" y1={f2(art.top)} x2="0" y2={f2(art.top + (art.bottom - art.top) * 0.24)}>
          <stop offset="0" stopColor={ink} stopOpacity="0.2" />
          <stop offset="0.5" stopColor={ink} stopOpacity="0.08" />
          <stop offset="1" stopColor={ink} stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${gid}-c`}>
          <path d={art.outline} />
        </clipPath>
        <clipPath id={`${gid}-i`}>
          <path d={art.interior} />
        </clipPath>
        <clipPath id={`${gid}-l`}>
          <path d={lid.path} />
        </clipPath>
      </defs>
      {pitcher.depth > -0.5 && look.shadow > 0 && (
        <path d={art.outline} fill={SHADOW} opacity={f2(Math.min(0.34, 0.13 * castShadow(look)))} transform={`translate(${f2(0.064 * ld.x * pitcher.facing * (1 + 0.3 * pitcher.depth))} ${f2(0.06 * ld.y)})`} />
      )}
      {art.hairs && <path d={art.hairs} fill="none" stroke={pal.stroke} strokeWidth={0.0035} strokeOpacity={f2(0.6 * edge)} strokeLinecap="round" />}
      {art.wings && <path d={art.wings} fill={pal.wing} stroke={pal.stroke} strokeWidth={0.004} strokeOpacity={f2(0.6 * edge)} />}
      {art.fringe && <path d={art.fringe} fill="none" stroke={pal.stroke} strokeWidth={0.004} strokeOpacity={f2(0.55 * edge)} strokeLinecap="round" />}
      <path d={art.outline} fill={`url(#${gid}-b)`} />
      <g clipPath={`url(#${gid}-c)`}>
        {flushed && <path d={art.outline} fill={`url(#${gid}-f)`} />}
        {art.patternFill && <path d={art.patternFill} fill={pal.secondary} opacity={patternOpacity} />}
        {art.patternStroke && (
          <path d={art.patternStroke} fill="none" stroke={pal.secondary} strokeWidth={art.patternStrokeWidth} strokeLinecap="round" strokeLinejoin="round" opacity={patternOpacity} />
        )}
        {senescence > 0 && <path d={art.outline} fill={`url(#${gid}-d)`} />}
        {/* the fluid inside shows faintly through the wall */}
        <path d={art.outline} fill={`url(#${gid}-q)`} />
        {lines > 0 && <path d={art.veins} fill="none" stroke={ink} strokeOpacity={f3(0.075 * lines)} strokeWidth={0.004} />}
        {art.ridges && lines > 0 && <path d={art.ridges} fill="none" stroke={ink} strokeOpacity={f3(0.16 * lines)} strokeWidth={0.007} />}
        {/* form shading: neutral darks and lights, so any colour keeps its volume */}
        <path d={art.outline} fill={`url(#${gid}-v)`} />
        <path d={art.shade[dark]} fill="none" stroke={ink} strokeOpacity={0.07} strokeWidth={0.1} strokeLinecap="round" />
        <path d={art.outline} fill="none" stroke={ink} strokeOpacity={0.1} strokeWidth={0.12} strokeLinejoin="round" />
        <path d={art.outline} fill="none" stroke={ink} strokeOpacity={0.12} strokeWidth={0.05} strokeLinejoin="round" />
        <path d={art.bounce[dark]} fill="none" stroke={light} strokeOpacity={0.13} strokeWidth={0.022} strokeLinecap="round" />
        <path d={art.outline} fill={`url(#${gid}-u)`} />
        <path d={art.highlight[hi]} fill="none" stroke={light} strokeOpacity={0.12} strokeWidth={0.085} strokeLinecap="round" />
        <path d={art.highlightFine[hi]} fill="none" stroke={light} strokeOpacity={0.2} strokeWidth={0.026} strokeLinecap="round" />
        <path d={art.glint[hi]} fill="none" stroke={light} strokeOpacity={0.5 * (1 - senescence * 0.8)} strokeWidth={0.011} strokeLinecap="round" />
        {/* the narrow base, where the form shading piles up into a dark cap, runs into the tendril instead */}
      </g>
      <path d={art.outline} fill="none" stroke={selected ? ACCENT : pal.stroke} strokeOpacity={selected ? 1 : f2(0.75 * edge)} strokeWidth={selected ? 0.02 : 0.0085} strokeLinejoin="round" />
      {art.teeth && <path d={art.teeth} fill={pal.rimDark} stroke={pal.rimDark} strokeWidth={0.003} strokeLinejoin="round" />}
      <path d={art.interior} fill={pal.interior} />
      <g clipPath={`url(#${gid}-i)`}>
        <path d={art.backWall} fill={pal.backWall} opacity={0.3} />
        <path d={art.interiorSpots} fill={pal.secondary} opacity={0.4} />
        {/* the rim and lid shade the mouth */}
        <path d={art.interior} fill="none" stroke={ink} strokeOpacity={0.35} strokeWidth={0.03} />
      </g>
      <path d={art.neck} fill={pal.rim} stroke={pal.rimDark} strokeWidth={0.005} strokeOpacity={f2(0.8 * edge)} strokeLinejoin="round" />
      <path d={art.rim} fill={pal.rim} fillRule="evenodd" stroke={pal.rimDark} strokeWidth={0.005} strokeOpacity={f2(0.8 * edge)} />
      {art.rimStripes && <path d={art.rimStripes} fill={pal.rimDark} opacity={f2(0.42 * (0.5 + 0.5 * lines))} />}
      {lines > 0 && <path d={art.ribs} fill="none" stroke={pal.rimDark} strokeOpacity={f2(0.45 * lines)} strokeWidth={0.004} />}
      <path d={art.rimShine} fill="none" stroke={light} strokeOpacity={0.2} strokeWidth={0.02} strokeLinecap="round" />
      <path d={art.rimShine} fill="none" stroke={light} strokeOpacity={0.5} strokeWidth={0.007} strokeLinecap="round" />
      {art.fangs && <path d={art.fangs} fill={lighten(pal.rim, 0.25)} stroke={pal.rimDark} strokeWidth={0.004} strokeLinejoin="round" />}
      <path d={lid.spur} fill="none" stroke={pal.stroke} strokeWidth={0.008} strokeLinecap="round" />
      <path d={lid.path} fill={lidFill} />
      <g clipPath={`url(#${gid}-l)`}>
        <path d={lid.specks} fill={pal.secondary} opacity={0.3 + 0.25 * (1 - youth)} />
        {lines > 0 && <path d={lid.veins} fill="none" stroke={ink} strokeOpacity={f3(0.1 * lines)} strokeWidth={0.004} />}
        <path d={lid.path} fill="none" stroke={ink} strokeOpacity={0.13} strokeWidth={0.05} />
        <path d={lid.keel} fill="none" stroke={light} strokeOpacity={0.2} strokeWidth={0.022} strokeLinecap="round" />
      </g>
      {lines > 0 && <path d={lid.keel} fill="none" stroke={darken(lidFill, 0.45)} strokeOpacity={f2(0.45 * lines)} strokeWidth={0.005} />}
      <path d={lid.path} fill="none" stroke={darken(lidFill, 0.5)} strokeWidth={0.0075} strokeOpacity={f2(0.8 * edge)} strokeLinejoin="round" />
    </>
  );
}

export const PitcherView = memo(function PitcherView({ plant, leaf, pitcher, appearance, clockKey, selected, uid, look = DEFAULT_LOOK, lod = 0 }: PitcherProps) {
  const clock = clockKey === SETTLED ? leaf.bornAt + SETTLED_AGE : clockKey;
  const c = chainPose(plant, leaf, clock);
  if (!c.matrix || !c.dev) return null;
  // the whole chain (leaf, tendril, pitcher) takes the field where the leaf grows from
  const vary = varyAt(look, c.base.x, c.base.y);
  const common = { 'data-oid': pitcher.id, 'data-kind': 'pitcher', 'data-anim': `pitcher:${leaf.id}`, transform: matToSvg(c.matrix), opacity: fadeOut(c.pitcherDecline) };

  // Hand-drawn replacement path: an image asset is placed by its bounding box and anchors.
  const asset = getAsset(pitcher.assetId);
  if (asset && asset.source.kind === 'image') {
    const b = asset.bbox;
    return (
      <g {...common}>
        <image href={asset.source.href} x={b.x} y={b.y} width={b.w} height={b.h} preserveAspectRatio="none" />
      </g>
    );
  }
  return (
    <g {...common}>
      <PitcherArtwork
        pitcher={pitcher}
        appearance={appearance}
        seed={plant.seed}
        tendrilColor={plant.genome.tendrilColor}
        youth={c.dev.youth}
        lidOpen={c.dev.lid}
        senescence={Math.round(smoothstep(0, 0.6, c.pitcherDecline) * 20) / 20}
        selected={selected}
        gid={domId(uid, pitcher.id)}
        look={look}
        lod={lod}
        vary={vary}
      />
    </g>
  );
});

/* ------------------------------------------------------------------- vine */

interface VineProps {
  plant: Plant;
  vine: Vine;
  nodeCount: number;
  clock: number;
  selected: boolean;
  look?: Look;
  /** False when zoomed far out: bark, scars' highlights and split line weights are left out. */
  fine?: boolean;
  /** Id of a clip path that ends at the soil line: a stem rooted in the pot must not show over the rim. */
  soilClip?: string;
  /** Draw only the internodes from..to (to exclusive). A vine is painted in several runs when other organs go between its internodes in the draw order. */
  from?: number;
  to?: number;
}

export const VineView = memo(function VineView({ plant, vine, clock, selected, look = DEFAULT_LOOK, fine = true, soilClip, from = 0, to = Infinity }: VineProps) {
  const segs = vineSegmentsAt(plant, vine, clock);
  if (!segs.length) return null;
  const g = plant.genome;
  const vary = varyFor(look, vine.id);
  const green = vary(depthTint(g.stemColor, vine.depth, look.haze));
  const woody = vary(depthTint(mix(g.stemColor, '#6d5a41', 0.72), vine.depth, look.haze));
  const young = vary(depthTint(mix(g.stemColor, g.leafYoungColor, 0.6), vine.depth, look.haze));
  const edge = selected ? ACCENT : darken(green, 0.4);
  const litFirst = lightDir(look).x >= 0;
  const ink = inkOf(look);
  const line = outlineOf(look);
  const firstBorn = segs[0].node.bornAt;
  const radii = segs.map((seg, si) => stemRadius(plant, vine, seg.node.bornAt, clock) * (si === segs.length - 1 ? 0.8 : 1));
  const r0 = stemRadius(plant, vine, firstBorn, clock) * (vine.kind === 'lateral' ? 0.9 : 1.12);
  const STEPS = 8;
  /** A ribbon with smooth sides and square ends (the ends butt against the neighbouring piece). */
  const smoothRibbon = (cl: Vec[], hw: number[]): string => {
    const o = ribbonOutline(cl, hw);
    return smoothPath(o.slice(0, cl.length), false, f1) + smoothPath(o.slice(cl.length), false, f1).replace('M', 'L') + 'Z';
  };
  // One group per internode, so each can turn about its own joint when the stem bends (see render/bend).
  const parts = segs.map((seg, si) => {
    if (si < from || si >= to) return null;
    const isLast = si === segs.length - 1;
    const r = radii[si];
    const rPrev = si === 0 ? r0 : radii[si - 1];
    const pts: Vec[] = [];
    const w: number[] = [];
    // No stem is ruled. Each internode bows a little to one side and is a touch fuller or leaner than its
    // neighbours. Both are zero at the nodes, with zero slope, so every joint, leaf and branch stays exactly
    // where the engine put it; the values come from the node's id, so they never change.
    const chord = Math.hypot(seg.p3.x - seg.p0.x, seg.p3.y - seg.p0.y);
    const lean = Math.min(chord * 0.065, Math.max(1.3, r * 1.1)) * signed(seg.node.id, 'bow');
    const skew = 0.8 + 0.5 * unit(seg.node.id, 'skew');
    const belly = 0.08 * signed(seg.node.id, 'belly');
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS;
      const p = cubic(seg.p0, seg.c1, seg.c2, seg.p3, t);
      const tan = cubicTangent(seg.p0, seg.c1, seg.c2, seg.p3, t);
      const tl = Math.hypot(tan.x, tan.y) || 1;
      const o = lean * bow(Math.pow(t, skew));
      pts.push({ x: p.x - (tan.y / tl) * o, y: p.y + (tan.x / tl) * o });
      // a side shoot swells where it leaves its parent, like a branch collar
      const k = si === 0 && vine.kind === 'lateral' ? Math.max(0, 1 - t / 0.45) : 0;
      // nodes are slightly swollen: the stem thickens gently into each one and eases out of it again
      const knuckle = isLast ? 0 : 0.06 * Math.pow(t, 3);
      w.push((rPrev + (r - rPrev) * t) * (1 + 0.5 * k * k + knuckle + (si > 0 ? 0.06 * Math.pow(1 - t, 3) : 0) + belly * bow(t)));
    }
    if (si === 0) {
      // every vine starts with a rounded heel rather than a cut edge
      const dx = pts[0].x - pts[1].x;
      const dy = pts[0].y - pts[1].y;
      const dl = Math.hypot(dx, dy) || 1;
      const w0 = w[0];
      const p0 = pts[0];
      const heel = [80, 60, 40, 20].map((deg) => (deg * Math.PI) / 180);
      pts.unshift(...heel.map((h) => ({ x: p0.x + (dx / dl) * w0 * Math.sin(h), y: p0.y + (dy / dl) * w0 * Math.sin(h) })));
      w.unshift(...heel.map((h) => w0 * Math.cos(h)));
    }
    const outline = ribbonOutline(pts, w);
    const a = outline.slice(0, pts.length);
    const b = outline.slice(pts.length).reverse();
    const lit = litFirst ? a : b;
    const dim = litFirst ? b : a;
    const inset = (side: Vec[], f: number): string => smoothPath(side.map((p, i) => ({ x: pts[i].x + (p.x - pts[i].x) * f, y: pts[i].y + (p.y - pts[i].y) * f })), false, f1);
    const wood = smoothstep(7, 42, clock - seg.node.bornAt) * (0.68 + 0.16 * ((hashOf(seg.node.id) % 100) / 100));
    // the fill changes evenly along the stem: a colour of its own per internode shows as a line at every joint
    const woodFill = smoothstep(7, 42, clock - seg.node.bornAt) * 0.76;
    const body = mix(green, woody, woodFill);
    const rTip = r;
    const age = clock - seg.node.bornAt;
    const sr = rngFor(plant.seed, seg.node.id, 'stem');
    // bark: short fissures along woody internodes, each with a slight curve of its own
    let bark = '';
    if (wood > 0.3) {
      for (let i = 0; i < 4; i++) {
        const i0 = 1 + Math.floor(sr.next() * (pts.length - 3));
        const f = sr.spread() * 0.7;
        const at = (j: number, ff: number): Vec => ({ x: pts[j].x + (a[j].x - pts[j].x) * ff, y: pts[j].y + (a[j].y - pts[j].y) * ff });
        const i1 = Math.min(pts.length - 1, i0 + 1 + Math.floor(sr.next() * 2));
        const p0 = at(i0, f);
        const p1 = at(i1, f + 0.1 * signed(seg.node.id, `bark${i}`));
        const fm = f + 0.22 * signed(seg.node.id, `barkm${i}`);
        const m0 = at(i0, fm);
        const m1 = at(i1, fm);
        bark += `M${f1(p0.x)} ${f1(p0.y)}Q${f1((m0.x + m1.x) / 2)} ${f1((m0.y + m1.y) / 2)} ${f1(p1.x)} ${f1(p1.y)}`;
      }
    }
    // The node itself: a faint crease part of the way round, bowed a little. A full straight line at every
    // node (with the stem swelling into it) read as the rim of a cup: bamboo.
    const across = fromAngle(seg.heading + Math.PI / 2, r);
    const along = fromAngle(seg.heading, r);
    const nodeSide = signed(seg.node.id, 'side') >= 0 ? 1 : -1;
    const cr0 = { x: seg.p3.x + across.x * nodeSide * 0.98, y: seg.p3.y + across.y * nodeSide * 0.98 };
    const cr1 = { x: seg.p3.x - across.x * nodeSide * 0.25, y: seg.p3.y - across.y * nodeSide * 0.25 };
    const crease = isLast || seg.node.leafId === null ? '' : `M${f1(cr0.x)} ${f1(cr0.y)}Q${f1((cr0.x + cr1.x) / 2 - along.x * 0.22)} ${f1((cr0.y + cr1.y) / 2 - along.y * 0.22)} ${f1(cr1.x)} ${f1(cr1.y)}`;
    // the scar a fallen leaf leaves behind: a small flat mark on the side the leaf stood on
    const scarred = seg.node.leafId === null && age > 3 && !isLast;
    const scar = scarred ? ovalPath({ x: seg.p3.x + across.x * nodeSide * 0.5, y: seg.p3.y + across.y * nodeSide * 0.5 }, Math.max(0.5, r * 0.2), Math.max(0.6, r * 0.3), seg.heading) : '';
    // aerial roots: old nodes close to the soil send down a few wiry roots, none of them straight
    let roots = '';
    if (age > 34 && vine.kind !== 'lateral' && seg.p3.y < -6 && seg.p3.y > -150 && sr.next() < 0.75) {
      const grown = smoothstep(34, 60, age);
      const count = 1 + Math.floor(sr.next() * 2.5);
      for (let i = 0; i < count; i++) {
        const side = sr.next() < 0.5 ? -1 : 1;
        const drop = -seg.p3.y * grown;
        const out = side * (6 + sr.next() * 16);
        const q0 = { x: seg.p3.x + side * r * 0.6, y: seg.p3.y };
        const q1 = { x: q0.x + out * 0.9, y: q0.y + drop * 0.25 };
        const q2 = { x: q0.x + out * (0.3 + sr.next()), y: q0.y + drop * 0.7 };
        const q3 = { x: q0.x + out * (0.8 + sr.next() * 0.8), y: q0.y + drop };
        const wig = Math.min(3, drop * 0.035) * (0.4 + sr.next() * 0.8);
        const ph = sr.next() * 6.28;
        const waves = 0.7 + sr.next() * 1.1;
        const line: Vec[] = [];
        for (let j = 0; j <= 7; j++) {
          const t = j / 7;
          const q = cubic(q0, q1, q2, q3, t);
          line.push({ x: q.x + wig * Math.sin(Math.PI * t) * Math.sin(waves * 2 * Math.PI * t + ph), y: q.y });
        }
        roots += smoothPath(line, false, f1);
      }
    }
    const cut = fromAngle(seg.heading + Math.PI / 2 + 0.22 * nodeSide, rTip * 0.95);
    const tipLen = 9 + rTip * 3.2;
    const whole = segs.length === vine.nodeIds.length;
    const growingTip = isLast && (vine.active || !whole);
    // a finished shoot ends in a small blunt bud, not a sawn-off end
    const dormant = isLast && whole && !vine.active && !vine.pruned;
    const budLen = rTip * 1.5 + 1.2;
    const part = (
      <g key={seg.node.id} data-anim={`seg:${seg.node.id}`} clipPath={si === 0 && soilClip && vine.parentNodeId === null ? `url(#${soilClip})` : undefined}>
        {/* The fill carries a hairline of its own colour so neighbouring internodes never show a seam. (Green and
            wood are mixed into one colour: as a green shape with wood laid over it, each internode's green hairline
            showed over its neighbour's wood as a ring at every joint.) */}
        <path d={polyPath(outline, true, f1)} fill={body} stroke={body} strokeWidth={0.5} strokeLinejoin="round" />
        {roots && <path d={roots} fill="none" stroke={depthTint('#8c6f52', vine.depth, look.haze)} strokeWidth={f1(Math.max(0.7, r * 0.28))} strokeLinecap="round" />}
        {selected || !fine ? (
          <path d={polyPath(a, false, f1) + polyPath(b, false, f1)} fill="none" stroke={edge} strokeWidth={selected ? 1.4 : 0.6} strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <>
            <path d={polyPath(lit, false, f1)} fill="none" stroke={edge} strokeOpacity={f2(0.5 * line)} strokeWidth={0.4} strokeLinecap="round" strokeLinejoin="round" />
            <path d={polyPath(dim, false, f1)} fill="none" stroke={edge} strokeOpacity={f2(line)} strokeWidth={0.75} strokeLinecap="round" strokeLinejoin="round" />
          </>
        )}
        {fine && bark && <path d={bark} fill="none" stroke="#3d3222" strokeOpacity={f2(0.3 * wood * ink)} strokeWidth={0.5} strokeLinecap="round" />}
        <path d={inset(dim, 0.55)} fill="none" stroke="#1c2414" strokeOpacity={0.22} strokeWidth={f1(Math.max(0.8, r * 0.55))} />
        <path d={inset(lit, 0.4)} fill="none" stroke={lighten(green, 0.6)} strokeOpacity={0.34} strokeWidth={f1(Math.max(0.7, r * 0.3))} />
        {crease && <path d={crease} fill="none" stroke={darken(body, 0.5)} strokeOpacity={f2(0.24 * ink)} strokeWidth={0.6} strokeLinecap="round" />}
        {scar && fine && <path d={scar} fill="#4a3c29" fillOpacity={0.34} />}
        {isLast && vine.pruned && whole && (
          <path d={`M${f1(seg.p3.x - cut.x)} ${f1(seg.p3.y - cut.y)}L${f1(seg.p3.x + cut.x)} ${f1(seg.p3.y + cut.y)}`} stroke="#e6dcc0" strokeWidth={Math.max(1.4, rTip * 0.7)} strokeLinecap="round" />
        )}
        {dormant && (
          <path
            d={smoothRibbon(
              [0, 0.4, 0.75, 1].map((t) => add(seg.p3, fromAngle(seg.heading + 0.18 * nodeSide * t, budLen * t))),
              [rTip, rTip * 0.9, rTip * 0.58, 0.12],
            )}
            fill={body}
            stroke={edge}
            strokeOpacity={0.7}
            strokeWidth={0.5}
            strokeLinejoin="round"
          />
        )}
        {growingTip && (
          // the growing tip: a furled spear of the next leaf, leaning a little to one side
          <path
            d={smoothRibbon(
              [0, 0.2, 0.42, 0.66, 0.86, 1].map((t) => add(seg.p3, fromAngle(seg.heading + 0.22 * nodeSide * t * t, tipLen * t))),
              [rTip, rTip * 1.02, rTip * 0.92, rTip * 0.66, rTip * 0.34, 0.12],
            )}
            fill={young}
            stroke={darken(young, 0.35)}
            strokeWidth={0.4}
            strokeLinejoin="round"
          />
        )}
      </g>
    );
    return part;
  });
  return (
    <g data-oid={vine.id} data-kind="vine">
      {parts}
    </g>
  );
});

/* -------------------------------------------------------------------- pot */

const IRON = '#24272b';
const IRON_LIT = '#5b626b';

/** A scroll end: from (x, y) the bar runs on towards `sx` and curls round towards `sy`, tightening as it goes. */
function volute(x: number, y: number, r0: number, sx: number, sy: number, turns = 1.5): string {
  let d = '';
  for (let i = 1; i <= 22; i++) {
    const t = i / 22;
    const r = r0 * (1 - 0.78 * t);
    const a = t * turns * Math.PI * 2;
    d += `L${f1(x + sx * r * Math.sin(a))} ${f1(y + sy * (r0 - r * Math.cos(a)))}`;
  }
  return d;
}

/**
 * The wrought-iron stand the pot sits in. Above the soil it is exactly the bars of `supportRails` (uprights,
 * rods, cross bars, arch): those are what the plant climbs. Below, the uprights run on down to the floor
 * as legs and carry the tiers: the one the pot stands on and open ones under it. Scrolls, aprons and the finial
 * are ornament only.
 */
const StandView = memo(function StandView({ sup, foot, tier, fromLeft }: { sup: Plant['scene']['supports'][number]; foot: number; tier: number; fromLeft: boolean }) {
  const { h, w, spring, bars, rods } = shelfShape(sup);
  const x = sup.x;
  // the rods of the back panel start at the pot's tier (behind the pot)
  const back = rods.map((q) => `M${f1(x + q.dx)} ${f1(tier)}V${f1(-q.top)}`).join('');
  const l = x - w / 2;
  const r = x + w / 2;
  // tiers: the pot's, then two open ones 150 apart (the same on every stand; fewer only where an old plant's floor is nearer)
  const drop = Math.max(0, foot - tier);
  const tiers = [tier + 4];
  for (let i = 1; i <= 2; i++) if (i * 150 + 60 < drop) tiers.push(tier + 4 + i * 150);
  let frame = `M${f1(l)} ${f1(foot)}V${f1(-spring)}A${f1(w / 2)} ${f1(h - spring)} 0 0 1 ${f1(r)} ${f1(-spring)}V${f1(foot)}`;
  for (const y of bars) frame += `M${f1(l)} ${f1(-y)}H${f1(r)}`;
  let planks = '';
  let fine = '';
  const br = Math.min(34, w * 0.2);
  for (const y of tiers) {
    planks += `M${f1(l - 7)} ${f1(y)}H${f1(r + 7)}`;
    // a scalloped apron under the plank, and a scroll bracket in each corner
    const k = Math.max(4, Math.round((w - 2 * br - 16) / 18));
    const step = (w - 2 * br - 16) / k;
    fine += `M${f1(l + br + 8)} ${f1(y + 3)}`;
    for (let i = 0; i < k; i++) fine += `q${f1(step / 2)} 9 ${f1(step)} 0`;
    if (y + br * 1.5 < foot) {
      for (const sx of [1, -1]) {
        const cx = sx > 0 ? l : r;
        fine += `M${f1(cx)} ${f1(y + br * 1.5)}C${f1(cx + sx * 2)} ${f1(y + br * 0.6)} ${f1(cx + sx * br * 0.35)} ${f1(y + 5)} ${f1(cx + sx * br * 0.75)} ${f1(y + 5)}` + volute(cx + sx * br * 0.75, y + 5, br * 0.24, sx, 1);
      }
    }
  }
  // each leg ends in a small foot turned outwards; a stretcher ties the legs together just above them
  if (drop > 40) {
    planks += `M${f1(l)} ${f1(foot - 16)}H${f1(r)}`;
    for (const sx of [-1, 1]) {
      const cx = sx < 0 ? l : r;
      fine += `M${f1(cx)} ${f1(foot - 16)}C${f1(cx + sx * 4)} ${f1(foot - 8)} ${f1(cx + sx * 9)} ${f1(foot - 3)} ${f1(cx + sx * 15)} ${f1(foot - 2)}`;
    }
  }
  // in the arch: a pair of scrolls springing from the top bar, and a spear finial on the crown
  const rise = h - spring;
  if (rise > 26) {
    const sr = Math.min(rise * 0.2, w * 0.09);
    for (const sx of [-1, 1]) {
      const ex = x + sx * w * 0.2;
      const ey = -spring - rise * 0.55;
      fine += `M${f1(x + sx * 3)} ${f1(-spring - 2)}C${f1(x + sx * w * 0.05)} ${f1(-spring - rise * 0.3)} ${f1(x + sx * w * 0.1)} ${f1(ey)} ${f1(ex)} ${f1(ey)}` + volute(ex, ey, sr, sx, 1);
    }
  }
  const spear = `M${f1(x)} ${f1(-h - 30)}l4.4 11l-4.4 8l-4.4 -8Z`;
  const lit = fromLeft ? -1 : 1;
  return (
    <g data-support={sup.id} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={fine} stroke={IRON} strokeWidth={2.3} />
      <path d={back} stroke={IRON} strokeWidth={3} />
      <path d={frame} stroke={IRON} strokeWidth={4.2} />
      <path d={planks} stroke={IRON} strokeWidth={5} />
      <path d={frame} stroke={IRON_LIT} strokeWidth={1.1} transform={`translate(${lit} 0)`} />
      <path d={planks} stroke={IRON_LIT} strokeWidth={1} transform="translate(0 -1.4)" />
      <path d={spear} fill={IRON} stroke={IRON} strokeWidth={1} />
      <circle cx={f1(x)} cy={f1(-h - 12)} r={3.2} fill={IRON} />
    </g>
  );
});

export const PotView = memo(function PotView({ plant, uid, scene, look = DEFAULT_LOOK, mossy = 0 }: { plant: Plant; uid: string; scene: Plant['scene']; look?: Look; mossy?: number }) {
  const s = scene ?? plant.scene;
  const w = s.potWidth;
  const h = s.potHeight;
  const half = w / 2;
  const base = half * 0.74;
  const rimH = 14;
  const body = `M${-half + 4} ${rimH}L${-base} ${h - 5}Q${-base} ${h} ${-base + 6} ${h}L${base - 6} ${h}Q${base} ${h} ${base} ${h - 5}L${half - 4} ${rimH}Z`;
  const fromLeft = lightDir(look).x >= 0;
  const r = rngFor(plant.seed, 'pot');
  // sphagnum topping: a low mound of pale moss with a few live green tips
  const moss: JSX.Element[] = [];
  for (let i = 0; i < 26; i++) {
    const t = r.spread();
    const x = t * (half - 9);
    const y = -1 - (1 - t * t) * 7 * r.next() + 1.5;
    const live = r.chance(0.3);
    moss.push(<ellipse key={i} cx={f1(x)} cy={f1(y)} rx={f1(3.2 + r.next() * 3.4)} ry={f1(2 + r.next() * 1.6)} fill={live ? ['#8fa35a', '#7c9650', '#a3b06a'][i % 3] : ['#b9a878', '#a8966a', '#c7b98c', '#9c8a60'][i % 4]} />);
  }
  let strands = '';
  for (let i = 0; i < 16; i++) {
    const x = r.spread() * (half - 8);
    const y = -r.next() * 5;
    strands += `M${f1(x)} ${f1(y)}q${f1(r.spread() * 4)} ${f1(-2 - r.next() * 3)} ${f1(r.spread() * 7)} ${f1(-1 - r.next() * 4)}`;
  }
  // With the years moss creeps over the rim: small ragged clumps that hug its top edge. (Nothing on the
  // pot's face: flat ovals and smears there read as stickers and stains.)
  const mr = rngFor(plant.seed, 'pot-moss');
  const clumps = ['', '', ''];
  for (let i = 0; i < mossy * 8; i++) {
    const x = mr.spread() * (half - 5);
    const y = -0.6 + mr.next() * mr.next() * (3 + mossy * 1.6);
    const size = 0.9 + mr.next() * 1.2;
    const lobes = 3 + Math.floor(mr.next() * 4);
    for (let l = 0; l < lobes; l++) {
      const a = mr.next() * 6.28;
      const d = size * (0.3 + mr.next() * 0.9);
      clumps[i % 3] += ovalPath({ x: x + Math.cos(a) * d * 1.5, y: y + Math.sin(a) * d * 0.55 }, size * (0.5 + mr.next() * 0.6), size * (0.35 + mr.next() * 0.4), mr.next() * 3.14);
    }
  }
  return (
    <g data-kind="pot">
      <defs>
        <linearGradient id={`${uid}-pot`} x1={fromLeft ? 0 : 1} x2={fromLeft ? 1 : 0} y1="0" y2="0">
          <stop offset="0" stopColor="#9c6a50" />
          <stop offset="0.16" stopColor="#c99878" />
          <stop offset="0.3" stopColor="#c08c6c" />
          <stop offset="0.72" stopColor="#9a6449" />
          <stop offset="0.93" stopColor="#7c4d38" />
          <stop offset="1" stopColor="#8e5d45" />
        </linearGradient>
        <linearGradient id={`${uid}-potv`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#2a1a12" stopOpacity="0.34" />
          <stop offset="0.14" stopColor="#2a1a12" stopOpacity="0.05" />
          <stop offset="0.7" stopColor="#2a1a12" stopOpacity="0" />
          <stop offset="1" stopColor="#2a1a12" stopOpacity="0.24" />
        </linearGradient>
        <radialGradient id={`${uid}-gs`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#2c2618" stopOpacity="0.42" />
          <stop offset="0.7" stopColor="#2c2618" stopOpacity="0.12" />
          <stop offset="1" stopColor="#2c2618" stopOpacity="0" />
        </radialGradient>
        <clipPath id={`${uid}-potc`}>
          <path d={body} />
        </clipPath>
      </defs>
      <ellipse cx={0} cy={s.groundY + 2} rx={w * 0.95} ry={10} fill={`url(#${uid}-gs)`} />
      {s.supports.map((sup) => (
        <StandView key={sup.id} sup={sup} foot={s.groundY} tier={h} fromLeft={fromLeft} />
      ))}
      <path d={body} fill={`url(#${uid}-pot)`} />
      <g clipPath={`url(#${uid}-potc)`}>
        <path d={`M${-half} ${h * 0.56}H${half}M${-half} ${h * 0.6}H${half}`} stroke="#5f4030" strokeOpacity={0.16} strokeWidth={0.8} />
        <path d={body} fill={`url(#${uid}-potv)`} />
      </g>
      <path d={body} fill="none" stroke="#5f4030" strokeWidth={0.8} strokeLinejoin="round" />
      {(
        <g>
          {/* saucer */}
          <path d={`M${-base - 15} ${h - 7}Q${-base - 13} ${h + 2} ${-base - 5} ${h + 2}L${base + 5} ${h + 2}Q${base + 13} ${h + 2} ${base + 15} ${h - 7}Z`} fill={`url(#${uid}-pot)`} stroke="#5f4030" strokeWidth={0.7} />
          <path d={`M${-base - 13} ${h - 6}H${base + 13}`} stroke="#f0d2b8" strokeOpacity={0.45} strokeWidth={1.2} strokeLinecap="round" />
        </g>
      )}
      {/* soil and moss sit inside the rim */}
      <path d={`M${-half + 5} 2Q0 -11 ${half - 5} 2Z`} fill="#40372b" />
      {moss}
      <path d={strands} fill="none" stroke="#d6c998" strokeOpacity={0.7} strokeWidth={0.6} strokeLinecap="round" />
      <rect x={-half} y={0} width={w} height={rimH} rx={3.5} fill={`url(#${uid}-pot)`} stroke="#5f4030" strokeWidth={0.8} />
      <rect x={-half + 2} y={1.4} width={w - 4} height={2.4} rx={1.2} fill="#f6dcc4" opacity={0.42} />
      <rect x={-half + 2} y={rimH - 3.4} width={w - 4} height={2.6} rx={1.2} fill="#3a2217" opacity={0.2} />
      {mossy > 0 && (
        <g>
          <path d={clumps.join('')} fill="#3f4a2a" opacity={0.3} transform="translate(0.3 0.6)" />
          {clumps.map((d, i) => d && <path key={i} d={d} fill={['#7d9450', '#93a660', '#6d8647'][i]} />)}
        </g>
      )}
    </g>
  );
});
