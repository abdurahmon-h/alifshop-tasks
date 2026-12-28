import { useState } from 'react'
import { BookOpen, Download, PlayCircle, RotateCcw } from 'lucide-react'
import { useApp } from '../store.js'
import { GUIDE } from '../lib/help.js'
import { resetHints } from '../components/Help.jsx'

// «Как пользоваться»: инструкция по ролям, повтор тура, возврат подсказок, PDF
export default function Help({ onTour }) {
  const { me, botLevel, toast } = useApp()
  const [all, setAll] = useState(false)
  const list = GUIDE.filter((g) => (g.bot ? botLevel : all || g.roles.includes(me.role)))
  return (
    <div className="page">
      <h1>Как пользоваться</h1>
      <p className="page-sub">Короткая инструкция по shop.tasks. Подсказки вверху каждого раздела можно закрыть крестиком и вернуть здесь.</p>
      <div className="row wrap" style={{ marginBottom: 18 }}>
        <button className="btn primary" onClick={onTour}><PlayCircle size={16} /> Пройти тур по сайту</button>
        <button className="btn" onClick={() => (resetHints(), toast('Подсказки снова показываются'))}><RotateCcw size={16} /> Вернуть подсказки</button>
        <a className="btn" href="/shop-tasks-instrukciya.pdf" target="_blank" rel="noreferrer"><Download size={16} /> Инструкция PDF</a>
        {me.role === 'manager' && (
          <label className="row small muted" style={{ gap: 6 }}>
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> показать разделы для всех ролей
          </label>
        )}
      </div>
      <div className="help-grid">
        {list.map((g) => (
          <section key={g.id} className="card help-card">
            <h3><BookOpen size={16} /> {g.title}</h3>
            <ol>
              {g.items.map((t, i) => <li key={i}>{t}</li>)}
            </ol>
          </section>
        ))}
      </div>
    </div>
  )
}
