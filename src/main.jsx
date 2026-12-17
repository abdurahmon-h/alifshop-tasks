import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { applyTheme } from './theme.js'
import './styles.css'
import './glass.css'

applyTheme()
createRoot(document.getElementById('root')).render(<App />)
