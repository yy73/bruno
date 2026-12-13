#!/usr/bin/env node
/**
 * 截图右上角「环境选择器」下拉的树形展示，用于人工核对。
 *   NODE_PATH=<repo>/node_modules node tools/bruno-spring-sync/verify/shot-env.cjs \
 *     --app <.../Bruno.app> --collection <集合目录> --out <截图路径>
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
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--settings') out.settings = true;
  }
  return out;
}

(async () => {
  const args = parseArgs(process.argv);
  if (!args.app || !args.collection || !args.out) {
    console.log('用法: shot-env.cjs --app <Bruno.app> --collection <dir> --out <png>');
    process.exit(1);
  }
  const executablePath = path.join(args.app, 'Contents/MacOS/Bruno');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-shot-'));
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-shot-home-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.HOME = fakeHome;
  env.CFFIXED_USER_HOME = fakeHome;
  env.DISABLE_SAMPLE_COLLECTION_IMPORT = 'true';

  const pw = loadPlaywright();
  const app = await pw._electron.launch({ executablePath, args: ['--no-sandbox', `--user-data-dir=${userDataDir}`], env });
  try {
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded').catch(() => {});
    for (let i = 0; i < 60; i++) {
      const ok = await page.evaluate(() => Boolean(document.body && document.body.innerText && document.body.innerText.trim().length > 50)).catch(() => false);
      if (ok) break;
      await page.waitForTimeout(1000);
    }
    await page.waitForTimeout(2000);

    await app.evaluate(async ({ dialog }, p) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
    }, args.collection);

    await page.locator('button', { hasText: '打开集合' }).first().click().catch(() => {});
    await page.waitForTimeout(2500);

    let collName = path.basename(args.collection);
    try {
      const yml = fs.readFileSync(path.join(args.collection, 'opencollection.yml'), 'utf8');
      const m = yml.match(/^\s*name:\s*(.+?)\s*$/m);
      if (m) collName = m[1].replace(/^['"]|['"]$/g, '');
    } catch (e) {}
    const row = page.locator(`[data-testid="sidebar-collection-row"]:has(#sidebar-collection-name[title="${collName}"])`).first();
    await row.waitFor({ state: 'visible', timeout: 60000 });
    await row.click();
    await page.waitForTimeout(2000);

    // 打开环境选择器
    await page.locator('.environment-selector').first().click();
    await page.waitForTimeout(1200);
    if (args.settings) {
      await page.locator('[data-testid="configure-env"]').first().click();
      await page.waitForTimeout(2000);
    }
    await page.screenshot({ path: args.out, fullPage: false });
    console.log('screenshot ->', args.out);
  } catch (e) {
    console.error('ERROR', e.message);
    process.exitCode = 1;
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
})();
