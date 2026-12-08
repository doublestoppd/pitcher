import { resolvePitcherAsset } from '../engine/assets';
import { PATTERNS } from '../engine/genome';
import { matureLeaf } from '../engine/leafShape';
import { PITCHER_FAMILIES } from '../engine/pitcherShape';
import { THEME_NAMES, applyTheme } from '../engine/themes';
import type { PatternType, Pitcher, PitcherAppearance, Plant } from '../engine/types';
import { Row, Slider } from './controls';

interface Props {
  plant: Plant;
  selectedId: string | null;
  kind: string | null;
  onChange: () => void;
  onFocus: (p: Pitcher) => void;
}

const deg = (r: number): string => `${((r * 180) / Math.PI).toFixed(1)}°`;
const n1 = (x: number): string => x.toFixed(1);
const xy = (p: { x: number; y: number }): string => `${p.x.toFixed(1)}, ${p.y.toFixed(1)}`;

function Table({ rows }: { rows: Array<[string, string | number | null]> }) {
  return (
    <table className="props">
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k}>
            <th>{k}</th>
            <td>{v === null ? '—' : v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Inspector({ plant, selectedId, kind, onChange, onFocus }: Props) {
  if (!selectedId || !kind) return <p className="empty">Click a leaf, vine, tendril or pitcher to inspect it.</p>;
  const age = (born: number): string => `${Math.max(0, plant.clock - born).toFixed(1)} plastochrons`;

  if (kind === 'leaf' && plant.leaves[selectedId]) {
    const l = plant.leaves[selectedId];
    const m = matureLeaf(l);
    return (
      <Table
        rows={[
          ['ID', l.id],
          ['Organ', 'Leaf'],
          ['Parent', l.nodeId],
          ['Age', age(l.bornAt)],
          ['Stage', `${l.stage} (${(l.growth * 100).toFixed(0)}%)`],
          ['Life', !plant.ageing ? 'ageing is off' : plant.clock - l.bornAt >= l.lifespan ? 'dying back (unless its pitcher is kept)' : `${(l.lifespan - (plant.clock - l.bornAt)).toFixed(0)} plastochrons left`],
          ['Position', xy(l.base)],
          ['Rotation', deg(l.angle)],
          ['Depth', l.depth.toFixed(2)],
          ['Dimensions', `${n1(l.length)} × ${n1(l.width)}`],
          ['Asset', l.assetId],
          ['Tip anchor', xy(m.tip)],
          ['Azimuth', deg(l.azimuth)],
          ['Foreshortening', `${l.lengthFactor.toFixed(2)} (faces ${l.faceNear.toFixed(2)} / ${l.faceFar.toFixed(2)})`],
          ['Bend', deg(l.bend)],
          ['Tendril', l.tendrilId],
        ]}
      />
    );
  }
  if (kind === 'tendril' && plant.tendrils[selectedId]) {
    const t = plant.tendrils[selectedId];
    const leaf = plant.leaves[t.leafId];
    return (
      <Table
        rows={[
          ['ID', t.id],
          ['Organ', 'Tendril'],
          ['Parent', t.leafId],
          ['Age', age(t.bornAt)],
          ['Stage', t.extension >= 1 ? 'extended' : `extending (${(t.extension * 100).toFixed(0)}%)`],
          ['Position', xy(matureLeaf(leaf).tip)],
          ['Rest offset', xy(t.restOffset)],
          ['Depth', t.depth.toFixed(2)],
          ['Dimensions', `${n1(Math.hypot(t.restOffset.x, t.restOffset.y))} chord`],
          ['Handles', `${t.h0.toFixed(2)} / ${t.h1.toFixed(2)}, sag ${t.sag.toFixed(2)}`],
          ['Coil', t.coil ? `r ${n1(t.coil.radius)} @ ${t.coil.t.toFixed(2)}` : 'none'],
          ['Pitcher', t.pitcherId ?? 'none (deferred or sterile)'],
          ['Holds a support', t.grip ? `yes, at ${xy(t.grip)}` : 'no'],
        ]}
      />
    );
  }
  if (kind === 'flower' && plant.flowers[selectedId]) {
    const f = plant.flowers[selectedId];
    const a = plant.clock - f.bornAt;
    return (
      <Table
        rows={[
          ['ID', f.id],
          ['Organ', `Flower spike (${f.sex})`],
          ['Parent', f.nodeId],
          ['Age', `${age(f.bornAt)} of ${n1(f.lifespan)}`],
          ['Stage', a < 5 ? 'lengthening' : a < 15 ? 'opening' : a < f.lifespan - 9 ? 'in flower' : 'going over'],
          ['Dimensions', `${n1(f.length)} long, ${f.count} flowers`],
          ['Depth', f.depth.toFixed(2)],
        ]}
      />
    );
  }
  if (kind === 'vine' && plant.vines[selectedId]) {
    const v = plant.vines[selectedId];
    return (
      <Table
        rows={[
          ['ID', v.id],
          ['Organ', `Vine (${v.kind})`],
          ['Parent', v.parentNodeId ?? v.parentVineId],
          ['Age', age(v.bornAt)],
          ['Stage', v.active ? 'growing' : 'dormant'],
          ['Position', xy(v.origin)],
          ['Rotation', deg(v.heading0)],
          ['Depth', v.depth.toFixed(2)],
          ['Dimensions', `${v.nodeIds.length} nodes`],
          ['Thickness scale', v.thicknessScale.toFixed(2)],
          ['Ontogeny offset', v.ontogenyOffset],
          ['Phyllotaxis phase', deg(v.phase)],
        ]}
      />
    );
  }
  if (kind === 'pitcher' && plant.pitchers[selectedId]) {
    const p = plant.pitchers[selectedId];
    const asset = resolvePitcherAsset(p);
    const set = (patch: Partial<PitcherAppearance>): void => {
      p.appearance = { ...p.appearance, ...patch };
      p.theme = null;
      onChange();
    };
    return (
      <>
        <Table
          rows={[
            ['ID', p.id],
            ['Organ', `Pitcher (${p.morph})`],
            ['Parent', p.tendrilId],
            ['Age', age(p.bornAt)],
            ['Stage', `${p.stage} (${(p.dev * 100).toFixed(0)}%)`],
            ['Position', xy(p.attach)],
            ['Rotation', deg(p.tilt)],
            ['Depth', p.depth.toFixed(2)],
            ['Dimensions', `${n1(p.size * asset.bbox.w)} × ${n1(p.size * asset.bbox.h)}`],
            ['Asset', `${p.assetId} — ${PITCHER_FAMILIES[p.shape.family].label}`],
            [
              'Ornaments',
              [p.shape.teeth > 0 && 'teeth', p.shape.fangs > 0 && 'fangs', p.shape.hairs > 0 && 'bristles', p.shape.rimWave > 0 && 'ruffled rim', p.shape.neck > 0 && 'long neck', `${p.shape.lidShape} lid`].filter(Boolean).join(', '),
            ],
            ['Facing', p.facing > 0 ? 'right' : 'left'],
            ['Girth / hook', `${p.shape.widthScale.toFixed(2)} / ${deg(p.shape.hookAngle)}`],
            ['Theme', p.theme ?? 'Natural / custom'],
            ['Life', !plant.ageing ? 'ageing is off' : p.kept ? 'kept — never ages' : plant.clock - p.bornAt >= p.lifespan ? 'dying back' : `${Math.max(0, p.lifespan - (plant.clock - p.bornAt)).toFixed(0)} plastochrons left`],
          ]}
        />
        <label className="toggle">
          <input
            type="checkbox"
            checked={!!p.kept}
            onChange={(e) => {
              p.kept = e.target.checked;
              onChange();
            }}
          />
          <span>Keep this pitcher (it and its leaf never age)</span>
        </label>
        <h4>Customise this pitcher</h4>
        <div className="themes">
          {THEME_NAMES.map((name) => (
            <button
              key={name}
              className={(p.theme ?? 'Natural') === name ? 'active' : ''}
              onClick={() => {
                applyTheme(p, name);
                onChange();
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="colors">
          {(['body', 'secondary', 'rim', 'lid'] as const).map((k) => (
            <label key={k}>
              <input type="color" value={p.appearance[k]} onChange={(e) => set({ [k]: e.target.value })} />
              <span>{k === 'secondary' ? 'Secondary' : k[0].toUpperCase() + k.slice(1)}</span>
            </label>
          ))}
        </div>
        <label className="slider">
          <span className="slider-label">Pattern</span>
          <select value={p.appearance.pattern} onChange={(e) => set({ pattern: e.target.value as PatternType })}>
            {PATTERNS.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <Slider label="Pattern density" min={0} max={1} step={0.01} value={p.appearance.patternDensity} onChange={(v) => set({ patternDensity: v })} />
        <Row>
          <button onClick={() => onFocus(p)}>Focus camera</button>
          <button
            onClick={() => {
              applyTheme(p, 'Natural');
              onChange();
            }}
          >
            Revert to natural
          </button>
        </Row>
      </>
    );
  }
  return <p className="empty">That organ no longer exists.</p>;
}
