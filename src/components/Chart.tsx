"use client";
import { useMemo } from "react";

type Series = { name?: string; values: (number | null)[] };
type Spec = { type: "bar" | "line" | "pie" | "heatmap"; title?: string; unit?: string; labels?: string[]; series?: Series[]; rows?: string[]; cols?: string[]; values?: number[][] };

const COLORS = ["#4f46e5", "#f59e0b", "#10b981", "#ef4444", "#06b6d4", "#a855f7", "#84cc16", "#f97316"];
const fmt = (n: number) => Math.abs(n) >= 1e9 ? `${+(n / 1e9).toFixed(2)}B` : Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : Math.abs(n) >= 1e4 ? `${+(n / 1e3).toFixed(1)}K` : `${+n.toFixed(2)}`;
const nums = (a: unknown): number[] => Array.isArray(a) ? a.map(Number).filter(Number.isFinite) : [];
/** Keeps position: null (a missing period) stays null instead of being drawn as 0. */
const cells = (a: unknown): (number | null)[] => Array.isArray(a) ? a.map(v => (v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))) : [];

/** Parses the JSON an agent writes inside a ```chart block. Returns null while it is incomplete or invalid. */
export function parseChart(source: string): Spec | null {
  try {
    const s = JSON.parse(source) as Spec;
    if (!["bar", "line", "pie", "heatmap"].includes(s.type)) return null;
    if (s.type === "heatmap") return Array.isArray(s.values) && s.values.length && Array.isArray(s.rows) && Array.isArray(s.cols) ? s : null;
    const ok = Array.isArray(s.labels) && Array.isArray(s.series) && s.series.length && s.series.every(x => Array.isArray(x.values) && x.values.length === s.labels!.length);
    return ok ? s : null;
  } catch { return null; }
}

