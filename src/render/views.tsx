import { memo } from 'react';
import { getAsset } from '../engine/assets';
import { darken, depthTint, lighten, mix } from '../engine/color';
import { add, cubic, f1, f2, fromAngle, matToSvg, polyPath, ribbonOutline, ribbonPath, rotate, smoothstep } from '../engine/geometry';

import { chainPose, stemRadius, vineSegmentsAt } from '../engine/pose';
import { rngFor } from '../engine/rng';
import { nearestSupport, supportRails } from '../engine/supports';
import type { ChainPose } from '../engine/pose';
import type { Leaf, Pitcher, PitcherAppearance, Plant, Vec, Vine } from '../engine/types';
import { buildLeafArt, leafColors } from './leafArt';
import { DEFAULT_LOOK, lightDir } from './look';
import type { Look } from './look';
import { lidArt, pitcherPalette, pitcherStaticArt } from './pitcherArt';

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

export const tendrilPath = (c: ChainPose): string => (c.tendrilPts && c.tendrilWidths ? ribbonPath(c.tendrilPts, c.tendrilWidths, f2) : '');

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
  const colors = leafColors(plant.genome, leaf, clock - leaf.bornAt, look, c.leafDecline);
  const vine = plant.vines[leaf.vineId];
  const node = plant.nodes[leaf.nodeId];
  const stemR = vine && node ? stemRadius(plant, vine, node.bornAt, clock) : 0;
  const art = buildLeafArt(c.leafGeom, leaf, colors, c.tendrilWidths ? c.tendrilWidths[0] : 0.3, stemR, wear);
  // the sheath is stem-coloured where it wraps the node and runs into the midrib colour
  const claspFill = mix(depthTint(plant.genome.stemColor, leaf.depth, look.haze), colors.midrib, 0.72);
  const claspId = `${shadeId ?? 'ls'}-c-${leaf.id}`;
  // The stem's own colour at this node (as VineView mixes it, without its light and shade): the sheath starts
  // in it, mostly opaque, so over the stem it merges and over a neighbouring leaf it still reads as stem.
  const stemGreen = depthTint(plant.genome.stemColor, vine?.depth ?? leaf.depth, look.haze);
  const stemWood = depthTint(mix(plant.genome.stemColor, '#6d5a41', 0.72), vine?.depth ?? leaf.depth, look.haze);
  const stemAt = mix(stemGreen, stemWood, node ? smoothstep(7, 42, clock - node.bornAt) * 0.76 : 0);
  const ld = lightDir(look);
  const reach = (4.1 + 2.2 * leaf.depth) * Math.min(1.6, 0.4 + look.shadow * 0.6);
  const off = rotate({ x: ld.x * reach, y: ld.y * reach }, -c.leafRot);
  const sw = 0.45 + 0.1 * leaf.depth;
  const mi = Math.floor(c.leafGeom.nrm.length / 2);
  const nearLit = c.leafGeom.nrm[mi].x * off.x + c.leafGeom.nrm[mi].y * off.y < 0;
  if (lod > 0) {
    // small on screen: flat lamina and midrib only (far fewer paths to paint)
    return (
      <g data-oid={leaf.id} data-kind="leaf" data-anim={`leaf:${leaf.id}`} transform={leafTransform(c.base, c.leafRot)} opacity={fadeOut(c.leafDecline)}>
        {lod === 1 ? (
          <>
            <path d={art.far} fill={colors.far} />
            <path d={art.near} fill={colors.near} />
          </>
        ) : (
          <path d={art.outline} fill={colors.near} />
        )}
        {(lod === 1 || selected) && <path d={art.outline} fill="none" stroke={selected ? ACCENT : colors.stroke} strokeOpacity={selected ? 1 : 0.6} strokeWidth={selected ? 1.4 : sw} />}
        <path d={art.midrib} fill={colors.midrib} />
        {art.clasp && <path d={art.clasp} fill={claspFill} />}
      </g>
    );
  }
  return (
    <g data-oid={leaf.id} data-kind="leaf" data-anim={`leaf:${leaf.id}`} transform={leafTransform(c.base, c.leafRot)} opacity={fadeOut(c.leafDecline)}>
      {leaf.depth > -0.5 && look.shadow > 0 && <path d={art.outline} fill={SHADOW} opacity={f2(Math.min(0.3, 0.1 * look.shadow))} transform={`translate(${f1(off.x)} ${f1(off.y)})`} />}
      <path d={art.far} fill={colors.far} />
      <path d={art.near} fill={colors.near} />
      {/* shared gradient (see LEAF_SHADE_DEFS): deeper green where the blade leaves the stem, paler toward the tip */}
      {shadeId && <path d={art.outline} fill={`url(#${shadeId})`} />}
      {art.sheen && <path d={art.sheen} fill="none" stroke={colors.sheen} strokeOpacity={0.12} strokeWidth={f1(art.sheenWidth)} strokeLinecap="round" />}
      {art.sheen && <path d={art.sheen} fill="none" stroke={colors.sheen} strokeOpacity={0.16} strokeWidth={f1(art.sheenWidth * 0.3)} strokeLinecap="round" />}
      <path d={art.veins} fill="none" stroke={colors.vein} strokeOpacity={0.26} strokeWidth={0.4} />
      <path d={art.sideVeins} fill="none" stroke={colors.sheen} strokeOpacity={0.2} strokeWidth={0.35} />
      {fine && <path d={art.mottle} fill={colors.sheen} opacity={0.07} />}
      {fine && art.fold && <path d={art.fold} fill="none" stroke={colors.stroke} strokeOpacity={0.16} strokeWidth={f1(art.foldWidth)} strokeLinecap="round" />}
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
        <path d={art.outline} fill="none" stroke={colors.stroke} strokeOpacity={0.6} strokeWidth={sw} />
      ) : (
        <>
          {/* a hand-drawn line is lighter where the light falls and heavier in the shade */}
          <path d={nearLit ? art.edgeNear : art.edgeFar} fill="none" stroke={colors.stroke} strokeOpacity={0.38} strokeWidth={f2(sw * 0.7)} strokeLinecap="round" />
          <path d={nearLit ? art.edgeFar : art.edgeNear} fill="none" stroke={colors.stroke} strokeOpacity={0.8} strokeWidth={f2(sw * 1.5)} strokeLinecap="round" />
        </>
      )}
      <path d={art.midrib} fill={colors.midrib} stroke={colors.stroke} strokeOpacity={0.3} strokeWidth={0.35} />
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
  const grip = c.tendril.grip;
  if (grip && c.tendrilPts && clock - c.tendril.bornAt > 2.2 && nearestSupport(plant.scene, grip, 5)) {
    const end = c.tendrilPts[c.tendrilPts.length - 1];
    const hit = nearestSupport(plant.scene, grip, 5)!;
    const turns = Math.min(4, Math.floor((clock - c.tendril.bornAt - 2.2) / 0.7) + 1);
    const nx = -hit.tangent.y;
    const ny = hit.tangent.x;
    const up = hit.tangent.y <= 0 ? 1 : -1;
    for (let i = 0; i < turns; i++) {
      const ox = end.x + hit.tangent.x * up * (1.2 + i * 2.5);
      const oy = end.y + hit.tangent.y * up * (1.2 + i * 2.5);
      wrap += `M${f1(ox - nx * 3.1)} ${f1(oy - ny * 3.1)}Q${f1(ox + hit.tangent.x * up * 1.5)} ${f1(oy + hit.tangent.y * up * 1.5)} ${f1(ox + nx * 3.1 + hit.tangent.x * up * 2)} ${f1(oy + ny * 3.1 + hit.tangent.y * up * 2)}`;
    }
  }
  const col = leafColors(plant.genome, leaf, clock - leaf.bornAt, look, Math.max(c.leafDecline, c.pitcherDecline * 0.8)).midrib;
  const body = (
    <path
      data-oid={wrap ? undefined : c.tendril.id}
      data-kind={wrap ? undefined : 'tendril'}
      data-anim={`tendril:${leaf.id}`}
      d={tendrilPath(c)}
      opacity={wrap ? undefined : fadeOut(c.leafDecline)}
      fill={col}
      stroke={selected ? ACCENT : darken(col, 0.3)}
      strokeWidth={selected ? 1.2 : 0.3}
      strokeLinejoin="round"
    />
  );
  if (!wrap) return body;
  return (
    <g data-oid={c.tendril.id} data-kind="tendril" opacity={fadeOut(c.leafDecline)}>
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
}

