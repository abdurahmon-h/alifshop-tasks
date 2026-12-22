// Небольшой праздник, когда задача завершена. Эффект можно сменить наградой: звездопад или салют
const COLORS = ['#5b5bd6', '#a855f7', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#257de0']
let effect = null
export const setCelebrateEffect = (e) => { effect = e || null }

export function celebrate(kind = effect) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const box = document.createElement('div')
  box.className = 'confetti'
  if (kind === 'fireworks') fireworks(box)
  else for (let i = 0; i < 70; i++) {
    const p = document.createElement('i')
    p.style.left = Math.random() * 100 + 'vw'
    if (kind === 'stars') {
      p.className = 'star'
      p.textContent = '★'
      p.style.color = ['#ffd23f', '#ffe98a', '#ffb800', '#fff3c4'][i % 4]
      p.style.fontSize = (12 + Math.random() * 16).toFixed(0) + 'px'
    } else p.style.background = COLORS[i % COLORS.length]
    p.style.setProperty('--x', (Math.random() * 200 - 100).toFixed(0) + 'px')
    p.style.setProperty('--r', (Math.random() * 720 - 360).toFixed(0) + 'deg')
    p.style.animationDelay = (Math.random() * 0.35).toFixed(2) + 's'
    p.style.animationDuration = (1.2 + Math.random() * 0.9).toFixed(2) + 's'
    box.appendChild(p)
  }
  document.body.appendChild(box)
  setTimeout(() => box.remove(), 2800)
}

// Салют: 4 вспышки, искры разлетаются по кругу
function fireworks(box) {
  for (let b = 0; b < 4; b++) {
    const cx = 15 + Math.random() * 70, cy = 15 + Math.random() * 40
    const col = COLORS[(b * 2) % COLORS.length]
    for (let i = 0; i < 28; i++) {
      const p = document.createElement('i')
      p.className = 'spark'
      const a = (i / 28) * Math.PI * 2, d = 90 + Math.random() * 60
      p.style.left = cx + 'vw'
      p.style.top = cy + 'vh'
      p.style.background = col
      p.style.boxShadow = `0 0 6px ${col}`
      p.style.setProperty('--dx', (Math.cos(a) * d).toFixed(0) + 'px')
      p.style.setProperty('--dy', (Math.sin(a) * d).toFixed(0) + 'px')
      p.style.animationDelay = (b * 0.35).toFixed(2) + 's'
      box.appendChild(p)
    }
  }
}
