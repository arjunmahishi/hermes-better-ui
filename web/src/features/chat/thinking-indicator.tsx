// Pure SVG + CSS 3-body orbital loading indicator (Trisolaris Tri-Axis, Comet Tail).
// Each orbit uses S(1, 0.38) * R(t) * T(9.5, 0) * R(-t) * S(1, 2.6316) so the sun stays
// circular and locked to its fading wake with zero phase drift.
const ORBITS = [
  { cls: 'orbit-1', angle: -18, halo: 3.1, core: 1.65, w: [0.8, 1.0, 1.2, 1.45], o: [0.09, 0.16, 0.26, 0.46] },
  { cls: 'orbit-2', angle: 42, halo: 2.8, core: 1.45, w: [0.75, 0.95, 1.15, 1.35], o: [0.08, 0.15, 0.24, 0.42] },
  { cls: 'orbit-3', angle: 102, halo: 2.5, core: 1.25, w: [0.7, 0.9, 1.05, 1.25], o: [0.07, 0.14, 0.22, 0.38] },
] as const

// 100°, 68°, 38°, 16° clockwise arcs on r=9.5 ending at (9.5, 0).
const TAIL_ARCS = [
  'M -1.650,-9.356 A 9.5,9.5 0 0 1 9.5,0',
  'M 3.559,-8.808 A 9.5,9.5 0 0 1 9.5,0',
  'M 7.486,-5.849 A 9.5,9.5 0 0 1 9.5,0',
  'M 9.132,-2.619 A 9.5,9.5 0 0 1 9.5,0',
] as const

export function ThinkingIndicator({ label = 'Thinking' }: { label?: string }) {
  return (
    <div className="inline-flex items-center gap-2.5 text-foreground" role="status" aria-label={label} data-role="thinking">
      <svg className="thinking-orbits size-6 shrink-0 overflow-visible text-primary" viewBox="-12 -12 24 24" aria-hidden="true">
        {ORBITS.map((orbit) => (
          <g key={orbit.cls} className={orbit.cls} transform={`rotate(${orbit.angle}) scale(1, 0.38)`}>
            <g className="orbit-rot">
              {TAIL_ARCS.map((d, i) => (
                <path key={i} className="orbit-tail" d={d} strokeWidth={orbit.w[i]} opacity={orbit.o[i]} />
              ))}
              <g transform="translate(9.5, 0)">
                <g className="orbit-unrot">
                  <g transform="scale(1, 2.6316)">
                    <g className="orbit-depth">
                      <circle r={orbit.halo} fill="currentColor" opacity={0.15} />
                      <circle r={orbit.core} fill="currentColor" />
                    </g>
                  </g>
                </g>
              </g>
            </g>
          </g>
        ))}
      </svg>
      <span className="thinking-shimmer text-xs tracking-tight">{label}</span>
    </div>
  )
}
