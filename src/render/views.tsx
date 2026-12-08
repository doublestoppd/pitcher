import { memo } from 'react';
import { getAsset } from '../engine/assets';
import { darken, depthTint, lighten, mix } from '../engine/color';
import { add, cubic, f1, f2, fromAngle, matToSvg, polyPath, ribbonOutline, ribbonPath, rotate, smoothstep } from '../engine/geometry';

import { chainPose, stemRadius, vineSegmentsAt } from '../engine/pose';
import { supportRails } from '../engine/supports';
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
/** Age at which a settled organ is drawn: fully developed, long before any ageing starts. */
const SETTLED_AGE = 14;
const fadeOut = (decline: number): number | undefined => (decline > 0.82 ? Math.max(0, 1 - (decline - 0.82) / 0.18) : undefined);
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
}

export const LeafView = memo(function LeafView({ plant, leaf, clockKey, selected, look = DEFAULT_LOOK, lod = 0 }: LeafProps) {
  const clock = clockKey === SETTLED ? leaf.bornAt + SETTLED_AGE : clockKey;
  const c = chainPose(plant, leaf, clock);
  const colors = leafColors(plant.genome, leaf, clock - leaf.bornAt, look, c.leafDecline);
  const art = buildLeafArt(c.leafGeom, leaf, colors, c.tendrilWidths ? c.tendrilWidths[0] : 0.3);
  const ld = lightDir(look);
  const reach = (4.1 + 2.2 * leaf.depth) * Math.min(1.6, 0.4 + look.shadow * 0.6);
  const off = rotate({ x: ld.x * reach, y: ld.y * reach }, -c.leafRot);
  const sw = 0.45 + 0.1 * leaf.depth;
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
      </g>
    );
  }
  return (
    <g data-oid={leaf.id} data-kind="leaf" data-anim={`leaf:${leaf.id}`} transform={leafTransform(c.base, c.leafRot)} opacity={fadeOut(c.leafDecline)}>
      {leaf.depth > -0.5 && look.shadow > 0 && <path d={art.outline} fill={SHADOW} opacity={f2(Math.min(0.3, 0.1 * look.shadow))} transform={`translate(${f1(off.x)} ${f1(off.y)})`} />}
      <path d={art.far} fill={colors.far} />
      <path d={art.near} fill={colors.near} />
      {art.sheen && <path d={art.sheen} fill="none" stroke={colors.sheen} strokeOpacity={0.13} strokeWidth={f1(art.sheenWidth)} strokeLinecap="round" />}
      <path d={art.veins} fill="none" stroke={colors.vein} strokeOpacity={0.26} strokeWidth={0.4} />
      <path d={art.sideVeins} fill="none" stroke={colors.sheen} strokeOpacity={0.2} strokeWidth={0.35} />
      <path d={art.outline} fill="none" stroke={selected ? ACCENT : colors.stroke} strokeOpacity={selected ? 1 : 0.7} strokeWidth={selected ? 1.4 : sw} strokeLinejoin="round" />
      <path d={art.midrib} fill={colors.midrib} />
    </g>
  );
});

/* ---------------------------------------------------------------- tendril */

