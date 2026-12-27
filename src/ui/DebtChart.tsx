import { useEffect, useRef, useState } from 'react';
import { rand, randShort } from '../lib/money.ts';

export interface ChartPart {
  name: string;
  /** Which of the three validated colours: overdraft, loans, car. */
  colour: 's1' | 's2' | 's3';
  amount: number;
}
export interface ChartColumn {
  key: string;
  /** Under the axis. */
  label: string;
  /** On top of the details. */
  title: string;
  /** Bottom to top. */
  parts: ChartPart[];
}

const HEIGHT = 236;
const TOP = 30;
const BOTTOM = 26;
const LEFT = 46;

function stepFor(max: number): number {
  for (const s of [1000, 2000, 2500, 5000, 10_000, 20_000, 25_000, 50_000, 100_000, 200_000, 250_000, 500_000]) if (max / s <= 4.2) return s;
  return 1_000_000;
}

/** What is still owed after each payday, stepping down to nothing. */
export function DebtChart({ columns, goalAfter, goalLabel }: { columns: ChartColumn[]; goalAfter: number | null; goalLabel: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(335);
  const [on, setOn] = useState<number | null>(null);
  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.round(entry.contentRect.width))));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  const totals = columns.map((c) => c.parts.reduce((sum, p) => sum + p.amount, 0));
  const step = stepFor(Math.max(...totals, 1));
  const top = Math.ceil(Math.max(...totals, 1) / step) * step;
  const plot = HEIGHT - TOP - BOTTOM;
  const y = (n: number) => TOP + plot * (1 - n / top);
  const band = (width - LEFT) / columns.length;
  const bar = Math.min(24, Math.max(6, band - 4));
  const every = Math.ceil(30 / band);
  const goalX = goalAfter === null ? null : LEFT + band * (goalAfter + 1);

  return (
    <div className="chart" ref={box} onPointerLeave={() => setOn(null)}>
      <svg height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="group" aria-label="What is still owed after each payday">
        {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step).map((n) => (
          <g key={n}>
            <line x1={LEFT} x2={width} y1={y(n)} y2={y(n)} className={n === 0 ? 'base' : 'grid'} />
            <text x={LEFT - 8} y={y(n) + 4} textAnchor="end">{randShort(n)}</text>
          </g>
        ))}
        {goalX !== null && (
          <g>
            <line x1={goalX} x2={goalX} y1={TOP - 8} y2={HEIGHT - BOTTOM} stroke="var(--ink)" strokeDasharray="4 4" />
            <text className="goal" x={goalX - 6} y={TOP - 14} textAnchor="end">{goalLabel}</text>
          </g>
        )}
        {columns.map((c, i) => {
          const middle = LEFT + band * (i + 0.5);
          const parts = c.parts.filter((p) => p.amount > 0);
          let floor = 0;
          return (
            <g
              key={c.key}
              className={on === i ? 'column on' : 'column'}
              tabIndex={0}
              role="img"
              aria-label={`${c.title}: ${totals[i] > 0 ? parts.map((p) => `${p.name} ${rand(p.amount)}`).join(', ') : 'nothing owed'}`}
              onPointerEnter={() => setOn(i)}
              onPointerDown={() => setOn(i)}
              onFocus={() => setOn(i)}
              onBlur={() => setOn(null)}
            >
              <rect className="hit" x={middle - band / 2} width={band} y={TOP - 6} height={plot + 6} />
              {parts.map((p, k) => {
                const last = k === parts.length - 1;
                const bottom = y(floor);
                floor += p.amount;
                // A thin gap keeps neighbouring colours apart.
                const height = Math.max(1, bottom - y(floor) - (last ? 0 : 2));
                const upper = bottom - height;
                const round = last ? Math.min(4, height) : 0;
                const x = middle - bar / 2;
                return (
                  <path
                    key={p.name}
                    fill={`var(--${p.colour})`}
                    d={`M${x} ${bottom}V${upper + round}Q${x} ${upper} ${x + round} ${upper}H${x + bar - round}Q${x + bar} ${upper} ${x + bar} ${upper + round}V${bottom}Z`}
                  />
                );
              })}
              {(i === 0 || totals[i] === 0) && <text className="goal" x={middle} y={y(totals[i]) - 7} textAnchor="middle">{randShort(totals[i])}</text>}
              {i % every === 0 && <text x={middle} y={HEIGHT - 7} textAnchor="middle">{c.label}</text>}
            </g>
          );
        })}
      </svg>
      {on !== null && (
        <div className="tip" style={{ left: Math.min(Math.max(0, LEFT + band * (on + 0.5) - 92), width - 186), width: 184 }}>
          <b>{columns[on].title}</b>
          {[...columns[on].parts].reverse().filter((p) => p.amount > 0).map((p) => (
            <div key={p.name}><span><i style={{ background: `var(--${p.colour})` }} />{p.name}</span><b className="num">{rand(p.amount)}</b></div>
          ))}
          <div><span>Still owed</span><b className="num">{rand(totals[on])}</b></div>
        </div>
      )}
    </div>
  );
}
