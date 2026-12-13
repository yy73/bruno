import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import translationEn from './translation/en.json';
import translationZh from './translation/zh.json';

const resources = {
  en: {
    translation: translationEn
  },
  zh: {
    translation: translationZh
  }
};

i18n
  .use(initReactI18next) // passes i18n down to react-i18next
  .init({
    resources,
    lng: 'zh', // 默认中文；如需切回英文可改为 'en'
    fallbackLng: 'en',

    ns: 'translation', // Use translation as the default Namespace that will be loaded by default

    // 词典 key 直接使用英文原文（含标点、空格），因此关闭 key/ns 分隔符解析
    keySeparator: false,
    nsSeparator: false,

    interpolation: {
      escapeValue: false // react already safes from xss
    }
  });

export default i18n;
