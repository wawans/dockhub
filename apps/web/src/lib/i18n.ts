import { en } from '@/locales/en/common';
import { id } from '@/locales/id/common';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

const LOCALE_KEY = 'dockhub-locale';

function getInitialLocale(): 'en' | 'id' {
  try {
    const saved = localStorage.getItem(LOCALE_KEY);
    if (saved === 'en' || saved === 'id') return saved;
  } catch {
    // Ignore storage read errors.
  }
  return 'en';
}

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    id: { translation: id },
  },
  lng: getInitialLocale(),
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false,
  },
});

export function setAppLocale(locale: 'en' | 'id'): void {
  void i18n.changeLanguage(locale);
  try {
    localStorage.setItem(LOCALE_KEY, locale);
  } catch {
    // Ignore storage write errors.
  }
}

export default i18n;