export function Chart({ source }: { source: string }) {
  const spec = useMemo(() => parseChart(source), [source]);
  if (!spec) return <div className="chart-box chart-pending">Drawing chart…</div>;
  const W = 560, H = 280, L = 52, R = 14, T = 16, B = 44;
  const u = spec.unit ? ` ${spec.unit}` : "";
  const frame = (body: React.ReactNode, legend?: string[]) => (
    <figure className="chart-box">
      {spec.title && <figcaption>{spec.title}</figcaption>}
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={spec.title || `${spec.type} chart`}>{body}</svg>
      {legend && legend.length > 1 && <div className="chart-legend">{legend.map((n, i) => <span key={i}><i style={{ background: COLORS[i % COLORS.length] }} />{n}</span>)}</div>}
    </figure>
  );

  if (spec.type === "pie") {
    const vals = cells(spec.series![0].values).map(v => Math.max(0, v ?? 0)); const total = vals.reduce((a, b) => a + b, 0) || 1;
    let a0 = -Math.PI / 2; const cx = 150, cy = 140, r = 104;
    const slices = vals.map((v, i) => {
      const a1 = a0 + (v / total) * Math.PI * 2; const large = a1 - a0 > Math.PI ? 1 : 0;
      const d = vals.length === 1 ? `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0`
        : `M ${cx} ${cy} L ${cx + r * Math.cos(a0)} ${cy + r * Math.sin(a0)} A ${r} ${r} 0 ${large} 1 ${cx + r * Math.cos(a1)} ${cy + r * Math.sin(a1)} Z`;
      a0 = a1; return <path key={i} d={d} fill={COLORS[i % COLORS.length]} stroke="#fff" strokeWidth={2}><title>{`${spec.labels![i]}: ${fmt(v)}${u} (${((v / total) * 100).toFixed(1)}%)`}</title></path>;
    });
    return frame(<>{slices}{spec.labels!.map((l, i) => (
      <g key={i} transform={`translate(290 ${30 + i * 22})`}><rect width={12} height={12} rx={2} fill={COLORS[i % COLORS.length]} /><text x={18} y={11} fontSize={12} fill="currentColor">{l.slice(0, 26)} · {((vals[i] / total) * 100).toFixed(1)}%</text></g>))}</>);
  }

  if (spec.type === "heatmap") {
    const rows = spec.rows!, cols = spec.cols!, v = spec.values!;
    const flat = v.flat().map(Number).filter(Number.isFinite); const lo = Math.min(...flat), hi = Math.max(...flat);
    const cw = Math.min(70, (W - 110) / cols.length), ch = Math.min(34, (H - 60) / rows.length);
    const color = (n: number) => { const t = hi === lo ? 0.5 : (n - lo) / (hi - lo); return `hsl(${(1 - t) * 120} 70% ${58 - t * 8}%)`; };
    return frame(<>
      {cols.map((c, j) => <text key={j} x={100 + j * cw + cw / 2} y={20} fontSize={11} textAnchor="middle" fill="currentColor">{c.slice(0, 9)}</text>)}
      {rows.map((rw, i) => <g key={i}><text x={94} y={36 + i * ch + ch / 2 + 4} fontSize={11} textAnchor="end" fill="currentColor">{rw.slice(0, 14)}</text>
        {cols.map((_, j) => { const n = Number(v[i]?.[j]); return <g key={j}><rect x={100 + j * cw} y={30 + i * ch} width={cw - 2} height={ch - 2} rx={3} fill={Number.isFinite(n) ? color(n) : "#ddd"}><title>{`${rw} / ${cols[j]}: ${Number.isFinite(n) ? fmt(n) + u : "n/a"}`}</title></rect>
          <text x={100 + j * cw + cw / 2 - 1} y={30 + i * ch + ch / 2 + 3} fontSize={10} textAnchor="middle" fill="#111">{Number.isFinite(n) ? fmt(n) : ""}</text></g>; })}</g>)}
      <text x={100} y={H - 8} fontSize={10} fill="currentColor">Low {fmt(lo)} → High {fmt(hi)} (green = low, red = high)</text></>);
  }

  const series = spec.series!.map(s => ({ name: s.name || "", values: cells(s.values) }));
  const all = series.flatMap(s => s.values).filter((v): v is number => v !== null); const max = Math.max(0, ...all), min = Math.min(0, ...all); const span = max - min || 1;
  const n = spec.labels!.length; const pw = W - L - R, ph = H - T - B;
  const y = (v: number) => T + ph - ((v - min) / span) * ph;
  const ticks = [0, 1, 2, 3, 4].map(i => min + (span * i) / 4);
  const grid = <>{ticks.map((t, i) => <g key={i}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="currentColor" opacity={0.12} /><text x={L - 6} y={y(t) + 4} fontSize={10} textAnchor="end" fill="currentColor">{fmt(t)}</text></g>)}
    {spec.labels!.map((l, i) => { const x = spec.type === "bar" ? L + (pw / n) * (i + 0.5) : L + (n === 1 ? pw / 2 : (pw / (n - 1)) * i); return <text key={i} x={x} y={H - 24} fontSize={10} textAnchor="middle" fill="currentColor">{l.slice(0, 10)}</text>; })}</>;
  if (spec.type === "bar") {
    const gw = pw / n, bw = Math.min(40, (gw * 0.7) / series.length);
    return frame(<>{grid}{series.map((s, si) => s.values.map((v, i) => v === null ? null : <rect key={`${si}-${i}`} x={L + gw * i + (gw - bw * series.length) / 2 + bw * si} y={Math.min(y(v), y(0))} width={bw - 2} height={Math.abs(y(v) - y(0))} rx={2} fill={COLORS[si % COLORS.length]}><title>{`${s.name ? s.name + " · " : ""}${spec.labels![i]}: ${fmt(v)}${u}`}</title></rect>))}</>, series.map(s => s.name));
  }
  return frame(<>{grid}{series.map((s, si) => {
    // A missing value (null) leaves a gap in the line instead of dropping to zero.
    const pts = s.values.map((v, i) => v === null ? null : [L + (n === 1 ? pw / 2 : (pw / (n - 1)) * i), y(v)] as const);
    const runs: (readonly [number, number])[][] = []; let cur: (readonly [number, number])[] = [];
    for (const p of pts) { if (p) cur.push(p); else if (cur.length) { runs.push(cur); cur = []; } }
    if (cur.length) runs.push(cur);
    return <g key={si}>{runs.map((r, k) => <polyline key={k} fill="none" stroke={COLORS[si % COLORS.length]} strokeWidth={2.5} points={r.map(p => p.join(",")).join(" ")} />)}
      {pts.map((p, i) => p && <circle key={i} cx={p[0]} cy={p[1]} r={3.5} fill={COLORS[si % COLORS.length]}><title>{`${s.name ? s.name + " · " : ""}${spec.labels![i]}: ${fmt(s.values[i] as number)}${u}`}</title></circle>)}</g>;
  })}</>, series.map(s => s.name));
}
