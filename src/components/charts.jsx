import { useState } from 'react'
import { TrendingUp, TrendingDown, Minus } from 'lucide-react'

const fmtWeek = (d) => d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })

// Маленькая линия тренда для плитки
export function Sparkline({ values, color = 'var(--s1)' }) {
  if (!values?.length) return null
  const w = 96, h = 28, max = Math.max(1, ...values)
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * w},${h - 2 - (v / max) * (h - 4)}`).join(' ')
  return (
    <svg className="spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

// Плитка с главной цифрой
export function Kpi({ icon, label, value, sub, deltaPct, spark, color, onClick }) {
  const D = deltaPct > 0 ? TrendingUp : deltaPct < 0 ? TrendingDown : Minus
  return (
    <div className={`kpi${onClick ? ' clickable' : ''}`} onClick={onClick}>
      <div className="kpi-top">
        <span className="kpi-icon" style={{ background: color ? `color-mix(in srgb, ${color} 16%, transparent)` : undefined }}>{icon}</span>
        <span className="kpi-label">{label}</span>
      </div>
      <div className="kpi-row">
        <div className="kpi-num">{value}</div>
        {spark && <Sparkline values={spark} color={color} />}
      </div>
      <div className="kpi-sub">
        {deltaPct != null && (
          <span className={`delta ${deltaPct > 0 ? 'up' : deltaPct < 0 ? 'down' : ''}`}><D size={12} /> {deltaPct > 0 ? '+' : ''}{deltaPct}%</span>
        )}
        <span>{sub}</span>
      </div>
    </div>
  )
}

// Столбцы по неделям: две серии рядом (создано / закрыто) или одна
export function WeekBars({ data, series, height = 180 }) {
  const [hover, setHover] = useState(null)
  const max = Math.max(1, ...data.flatMap((d) => series.map((s) => d[s.key])))
  const ticks = niceTicks(max)
  const top = ticks[ticks.length - 1]
  return (
    <div className="wchart">
      <div className="legend">
        {series.length > 1 && series.map((s) => (
          <span key={s.key}><i style={{ background: s.color }} /> {s.label}</span>
        ))}
      </div>
      <div className="wchart-body" style={{ height }}>
        <div className="wchart-grid">
          {ticks.slice().reverse().map((t) => (
            <div key={t} className="gline" style={{ bottom: `${(t / top) * 100}%` }}><span>{t}</span></div>
          ))}
        </div>
        <div className="wchart-cols">
          {data.map((d, i) => (
            <div key={i} className={`wcol${hover === i ? ' hl' : ''}`} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <div className="wbars">
                {series.map((s) => (
                  <div key={s.key} className="wbar" style={{ height: `${(d[s.key] / top) * 100}%`, background: s.color }} />
                ))}
              </div>
              {hover === i && (
                <div className="wtip">
                  <b>Неделя с {fmtWeek(d.start)}</b>
                  {series.map((s) => (
                    <div key={s.key}><i style={{ background: s.color }} /> {s.label}: <b>{d[s.key]}</b></div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="wchart-x">
        {data.map((d, i) => (
          <span key={i}>{i % 2 === data.length % 2 ? '' : fmtWeek(d.start)}</span>
        ))}
      </div>
    </div>
  )
}

function niceTicks(max) {
  const step = Math.pow(10, Math.floor(Math.log10(max)))
  const s = [1, 2, 5, 10].map((m) => m * step).find((x) => max / x <= 4) || step * 10
  const out = []
  for (let v = 0; v <= max + s - 1e-9; v += s) out.push(Math.round(v))
  if (out.length < 2) out.push(s)
  return out
}

// Горизонтальные полосы с подписями
export function BarList({ data, color = 'var(--s1)', empty = 'Нет данных за период', format = (v) => v }) {
  const max = Math.max(1, ...data.map((d) => d.value))
  if (!data.length) return <div className="faint small">{empty}</div>
  return (
    <div>
      {data.map((d) => (
        <div key={d.label} className="bar-row" title={`${d.label}: ${format(d.value)}`}>
          <div className="bar-label">{d.label}</div>
          <div className="bar-track"><div className={`bar ${d.cls || ''}`} style={{ width: `${(d.value / max) * 100}%`, ...(d.cls ? {} : { background: d.color || color }) }} /></div>
          <div className="bar-num">{format(d.value)}</div>
        </div>
      ))}
    </div>
  )
}