/** The layered pitcher artwork in unit asset space (no transform of its own). */
export function PitcherArtwork({ pitcher, appearance, seed, tendrilColor, youth, lidOpen, senescence, selected, gid, look = DEFAULT_LOOK, lod = 0 }: ArtworkProps) {
  const art = pitcherStaticArt(pitcher, seed);
  const pal = pitcherPalette(appearance, tendrilColor, youth, senescence, pitcher.depth, look.haze);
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
  if (lod > 0) {
    // small on screen: flat silhouette, mouth, rim and lid — no gradients, clips or patterns
    return (
      <>
        <path d={art.outline} fill={flushed ? mix(pal.body, pal.secondary, 0.25) : appearance.pattern === 'none' ? pal.body : mix(pal.body, pal.secondary, 0.12 + 0.2 * appearance.patternDensity * (1 - youth))} stroke={selected ? ACCENT : pal.stroke} strokeOpacity={selected ? 1 : 0.7} strokeWidth={selected ? 0.02 : 0.0085} />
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
        <path d={art.outline} fill={SHADOW} opacity={f2(Math.min(0.34, 0.13 * look.shadow))} transform={`translate(${f2(0.064 * ld.x * pitcher.facing * (1 + 0.3 * pitcher.depth))} ${f2(0.06 * ld.y)})`} />
      )}
      {art.hairs && <path d={art.hairs} fill="none" stroke={pal.stroke} strokeWidth={0.0035} strokeOpacity={0.6} strokeLinecap="round" />}
      {art.wings && <path d={art.wings} fill={pal.wing} stroke={pal.stroke} strokeWidth={0.004} strokeOpacity={0.6} />}
      {art.fringe && <path d={art.fringe} fill="none" stroke={pal.stroke} strokeWidth={0.004} strokeOpacity={0.55} strokeLinecap="round" />}
      <path d={art.outline} fill={`url(#${gid}-b)`} />
      <g clipPath={`url(#${gid}-c)`}>
        {flushed && <path d={art.outline} fill={`url(#${gid}-f)`} />}
        {art.patternFill && <path d={art.patternFill} fill={pal.secondary} opacity={patternOpacity} />}
        {art.patternStroke && (
          <path d={art.patternStroke} fill="none" stroke={pal.secondary} strokeWidth={art.patternStrokeWidth} strokeLinecap="round" strokeLinejoin="round" opacity={patternOpacity} />
        )}
        {senescence > 0 && <path d={art.outline} fill={`url(#${gid}-d)`} />}
        {/* the fluid inside shows faintly through the wall */}
        <path d={art.liquid} fill={ink} opacity={0.09} />
        <path d={art.liquidLine} fill="none" stroke={light} strokeOpacity={0.13} strokeWidth={0.007} strokeLinecap="round" />
        <path d={art.veins} fill="none" stroke={ink} strokeOpacity={0.075} strokeWidth={0.004} />
        {art.ridges && <path d={art.ridges} fill="none" stroke={ink} strokeOpacity={0.16} strokeWidth={0.007} />}
        {/* form shading: neutral darks and lights, so any colour keeps its volume */}
        <path d={art.outline} fill={`url(#${gid}-v)`} />
        <path d={art.shade[dark]} fill="none" stroke={ink} strokeOpacity={0.07} strokeWidth={0.1} strokeLinecap="round" />
        <path d={art.outline} fill="none" stroke={ink} strokeOpacity={0.1} strokeWidth={0.12} strokeLinejoin="round" />
        <path d={art.outline} fill="none" stroke={ink} strokeOpacity={0.12} strokeWidth={0.05} strokeLinejoin="round" />
        <path d={art.bounce[dark]} fill="none" stroke={light} strokeOpacity={0.13} strokeWidth={0.022} strokeLinecap="round" />
        <path d={art.underRim} fill="none" stroke={ink} strokeOpacity={0.16} strokeWidth={0.07} strokeLinecap="round" />
        {art.hip && (
          <>
            <path d={art.hip} fill="none" stroke={ink} strokeOpacity={0.16} strokeWidth={0.008} strokeLinecap="round" />
            <path d={art.hip} fill="none" stroke={light} strokeOpacity={0.14} strokeWidth={0.008} strokeLinecap="round" transform="translate(0 0.01)" />
          </>
        )}
        <path d={art.highlight[hi]} fill="none" stroke={light} strokeOpacity={0.12} strokeWidth={0.085} strokeLinecap="round" />
        <path d={art.highlightFine[hi]} fill="none" stroke={light} strokeOpacity={0.2} strokeWidth={0.026} strokeLinecap="round" />
        <path d={art.glint[hi]} fill="none" stroke={light} strokeOpacity={0.5 * (1 - senescence * 0.8)} strokeWidth={0.011} strokeLinecap="round" />
      </g>
      <path d={art.outline} fill="none" stroke={selected ? ACCENT : pal.stroke} strokeOpacity={selected ? 1 : 0.75} strokeWidth={selected ? 0.02 : 0.0085} strokeLinejoin="round" />
      {art.teeth && <path d={art.teeth} fill={pal.rimDark} stroke={pal.rimDark} strokeWidth={0.003} strokeLinejoin="round" />}
      <path d={art.interior} fill={pal.interior} />
      <g clipPath={`url(#${gid}-i)`}>
        <path d={art.backWall} fill={pal.backWall} opacity={0.3} />
        <path d={art.interiorSpots} fill={pal.secondary} opacity={0.4} />
        {/* the rim and lid shade the mouth */}
        <path d={art.interior} fill="none" stroke={ink} strokeOpacity={0.35} strokeWidth={0.03} />
      </g>
      <path d={art.neck} fill={pal.rim} stroke={pal.rimDark} strokeWidth={0.005} strokeOpacity={0.8} strokeLinejoin="round" />
      <path d={art.rim} fill={pal.rim} fillRule="evenodd" stroke={pal.rimDark} strokeWidth={0.005} strokeOpacity={0.8} />
      {art.rimStripes && <path d={art.rimStripes} fill={pal.rimDark} opacity={0.42} />}
      <path d={art.ribs} fill="none" stroke={pal.rimDark} strokeOpacity={0.45} strokeWidth={0.004} />
      <path d={art.rimShine} fill="none" stroke={light} strokeOpacity={0.2} strokeWidth={0.02} strokeLinecap="round" />
      <path d={art.rimShine} fill="none" stroke={light} strokeOpacity={0.5} strokeWidth={0.007} strokeLinecap="round" />
      {art.fangs && <path d={art.fangs} fill={lighten(pal.rim, 0.25)} stroke={pal.rimDark} strokeWidth={0.004} strokeLinejoin="round" />}
      <path d={lid.spur} fill="none" stroke={pal.stroke} strokeWidth={0.008} strokeLinecap="round" />
      <path d={lid.path} fill={lidFill} />
      <g clipPath={`url(#${gid}-l)`}>
        <path d={lid.specks} fill={pal.secondary} opacity={0.3 + 0.25 * (1 - youth)} />
        <path d={lid.veins} fill="none" stroke={ink} strokeOpacity={0.1} strokeWidth={0.004} />
        <path d={lid.path} fill="none" stroke={ink} strokeOpacity={0.13} strokeWidth={0.05} />
        <path d={lid.keel} fill="none" stroke={light} strokeOpacity={0.2} strokeWidth={0.022} strokeLinecap="round" />
      </g>
      <path d={lid.keel} fill="none" stroke={darken(lidFill, 0.45)} strokeOpacity={0.45} strokeWidth={0.005} />
      <path d={lid.path} fill="none" stroke={darken(lidFill, 0.5)} strokeWidth={0.0075} strokeOpacity={0.8} strokeLinejoin="round" />
    </>
  );
}

