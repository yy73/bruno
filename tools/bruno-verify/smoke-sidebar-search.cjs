#!/usr/bin/env node
/**
 * 无头冒烟：侧栏搜索同时支持「请求名称」与「接口路径」，且多词为 AND。
 *
 * 用法：
 *   NODE_PATH=<repo>/node_modules node tools/bruno-verify/smoke-sidebar-search.cjs \
 *     [--app <.../Bruno.app>] [--keep]
 *
 * 退出码 0 = 通过；1 = 失败（打印 FAIL 原因）。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const repoRoot = path.resolve(__dirname, '../..');
const loadPlaywright = () => require(path.join(repoRoot, 'node_modules/playwright'));

function parseArgs(argv) {
  const out = { keep: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--app') out.app = argv[++i];
    else if (a === '--keep') out.keep = true;
  }
  return out;
}

const bruRequest = (name, url, seq) => `meta {
  name: ${name}
  type: http
  seq: ${seq}
}

get {
  url: ${url}
  body: none
  auth: none
}
`;

// 三条请求：名称互不包含，路径各自不同，用于区分「按名称」与「按路径」命中。
const REQUESTS = [
  { name: '故障工单趋势 (GET)', url: '{{baseUrl}}/flow/report/v2/faultOrderTrend', seq: 1 },
  { name: '综告单列表', url: '{{baseUrl}}/flow/report/v2/complaintOrderList', seq: 2 },
  { name: '健康检查', url: '{{baseUrl}}/actuator/health', seq: 3 }
];

const buildCollection = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-search-coll-'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'bruno.json'), JSON.stringify({ version: '1', name: 'searchsmoke', type: 'collection' }, null, 2));
  fs.writeFileSync(
    path.join(dir, 'collection.bru'),
    'vars:pre-request {\n  baseUrl: http://localhost:8080\n}\n'
  );
  REQUESTS.forEach((r) => fs.writeFileSync(path.join(dir, `${r.name}.bru`), bruRequest(r.name, r.url, r.seq)));
  return dir;
};

(async () => {
  const args = parseArgs(process.argv);
  const appPath = args.app || path.join(repoRoot, 'packages/bruno-electron/out/mac-arm64/Bruno.app');
  const executablePath = appPath.endsWith('.app') ? path.join(appPath, 'Contents/MacOS/Bruno') : appPath;
  const collection = buildCollection();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-search-ud-'));
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-search-home-'));
  const results = [];
  const pageErrors = [];
  const pw = loadPlaywright();
  const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.HOME = fakeHome;
  env.CFFIXED_USER_HOME = fakeHome;
  env.DISABLE_SAMPLE_COLLECTION_IMPORT = 'true';

  let failed = false;
  const check = (name, ok, detail = '') => {
    results.push({ name, ok, detail });
    if (!ok) failed = true;
    console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`);
  };

  const app = await pw._electron.launch({ executablePath, args: ['--no-sandbox', `--user-data-dir=${userDataDir}`], env });
  try {
    log('app launched');
    const page = await app.firstWindow();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.waitForLoadState('domcontentloaded').catch(() => {});

    let rendered = false;
    for (let i = 0; i < 60; i++) {
      rendered = await page
        .evaluate(() => Boolean(document.body && document.body.innerText && document.body.innerText.trim().length > 50))
        .catch(() => false);
      if (rendered) break;
      await page.waitForTimeout(1000);
    }
    if (!rendered) throw new Error('界面在 60s 内没有渲染出内容');
    log('UI rendered');
    await page.waitForTimeout(2500);
    page.setDefaultTimeout(15000);

    // 打开临时集合
    await app.evaluate(async ({ dialog }, p) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
    }, collection);
    await page.getByText('概览', { exact: true }).first().click().catch(() => {});
    await page.waitForTimeout(800);
    await page.locator('button', { hasText: '打开集合' }).first().click().catch(() => {});
    await page.waitForTimeout(4500);
    log('collection opened');

    const chevron = page.locator('[data-testid="collection-chevron"]');
    if (await chevron.count()) {
      await chevron.first().click().catch(() => {});
      await page.waitForTimeout(2000);
    }

    const rows = page.locator('[data-testid="sidebar-collection-item-row"]');
    if (!(await rows.count())) throw new Error('侧栏没有出现请求行（打开集合失败）');

    const rowByName = (name) => rows.filter({ hasText: name });
    const visibleNames = async () => {
      const n = await rows.count();
      const out = [];
      for (let i = 0; i < n; i++) {
        const t = (await rows.nth(i).innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        if (t) out.push(t);
      }
      return out;
    };

    // 搜索框：点标题栏搜索按钮打开
    await page.getByTitle('搜索请求').first().click().catch(async () => {
      await page.getByTitle('Search requests').first().click();
    });
    await page.waitForTimeout(600);
    const searchInput = page.getByTestId('sidebar-search-input');
    await searchInput.waitFor({ state: 'visible', timeout: 15000 });
    log('search box opened');

    const placeholder = await searchInput.getAttribute('placeholder');
    check('搜索框占位符已提示「名称或路径」', /名称或路径|name or URL/i.test(placeholder || ''), placeholder || '(空)');

    const search = async (text) => {
      await searchInput.fill(text);
      await page.waitForTimeout(900); // 等待 300ms 防抖 + 渲染
      return visibleNames();
    };

    // ① 按名称
    let names = await search('故障工单趋势');
    check(
      '① 按名称搜索命中',
      names.some((n) => n.includes('故障工单趋势 (GET)')) && !names.some((n) => n.includes('综告单列表')),
      names.join(' | ') || '(空)'
    );

    // ② 按接口路径
    names = await search('/flow/report/v2/faultOrderTrend');
    check(
      '② 按接口路径搜索命中',
      names.some((n) => n.includes('故障工单趋势 (GET)')) && !names.some((n) => n.includes('健康检查')),
      names.join(' | ') || '(空)'
    );

    // ③ 大小写不敏感
    names = await search('FAULTORDERTREND');
    check(
      '③ 路径匹配大小写不敏感',
      names.some((n) => n.includes('故障工单趋势 (GET)')) && !names.some((n) => n.includes('综告单列表')),
      names.join(' | ') || '(空)'
    );

    // ④ 名称 + 路径 多词 AND
    names = await search('故障工单 /flow/report');
    check(
      '④ 名称+路径 多词 AND 命中',
      names.some((n) => n.includes('故障工单趋势 (GET)')) && !names.some((n) => n.includes('综告单列表')),
      names.join(' | ') || '(空)'
    );

    // ⑤ 多词 AND 反例：名称命中但路径不命中 → 不显示
    names = await search('故障工单 /actuator/health');
    check('⑤ 多词 AND 反例不显示', names.length === 0, names.join(' | ') || '(空)');

    // ⑥ 无命中
    names = await search('/no/such/path');
    check('⑥ 无命中时列表为空', names.length === 0, names.join(' | ') || '(空)');

    // ⑦ 清空恢复全部
    names = await search('');
    check(
      '⑦ 清空搜索后恢复全部请求',
      names.length >= REQUESTS.length,
      `${names.length} 行`
    );

    // ⑧ 共享路径前缀能命中两条
    names = await search('/flow/report/v2');
    check(
      '⑧ 路径前缀可命中同前缀的多条请求',
      names.some((n) => n.includes('故障工单趋势 (GET)')) && names.some((n) => n.includes('综告单列表')),
      names.join(' | ') || '(空)'
    );

    check('页面无 JS 报错', pageErrors.length === 0, pageErrors.slice(0, 3).join(' ; '));

    log('done');
  } catch (err) {
    failed = true;
    console.error('FAIL:', err.message);
  } finally {
    if (!args.keep) {
      await app.close().catch(() => {});
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(fakeHome, { recursive: true, force: true });
      fs.rmSync(collection, { recursive: true, force: true });
    }
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${failed ? '❌ FAILED' : '✅ PASS'} — ${passed}/${results.length}`);
  process.exit(failed ? 1 : 0);
})();
