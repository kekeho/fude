import 'katex/dist/katex.min.css'
import 'pseudocode/build/pseudocode.min.css'
import './ui/themes.css'
import './ui/style.css'
import { createRoot } from 'react-dom/client'
import { getLang } from './i18n'
import { getBackend } from './platform/backend'
import { settings } from './settings'
import { App } from './ui/App'
import { fitScreen } from './platform/screen'

settings.start()
fitScreen()
const backend = await getBackend()
void backend.setLanguage(getLang())
createRoot(document.getElementById('root')!).render(<App backend={backend} />)
