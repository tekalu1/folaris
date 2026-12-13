import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import enUi from './locales/en/ui.json'
import enReferences from './locales/en/references.json'

const LANGUAGES = ['en'] as const
export type Language = (typeof LANGUAGES)[number]
const FALLBACK: Language = 'en'
export function currentLanguage(): Language {
  return 'en'
}

void i18next.use(initReactI18next).init({
  resources: {
    en: { ui: enUi, references: enReferences },
  },
  lng: currentLanguage(),
  fallbackLng: FALLBACK,
  supportedLngs: [...LANGUAGES],
  ns: ['ui', 'references'],
  defaultNS: 'ui',
  returnNull: false,
  returnEmptyString: false,
  interpolation: {
    escapeValue: false,
  },
})

if (globalThis.document?.documentElement) {
  document.documentElement.lang = currentLanguage()
}

function applyTitle() {
  if (globalThis.document) document.title = i18next.t('appTitle')
}
applyTitle()
i18next.on('languageChanged', applyTitle)
