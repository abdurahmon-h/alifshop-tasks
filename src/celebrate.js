// Небольшой праздник, когда задача завершена
const COLORS = ['#5b5bd6', '#a855f7', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#257de0']
export function celebrate() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const box = document.createElement('div')
  box.className = 'confetti'
  for (let i = 0; i < 70; i++) {
    const p = document.createElement('i')
    p.style.left = Math.random() * 100 + 'vw'
    p.style.background = COLORS[i % COLORS.length]
    p.style.setProperty('--x', (Math.random() * 200 - 100).toFixed(0) + 'px')
    p.style.setProperty('--r', (Math.random() * 720 - 360).toFixed(0) + 'deg')
    p.style.animationDelay = (Math.random() * 0.35).toFixed(2) + 's'
    p.style.animationDuration = (1.2 + Math.random() * 0.9).toFixed(2) + 's'
    box.appendChild(p)
  }
  document.body.appendChild(box)
  setTimeout(() => box.remove(), 2600)
}