export const PitcherView = memo(function PitcherView({ plant, leaf, pitcher, appearance, clockKey, selected, uid, look = DEFAULT_LOOK, lod = 0 }: PitcherProps) {
  const clock = clockKey === SETTLED ? leaf.bornAt + SETTLED_AGE : clockKey;
  const c = chainPose(plant, leaf, clock);
  if (!c.matrix || !c.dev) return null;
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
  const green = depthTint(g.stemColor, vine.depth, look.haze);
  const woody = depthTint(mix(g.stemColor, '#6d5a41', 0.72), vine.depth, look.haze);
  const young = depthTint(mix(g.stemColor, g.leafYoungColor, 0.6), vine.depth, look.haze);
  const edge = selected ? ACCENT : darken(green, 0.4);
  const litFirst = lightDir(look).x >= 0;
  const firstBorn = segs[0].node.bornAt;
  const radii = segs.map((seg, si) => stemRadius(plant, vine, seg.node.bornAt, clock) * (si === segs.length - 1 ? 0.8 : 1));
  const r0 = stemRadius(plant, vine, firstBorn, clock) * (vine.kind === 'lateral' ? 0.9 : 1.12);
  const STEPS = 7;
  // One group per internode, so each can turn about its own joint when the stem bends (see render/bend).
  const parts = segs.map((seg, si) => {
    if (si < from || si >= to) return null;
    const isLast = si === segs.length - 1;
    const r = radii[si];
    const rPrev = si === 0 ? r0 : radii[si - 1];
    const pts: Vec[] = [];
    const w: number[] = [];
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS;
      pts.push(cubic(seg.p0, seg.c1, seg.c2, seg.p3, t));
      // a side shoot swells where it leaves its parent, like a branch collar
      const k = si === 0 && vine.kind === 'lateral' ? Math.max(0, 1 - t / 0.45) : 0;
      // nodes are slightly swollen: the stem thickens into each one and narrows again after it
      const knuckle = isLast ? 0 : 0.11 * Math.pow(t, 6);
      w.push((rPrev + (r - rPrev) * t) * (1 + 0.5 * k * k + knuckle + (si > 0 ? 0.11 * Math.pow(1 - t, 6) : 0)));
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
    const inset = (side: Vec[], f: number): string => polyPath(side.map((p, i) => ({ x: pts[i].x + (p.x - pts[i].x) * f, y: pts[i].y + (p.y - pts[i].y) * f })), false, f1);
    const wood = smoothstep(7, 42, clock - seg.node.bornAt) * (0.68 + 0.16 * ((hashOf(seg.node.id) % 100) / 100));
    // node: a slight collar where the leaf clasps the stem
    const n = fromAngle(seg.heading + Math.PI / 2, r * 1.12);
    const rTip = r;
    const age = clock - seg.node.bornAt;
    const sr = rngFor(plant.seed, seg.node.id, 'stem');
    // bark: short fissures along woody internodes
    let bark = '';
    if (wood > 0.3) {
      for (let i = 0; i < 4; i++) {
        const i0 = 1 + Math.floor(sr.next() * (pts.length - 3));
        const f = sr.spread() * 0.7;
        const at = (j: number): Vec => ({ x: pts[j].x + (a[j].x - pts[j].x) * f, y: pts[j].y + (a[j].y - pts[j].y) * f });
        const p0 = at(i0);
        const p1 = at(Math.min(pts.length - 1, i0 + 1 + Math.floor(sr.next() * 2)));
        bark += `M${f1(p0.x)} ${f1(p0.y)}L${f1(p1.x)} ${f1(p1.y)}`;
      }
    }
    // the scar a fallen leaf leaves behind
    const scarred = seg.node.leafId === null && age > 3;
    const sn = fromAngle(seg.heading + Math.PI / 2, r * 0.75);
    const st = fromAngle(seg.heading, r * 0.55);
    const scar = scarred ? `M${f1(seg.p3.x - sn.x)} ${f1(seg.p3.y - sn.y)}Q${f1(seg.p3.x - st.x)} ${f1(seg.p3.y - st.y)} ${f1(seg.p3.x + sn.x)} ${f1(seg.p3.y + sn.y)}` : '';
    // aerial roots: old nodes close to the soil send down a few wiry roots
    let roots = '';
    if (age > 34 && vine.kind !== 'lateral' && seg.p3.y < -6 && seg.p3.y > -150 && sr.next() < 0.75) {
      const grown = smoothstep(34, 60, age);
      const count = 1 + Math.floor(sr.next() * 2.5);
      for (let i = 0; i < count; i++) {
        const side = sr.next() < 0.5 ? -1 : 1;
        const drop = -seg.p3.y * grown;
        const out = side * (6 + sr.next() * 16);
        roots += `M${f1(seg.p3.x + side * r * 0.6)} ${f1(seg.p3.y)}c${f1(out * 0.9)} ${f1(drop * 0.25)} ${f1(out * (0.3 + sr.next()))} ${f1(drop * 0.7)} ${f1(out * (0.8 + sr.next() * 0.8))} ${f1(drop)}`;
      }
    }
    const cut = fromAngle(seg.heading + Math.PI / 2, rTip * 0.95);
    const tipLen = 9 + rTip * 3.2;
    const part = (
      <g key={seg.node.id} data-anim={`seg:${seg.node.id}`} clipPath={si === 0 && soilClip && vine.parentNodeId === null ? `url(#${soilClip})` : undefined}>
        {/* the fill carries a hairline of its own colour so neighbouring internodes never show a seam */}
        <path d={polyPath(outline, true, f1)} fill={green} stroke={green} strokeWidth={0.5} strokeLinejoin="round" />
        {wood > 0.04 && <path d={polyPath(outline, true, f1)} fill={woody} opacity={f2(wood)} />}
        {roots && <path d={roots} fill="none" stroke={depthTint('#8c6f52', vine.depth, look.haze)} strokeWidth={f1(Math.max(0.7, r * 0.28))} strokeLinecap="round" />}
        {selected || !fine ? (
          <path d={polyPath(a, false, f1) + polyPath(b, false, f1)} fill="none" stroke={edge} strokeWidth={selected ? 1.4 : 0.6} strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <>
            <path d={polyPath(lit, false, f1)} fill="none" stroke={edge} strokeOpacity={0.5} strokeWidth={0.4} strokeLinecap="round" strokeLinejoin="round" />
            <path d={polyPath(dim, false, f1)} fill="none" stroke={edge} strokeWidth={0.75} strokeLinecap="round" strokeLinejoin="round" />
          </>
        )}
        {fine && bark && <path d={bark} fill="none" stroke="#3d3222" strokeOpacity={f2(0.3 * wood)} strokeWidth={0.5} strokeLinecap="round" />}
        {scar && (
          <>
            <path d={scar} fill="none" stroke="#5b4a33" strokeOpacity={0.7} strokeWidth={f1(Math.max(0.8, r * 0.3))} strokeLinecap="round" />
            <path d={scar} fill="none" stroke="#d9c9a3" strokeOpacity={0.5} strokeWidth={0.4} strokeLinecap="round" transform="translate(0 0.6)" />
          </>
        )}
        <path d={inset(dim, 0.55)} fill="none" stroke="#1c2414" strokeOpacity={0.22} strokeWidth={f1(Math.max(0.8, r * 0.55))} />
        <path d={inset(lit, 0.4)} fill="none" stroke={lighten(green, 0.6)} strokeOpacity={0.34} strokeWidth={f1(Math.max(0.7, r * 0.3))} />
        <path d={`M${f1(seg.p3.x - n.x)} ${f1(seg.p3.y - n.y)}L${f1(seg.p3.x + n.x)} ${f1(seg.p3.y + n.y)}`} stroke={darken(green, 0.5)} strokeOpacity={0.35} strokeWidth={0.7} strokeLinecap="round" />
        {isLast && vine.pruned && segs.length === vine.nodeIds.length && (
          <path d={`M${f1(seg.p3.x - cut.x)} ${f1(seg.p3.y - cut.y)}L${f1(seg.p3.x + cut.x)} ${f1(seg.p3.y + cut.y)}`} stroke="#e6dcc0" strokeWidth={Math.max(1.4, rTip * 0.7)} strokeLinecap="round" />
        )}
        {isLast && (vine.active || segs.length < vine.nodeIds.length) && (
          // the growing tip: a furled spear of the next leaf
          <path
            d={ribbonPath(
              [0, 0.35, 0.7, 1].map((t) => add(seg.p3, fromAngle(seg.heading + 0.12 * t, tipLen * t))),
              [rTip, rTip * 0.95, rTip * 0.6, 0.15],
              f1,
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

export const PotView = memo(function PotView({ plant, uid, scene, look = DEFAULT_LOOK, mossy = 0 }: { plant: Plant; uid: string; scene: Plant['scene']; look?: Look; mossy?: number }) {
  const s = scene ?? plant.scene;
  const w = s.potWidth;
  const h = s.potHeight;
  const half = w / 2;
  const base = half * 0.74;
  const rimH = 14;
  const body = `M${-half + 4} ${rimH}L${-base} ${h - 5}Q${-base} ${h} ${-base + 6} ${h}L${base - 6} ${h}Q${base} ${h} ${base} ${h - 5}L${half - 4} ${rimH}Z`;
  const stand = s.groundY > h + 1;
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
  // with the years, moss creeps over the rim and algae stains the wall below it
  const creep: JSX.Element[] = [];
  const mr = rngFor(plant.seed, 'pot-moss');
  for (let i = 0; i < mossy * 9; i++) {
    const x = mr.spread() * (half - 4);
    const down = mr.next() * mr.next() * (5 + mossy * 7);
    creep.push(<ellipse key={i} cx={f1(x)} cy={f1(1 + down)} rx={f1(2.4 + mr.next() * 3.6)} ry={f1(1.4 + mr.next() * 1.8)} fill={['#7d9450', '#93a660', '#6d8647', '#a3ad6c'][i % 4]} opacity={f2(0.75 - down * 0.02)} />);
  }
  let stains = '';
  for (let i = 0; i < mossy * 3; i++) {
    const x = mr.spread() * (half - 10);
    stains += `M${f1(x)} ${rimH}q${f1(mr.spread() * 3)} ${f1(8 + mr.next() * 14)} ${f1(mr.spread() * 4)} ${f1(16 + mr.next() * 26)}`;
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
      {s.supports.map((sup) => (
        <g key={sup.id} data-support={sup.id} style={{ cursor: 'ew-resize' }}>
          {supportRails(sup).map((rail, i) => {
            // legs reach the surface the pot stands on (the rails themselves start at the soil line)
            const feet = rail.map((q, j) => ((j === 0 || j === rail.length - 1) && Math.abs(q.y) < 0.5 ? { x: q.x, y: s.groundY } : q));
            const d = polyPath(feet, false, f1);
            return (
              <g key={i}>
                <path d={d} fill="none" stroke="#000" strokeOpacity={0} strokeWidth={16} />
                <path d={d} fill="none" stroke="#7d6a48" strokeWidth={sup.kind === 'stake' ? 5.4 : 4.4} strokeLinecap="round" strokeLinejoin="round" />
                <path d={d} fill="none" stroke="#b09a6e" strokeWidth={sup.kind === 'stake' ? 4 : 3} strokeLinecap="round" strokeLinejoin="round" />
                <path d={d} fill="none" stroke="#e2d4ac" strokeWidth={1.1} strokeLinecap="round" strokeLinejoin="round" opacity={0.75} transform={`translate(${fromLeft ? -1 : 1} 0)`} />
              </g>
            );
          })}
        </g>
      ))}
      <ellipse cx={0} cy={s.groundY + 2} rx={stand ? w * 0.6 : w * 0.82} ry={stand ? 8 : 10} fill={`url(#${uid}-gs)`} />
      {stand && (
        <g>
          <path d={`M${-base * 0.5} ${h}L${-base * 0.62} ${s.groundY}L${base * 0.62} ${s.groundY}L${base * 0.5} ${h}Z`} fill={`url(#${uid}-pot)`} stroke="#5f4030" strokeWidth={0.6} />
          <path d={`M${-base * 0.5} ${h}L${-base * 0.62} ${s.groundY}L${base * 0.62} ${s.groundY}L${base * 0.5} ${h}Z`} fill="#efe6d2" opacity={0.62} />
          <rect x={-base * 1.25} y={h - 1} width={base * 2.5} height={7} rx={2} fill="#d6cfbd" stroke="#8d8573" strokeWidth={0.6} />
          <rect x={-base * 0.9} y={s.groundY - 6} width={base * 1.8} height={7} rx={2} fill="#bfb7a3" stroke="#8d8573" strokeWidth={0.6} />
        </g>
      )}
      <path d={body} fill={`url(#${uid}-pot)`} />
      <g clipPath={`url(#${uid}-potc)`}>
        <path d={`M${-half} ${h * 0.56}H${half}M${-half} ${h * 0.6}H${half}`} stroke="#5f4030" strokeOpacity={0.16} strokeWidth={0.8} />
        <path d={body} fill={`url(#${uid}-potv)`} />
      </g>
      <path d={body} fill="none" stroke="#5f4030" strokeWidth={0.8} strokeLinejoin="round" />
      {!stand && (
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
      {stains && <path d={stains} fill="none" stroke="#6f8a4c" strokeOpacity={0.22} strokeWidth={3.2} strokeLinecap="round" />}
      {creep}
    </g>
  );
});
