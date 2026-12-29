import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { applyTheme } from './theme.js'
import './styles.css'
import './glass.css'
import './warm.css'
import './notes.css'
import './leads.css'
import './skins.css'
import './skins2.css'
import './skins3.css'

applyTheme()
createRoot(document.getElementById('root')).render(<App />)
