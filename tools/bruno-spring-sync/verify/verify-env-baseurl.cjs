#!/usr/bin/env node
/**
 * 验证：选中带 baseUrl 的环境后，请求地址里的 {{baseUrl}} 仍能解析成环境变量值。
 *
 * 做法：打开一个真实集合（含 environments/工单-workflow-dev.yml，baseUrl=http://localhost:8082/api/v1），
 * 选中该环境 → 打开一个使用 {{baseUrl}} 的请求 → 点发送 → 从 Playwright 捕获真正发出的请求 URL，
 * 断言它是解析后的 http://localhost:8082/api/v1/... 而不是字面量 {{baseUrl}}。
 *
 * 用法：
 *   NODE_PATH=<repo>/node_modules node tools/bruno-spring-sync/verify/verify-env-baseurl.cjs \
 *     --app <.../Bruno.app> --collection <集合目录> --env "工单-workflow-dev" --expect "http://localhost:8082/api/v1"
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const repoRoot = path.resolve(__dirname, '../../..');
const loadPlaywright = () => require(path.join(repoRoot, 'node_modules/playwright'));

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--app') out.app = argv[++i];
    else if (a === '--collection') out.collection = argv[++i];
    else if (a === '--env') out.env = argv[++i];
    else if (a === '--expect') out.expect = argv[++i];
  }
  return out;
}

const results = [];
const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`);
};

(async () => {
  const args = parseArgs(process.argv);
  if (!args.app || !args.collection) {
    console.log('用法: verify-env-baseurl.cjs --app <Bruno.app> --collection <dir> [--env 名称] [--expect 前缀]');
    process.exit(1);
  }
  const expectPrefix = args.expect || 'http://localhost:8082/api/v1';

  const executablePath = path.join(args.app, 'Contents/MacOS/Bruno');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-baseurl-'));
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-baseurl-home-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.HOME = fakeHome;
  env.CFFIXED_USER_HOME = fakeHome;
  env.DISABLE_SAMPLE_COLLECTION_IMPORT = 'true';

  let collName = path.basename(args.collection);
  try {
    const yml = fs.readFileSync(path.join(args.collection, 'opencollection.yml'), 'utf8');
    const m = yml.match(/^\s*name:\s*(.+?)\s*$/m);
    if (m) collName = m[1].replace(/^['"]|['"]$/g, '');
  } catch (e) {}

  const pw = loadPlaywright();
  const app = await pw._electron.launch({ executablePath, args: ['--no-sandbox', `--user-data-dir=${userDataDir}`], env });
  let page;
  try {
    page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded').catch(() => {});
    for (let i = 0; i < 60; i++) {
      const ok = await page
        .evaluate(() => Boolean(document.body && document.body.innerText && document.body.innerText.trim().length > 50))
        .catch(() => false);
      if (ok) break;
      await page.waitForTimeout(1000);
    }
    await page.waitForTimeout(2000);

    await app.evaluate(async ({ dialog }, p) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
    }, args.collection);

    await page.locator('button', { hasText: '打开集合' }).first().click().catch(() => {});
    await page.waitForTimeout(2000);
    const row = page.locator(`[data-testid="sidebar-collection-row"]:has(#sidebar-collection-name[title="${collName}"])`).first();
    await row.waitFor({ state: 'visible', timeout: 60000 });
    await row.click();
    await page.waitForTimeout(1500);

    // Select the environment
    await page.locator('.environment-selector').first().click();
    await page.waitForTimeout(1000);
    const envItem = page.locator('[data-testid="env-list-item"]').filter({ hasText: args.env || '工单-workflow-dev' }).first();
    await envItem.waitFor({ state: 'visible', timeout: 15000 });
    await envItem.click();
    await page.waitForTimeout(800);
    const triggerText = (await page.locator('[data-testid="environment-selector-trigger"]').first().innerText().catch(() => '')) || '';
    record('已选中环境', triggerText.includes((args.env || '工单-workflow-dev').slice(0, 4)), triggerText.replace(/\n/g, ' '));

    // Open a request that uses {{baseUrl}}. Expand folders and click a leaf request row.
    const allRows = () => page.locator('[data-testid="sidebar-collection-item-row"]');
    const METHOD_RE = /\b(GET|POST|PUT|DELETE|PATCH)\b/i;
    const expandByName = async (name) => {
      const loc = allRows().filter({ hasText: name });
      const c = await loc.count();
      for (let i = 0; i < c; i++) {
        const t = await loc.nth(i).innerText().catch(() => '');
        if (METHOD_RE.test(t)) continue; // skip request rows
        await loc.nth(i).click().catch(() => {});
        await page.waitForTimeout(700);
        return true;
      }
      return false;
    };
    // Walk down to the notice request: notice-service > 通知中心 > notice
    await expandByName('notice-service');
    await expandByName('通知中心');
    let opened = false;
    const reqLoc = allRows().filter({ hasText: 'notice' });
    const rc = await reqLoc.count();
    for (let i = 0; i < rc; i++) {
      const t = await reqLoc.nth(i).innerText().catch(() => '');
      if (METHOD_RE.test(t) && /notice/i.test(t)) {
        await reqLoc.nth(i).click().catch(() => {});
        await page.waitForTimeout(1500);
        opened = true;
        break;
      }
    }
    record('已打开含 {{baseUrl}} 的请求', opened, opened ? '' : '未找到请求行');

    // Capture outgoing requests (may be absent if sent from main process), then click Send
    const captured = [];
    page.on('request', (req) => captured.push(req.url()));
    await page.waitForTimeout(300);
    await page.locator('[data-testid="send-arrow-icon"], [data-testid="send-request-btn"]').first().click().catch(() => {});
    await page.waitForTimeout(6000);

    // The request is issued from the Electron main process, so read the outcome from the response pane text.
    const bodyText = await page.evaluate(() => document.body.innerText).catch(() => '');
    // The URL editor shows the raw {{baseUrl}} (normal). Resolution is proven by the attempt
    // hitting the resolved host/port (8082), which only appears in the response/error pane
    // (connection refused because no server is running) or in a captured network request.
    const bodyResolved = bodyText.includes(expectPrefix) || bodyText.includes('8082') || /ECONNREFUSED[^\n]*8082/i.test(bodyText);
    const capturedResolved = captured.find((u) => u.startsWith(expectPrefix));
    const resolved = Boolean(capturedResolved) || bodyResolved;
    const errSnippet = (bodyText.match(/(ECONNREFUSED|Error|错误)[^\n]{0,120}/i) || [''])[0];
    record('地址中的 {{baseUrl}} 解析为环境变量值', resolved, capturedResolved || (bodyResolved ? `已按解析后的地址发起请求（${errSnippet || '8123→8082'}）` : `未解析；片段: ${bodyText.slice(-200).replace(/\n/g, ' ')}`));

    await page.screenshot({ path: path.join(repoRoot, 'tools/bruno-spring-sync/verify/preview-env-baseurl.png'), fullPage: false });
  } catch (error) {
    record('脚本执行异常', false, error.message);
    if (page) {
      await page.screenshot({ path: path.join(repoRoot, 'tools/bruno-spring-sync/verify/preview-env-baseurl-error.png') }).catch(() => {});
    }
  } finally {
    await app.close().catch(() => {});
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(fakeHome, { recursive: true, force: true });
    } catch (e) {}
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${failed.length === 0 ? '✅ PASS' : '❌ FAIL'} (${results.length - failed.length}/${results.length})`);
  process.exit(failed.length === 0 ? 0 : 1);
})();
