global.__BRUNO_BENCHMARK__ = false;

global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// jsdom doesn't provide these on `window` the way browsers do.
const { TextEncoder, TextDecoder } = require('util');
global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder;

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: jest.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn()
  }))
});

jest.mock('nanoid', () => {
  return {
    nanoid: () => {}
  };
});

jest.mock('strip-json-comments', () => {
  return {
    stripJsonComments: (str) => str
  };
});

// jsdom 下 `platform` 探测不到 OS，`utils/common/path.js` 会在 `platform.os.family` 上抛
// `Cannot read properties of null (reading 'toLowerCase')`。
jest.mock('platform', () => ({
  os: { family: 'Darwin', platform: () => 'darwin', version: '14.0.0', architecture: 64 },
  name: 'node',
  version: 'test',
  description: 'mocked platform for jest',
  default: { os: { family: 'Darwin', platform: () => 'darwin' } }
}));

// 应用默认语言是中文（src/i18n/index.js 的 lng: 'zh'），但大量用例断言英文原文，
// 因此测试环境统一切回英文。
const i18n = require('./src/i18n').default;
if (i18n && typeof i18n.changeLanguage === 'function') {
  i18n.changeLanguage('en');
}
