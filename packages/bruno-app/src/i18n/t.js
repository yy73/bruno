import i18n from './index';

// 便捷翻译函数：可在任意模块（含非组件/常量表）中直接调用。
// 例：import { t as __t } from 'i18n/t';  __t('Params')
export const t = (key, options) => i18n.t(key, options);

export default t;