export const TendrilView = memo(function TendrilView({ plant, leaf, clockKey, selected, look = DEFAULT_LOOK }: LeafProps) {
  const clock = clockKey === SETTLED ? leaf.bornAt + SETTLED_AGE : clockKey;
  const c = chainPose(plant, leaf, clock);
  if (!c.tendril) return null;
  const col = leafColors(plant.genome, leaf, clock - leaf.bornAt, look, Math.max(c.leafDecline, c.pitcherDecline * 0.8)).midrib;
  return (
    <path
      data-oid={c.tendril.id}
      data-kind="tendril"
      data-anim={`tendril:${leaf.id}`}
      d={tendrilPath(c)}
      opacity={fadeOut(c.leafDecline)}
      fill={col}
      stroke={selected ? ACCENT : darken(col, 0.3)}
      strokeWidth={selected ? 1.2 : 0.3}
      strokeLinejoin="round"
    />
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
  return (
    <>
      <defs>
        <linearGradient id={`${gid}-b`} gradientUnits="userSpaceOnUse" x1="0" y1={f2(art.bottom)} x2="0" y2={f2(art.top)}>
          <stop offset="0" stopColor={pal.bodyLow} />
          <stop offset="0.3" stopColor={pal.body} />
          <stop offset="0.75" stopColor={pal.body} />
          <stop offset="1" stopColor={pal.bodyHigh} />
        </linearGradient>
        {flushed && (
          <linearGradient id={`${gid}-f`} gradientUnits="userSpaceOnUse" x1="0" y1={f2(art.bottom)} x2="0" y2={f2(art.top)}>
            <stop offset="0.3" stopColor={pal.secondary} stopOpacity="0" />
            <stop offset="1" stopColor={pal.secondary} stopOpacity={f2(0.45 + appearance.patternDensity * 0.5)} />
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
      {art.wings && <path d={art.wings} fill={pal.wing} stroke={pal.stroke} strokeWidth={0.004} strokeOpacity={0.6} />}
      {art.fringe && <path d={art.fringe} fill="none" stroke={pal.stroke} strokeWidth={0.004} strokeOpacity={0.55} strokeLinecap="round" />}
      <path d={art.outline} fill={`url(#${gid}-b)`} />
      <g clipPath={`url(#${gid}-c)`}>
        {flushed && <path d={art.outline} fill={`url(#${gid}-f)`} />}
        {art.patternFill && <path d={art.patternFill} fill={pal.secondary} opacity={patternOpacity} />}
        {art.patternStroke && (
          <path d={art.patternStroke} fill="none" stroke={pal.secondary} strokeWidth={art.patternStrokeWidth} strokeLinecap="round" opacity={patternOpacity} />
        )}
        <path d={art.veins} fill="none" stroke={ink} strokeOpacity={0.075} strokeWidth={0.004} />
        {art.ridges && <path d={art.ridges} fill="none" stroke={ink} strokeOpacity={0.16} strokeWidth={0.007} />}
        {/* form shading: neutral darks hugging the silhouette, so any colour keeps its volume */}
        <path d={art.outline} fill="none" stroke={ink} strokeOpacity={0.1} strokeWidth={0.16} strokeLinejoin="round" />
        <path d={art.outline} fill="none" stroke={ink} strokeOpacity={0.12} strokeWidth={0.075} strokeLinejoin="round" />
        {art.hip && (
          <>
            <path d={art.hip} fill="none" stroke={ink} strokeOpacity={0.16} strokeWidth={0.008} strokeLinecap="round" />
            <path d={art.hip} fill="none" stroke={light} strokeOpacity={0.14} strokeWidth={0.008} strokeLinecap="round" transform="translate(0 0.01)" />
          </>
        )}
        <path d={art.highlight[hi]} fill="none" stroke={light} strokeOpacity={0.17} strokeWidth={0.06} strokeLinecap="round" />
        <path d={art.highlightFine[hi]} fill="none" stroke={light} strokeOpacity={0.22} strokeWidth={0.018} strokeLinecap="round" />
      </g>
      <path d={art.outline} fill="none" stroke={selected ? ACCENT : pal.stroke} strokeOpacity={selected ? 1 : 0.75} strokeWidth={selected ? 0.02 : 0.0085} strokeLinejoin="round" />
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
      <path d={art.rimShine} fill="none" stroke={light} strokeOpacity={0.34} strokeWidth={0.008} strokeLinecap="round" />
      <path d={lid.spur} fill="none" stroke={pal.stroke} strokeWidth={0.008} strokeLinecap="round" />
      <path d={lid.path} fill={lidFill} />
      <g clipPath={`url(#${gid}-l)`}>
        <path d={lid.specks} fill={pal.secondary} opacity={0.3 + 0.25 * (1 - youth)} />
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
}

export const VineView = memo(function VineView({ plant, vine, clock, selected, look = DEFAULT_LOOK }: VineProps) {
  const segs = vineSegmentsAt(plant, vine, clock);
  if (!segs.length) return null;
  const g = plant.genome;
  const green = depthTint(g.stemColor, vine.depth, look.haze);
  const woody = depthTint(mix(g.stemColor, '#6d5a41', 0.72), vine.depth, look.haze);
  const pts: Vec[] = [];
  const widths: number[] = [];
  const overlays: JSX.Element[] = [];
  let marks = '';
  const firstBorn = segs[0].node.bornAt;
  let rPrev = stemRadius(plant, vine, firstBorn, clock) * (vine.kind === 'lateral' ? 0.9 : 1.12);
  const STEPS = 7;
  segs.forEach((seg, si) => {
    const isLast = si === segs.length - 1;
    const r = stemRadius(plant, vine, seg.node.bornAt, clock) * (isLast ? 0.8 : 1);
    const segPts: Vec[] = [];
    const segW: number[] = [];
    for (let i = si === 0 ? 0 : 1; i <= STEPS; i++) {
      const t = i / STEPS;
      const p = cubic(seg.p0, seg.c1, seg.c2, seg.p3, t);
      const w = rPrev + (r - rPrev) * t;
      pts.push(p);
      widths.push(w);
    }
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS;
      segPts.push(cubic(seg.p0, seg.c1, seg.c2, seg.p3, t));
      segW.push((rPrev + (r - rPrev) * t) * 0.98);
    }
    const wood = smoothstep(7, 42, clock - seg.node.bornAt) * 0.8;
    if (wood > 0.04) overlays.push(<path key={seg.node.id} d={ribbonPath(segPts, segW, f1)} fill={woody} opacity={f2(wood)} />);
    // node: a slight collar where the leaf clasps the stem
    const n = fromAngle(seg.heading + Math.PI / 2, r * 1.12);
    marks += `M${f1(seg.p3.x - n.x)} ${f1(seg.p3.y - n.y)}L${f1(seg.p3.x + n.x)} ${f1(seg.p3.y + n.y)}`;
    rPrev = r;
  });
  const last = { pos: segs[segs.length - 1].p3, heading: segs[segs.length - 1].heading };
  const rTip = widths[widths.length - 1];
  // the growing tip: a furled spear of the next leaf
  const cut = fromAngle(last.heading + Math.PI / 2, rTip * 0.95);
  const tipLen = 9 + rTip * 3.2;
  const tipPts = [0, 0.35, 0.7, 1].map((t) => add(last.pos, fromAngle(last.heading + 0.12 * t, tipLen * t)));
  const tipPath = ribbonPath(tipPts, [rTip, rTip * 0.95, rTip * 0.6, 0.15], f1);
  const outline = ribbonOutline(pts, widths);
  const lit = lightDir(look).x >= 0 ? outline.slice(0, pts.length) : outline.slice(pts.length).reverse();
  const highlight = polyPath(lit.map((p, i) => ({ x: pts[i].x + (p.x - pts[i].x) * 0.4, y: pts[i].y + (p.y - pts[i].y) * 0.4 })), false, f1);
  const young = depthTint(mix(g.stemColor, g.leafYoungColor, 0.6), vine.depth, look.haze);
  return (
    <g data-oid={vine.id} data-kind="vine" data-anim={`vine:${vine.id}`}>
      <path d={polyPath(outline, true, f1)} fill={green} stroke={selected ? ACCENT : darken(green, 0.4)} strokeWidth={selected ? 1.4 : 0.5} strokeLinejoin="round" />
      {overlays}
      <path d={highlight} fill="none" stroke={lighten(green, 0.5)} strokeOpacity={0.28} strokeWidth={0.7} strokeLinecap="round" />
      <path d={marks} fill="none" stroke={darken(green, 0.5)} strokeOpacity={0.35} strokeWidth={0.7} strokeLinecap="round" />
      {vine.pruned && segs.length === vine.nodeIds.length && (
        <path d={`M${f1(last.pos.x - cut.x)} ${f1(last.pos.y - cut.y)}L${f1(last.pos.x + cut.x)} ${f1(last.pos.y + cut.y)}`} stroke="#e6dcc0" strokeWidth={Math.max(1.4, rTip * 0.7)} strokeLinecap="round" />
      )}
      {(vine.active || segs.length < vine.nodeIds.length) && <path d={tipPath} fill={young} stroke={darken(young, 0.35)} strokeWidth={0.4} strokeLinejoin="round" />}
    </g>
  );
});

/* -------------------------------------------------------------------- pot */

export const PotView = memo(function PotView({ plant, uid, scene }: { plant: Plant; uid: string; scene: Plant['scene'] }) {
  const s = scene ?? plant.scene;
  const w = s.potWidth;
  const h = s.potHeight;
  const half = w / 2;
  const base = half * 0.74;
  const rimH = 13;
  const body = `M${-half + 4} ${rimH}L${-base} ${h - 5}Q${-base} ${h} ${-base + 6} ${h}L${base - 6} ${h}Q${base} ${h} ${base} ${h - 5}L${half - 4} ${rimH}Z`;
  const stand = s.groundY > h + 1;
  return (
    <g data-kind="pot">
      <defs>
        <linearGradient id={`${uid}-pot`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#a8765a" />
          <stop offset="0.35" stopColor="#bd8b6c" />
          <stop offset="1" stopColor="#8f6048" />
        </linearGradient>
        <radialGradient id={`${uid}-gs`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#3a3326" stopOpacity="0.26" />
          <stop offset="1" stopColor="#3a3326" stopOpacity="0" />
        </radialGradient>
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
                <path d={d} fill="none" stroke="#a8946c" strokeWidth={sup.kind === 'stake' ? 4.6 : 3.6} strokeLinecap="round" strokeLinejoin="round" />
                <path d={d} fill="none" stroke="#d6c7a0" strokeWidth={1.2} strokeLinecap="round" strokeLinejoin="round" opacity={0.8} transform="translate(-1 0)" />
              </g>
            );
          })}
        </g>
      ))}
      <ellipse cx={0} cy={s.groundY + 2} rx={stand ? w * 0.62 : w * 0.95} ry={stand ? 9 : 13} fill={`url(#${uid}-gs)`} />
      {stand && (
        <g>
          <path d={`M${-base * 0.5} ${h}L${-base * 0.62} ${s.groundY}L${base * 0.62} ${s.groundY}L${base * 0.5} ${h}Z`} fill="#c9c1ae" stroke="#9c9482" strokeWidth={0.6} />
          <rect x={-base * 1.25} y={h - 1} width={base * 2.5} height={7} rx={2} fill="#d6cfbd" stroke="#9c9482" strokeWidth={0.6} />
          <rect x={-base * 0.9} y={s.groundY - 6} width={base * 1.8} height={7} rx={2} fill="#bfb7a3" stroke="#9c9482" strokeWidth={0.6} />
        </g>
      )}
      <path d={body} fill={`url(#${uid}-pot)`} stroke="#6f4a38" strokeWidth={0.7} />
      <path d={`M${-half + 9} ${rimH + 4}L${-base + 5} ${h - 8}`} stroke="#e4bfa2" strokeWidth={3} strokeOpacity={0.3} strokeLinecap="round" />
      <rect x={-half} y={0} width={w} height={rimH} rx={3.5} fill={`url(#${uid}-pot)`} stroke="#6f4a38" strokeWidth={0.7} />
      <rect x={-half + 2} y={1.5} width={w - 4} height={2.6} rx={1.3} fill="#e9c9ae" opacity={0.35} />
      <path d={`M${-half + 5} 1.5Q0 -9 ${half - 5} 1.5Z`} fill="#4b4033" />
      <path d={`M${-half + 14} 0Q${-half * 0.3} -7 ${half * 0.2} -3`} fill="none" stroke="#6f7f4d" strokeWidth={2.2} strokeOpacity={0.55} strokeLinecap="round" />
    </g>
  );
});
