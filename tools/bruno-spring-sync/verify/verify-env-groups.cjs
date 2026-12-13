#!/usr/bin/env node
/**
 * 端到端验证「环境分组树」的增删改：
 *   1. 新建顶层分组 A
 *   2. 在 A 下新建子分组 B
 *   3. 在 A/B 下新建环境 dev（文件名应为 dev.yml，不带分组前缀）
 *   4. 重命名分组 A -> A2（环境文件名保持不变）
 *   5. 删除非空分组 B 应被拒绝
 * 用法：
 *   NODE_PATH=<repo>/node_modules node tools/bruno-spring-sync/verify/verify-env-groups.cjs \
 *     --app <.../Bruno.app> --collection <集合目录>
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
    console.log('用法: verify-env-groups.cjs --app <Bruno.app> --collection <dir>');
    process.exit(1);
  }

  const executablePath = path.join(args.app, 'Contents/MacOS/Bruno');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-grp-'));
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-grp-home-'));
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

    // Enter settings page
    await page.locator('.environment-selector').first().click();
    await page.waitForTimeout(1000);
    await page.locator('[data-testid="configure-env"]').first().click();
    await page.waitForTimeout(1500);

    const list = page.locator('.environments-list');
    await page.locator('[data-testid="create-env-group"]').first().waitFor({ state: 'visible', timeout: 20000 });

    const typeInto = async (testid, text) => {
      const input = page.locator(`[data-testid="${testid}"]`).last();
      await input.waitFor({ state: 'visible', timeout: 10000 });
      await input.fill('');
      await input.type(text, { delay: 20 });
      await input.press('Enter');
      await page.waitForTimeout(800);
    };

    // 1. create top-level group A
    await page.locator('[data-testid="create-env-group"]').first().click();
    await typeInto('env-group-create-input', '分组A');
    record('新建顶层分组 分组A', (await page.locator('[data-testid="env-group-item"]', { hasText: '分组A' }).count()) > 0);

    // 2. create sub-group B under A
    const rowA = page.locator('[data-testid="env-group-item"]').filter({ hasText: '分组A' }).first();
    await rowA.hover();
    await rowA.locator('[data-testid="env-group-add-group"]').first().click();
    await typeInto('env-group-create-input', '子B');
    record('新建子分组 分组A / 子B', (await page.locator('[data-testid="env-group-item"]', { hasText: '子B' }).count()) > 0);

    // 3. create environment dev under A/B
    const rowB = page.locator('[data-testid="env-group-item"]').filter({ hasText: '子B' }).first();
    await rowB.hover();
    await rowB.locator('[data-testid="env-group-add-env"]').first().click();
    await typeInto('env-create-in-group-input', 'dev');
    const envName1 = 'dev';
    // The environment file keeps the typed name only — it must NOT be prefixed with the group path.
    const devFileExists = fs.existsSync(path.join(args.collection, 'environments', 'dev.yml'));
    const prefixedFileExists = fs.existsSync(path.join(args.collection, 'environments', '分组A-子B-dev.yml'));
    await page.locator('[data-testid="collection-env-list-item"]').filter({ hasText: envName1 }).first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    record(`在 分组A/子B 下新建环境（文件名 dev，无分组前缀）`, devFileExists && !prefixedFileExists, `dev.yml=${devFileExists} 分组A-子B-dev.yml=${prefixedFileExists}`);

    // 4. rename group A -> A2 (environments must keep their original names)
    const rowA2 = page.locator('[data-testid="env-group-item"]').filter({ hasText: '分组A' }).first();
    await rowA2.hover();
    await rowA2.locator('[data-testid="env-group-rename"]').first().click();
    await typeInto('env-group-rename-input', '分组A2');
    await page.waitForTimeout(800);
    const groupRenamed = (await page.locator('[data-testid="env-group-item"]', { hasText: '分组A2' }).count()) > 0;
    const envNameKept = (await page.locator('[data-testid="collection-env-list-item"]', { hasText: envName1 }).count()) > 0;
    const envNotRenamed = (await page.locator('[data-testid="collection-env-list-item"]', { hasText: '分组A2-子B-dev' }).count()) === 0;
    record('重命名分组 分组A -> 分组A2', groupRenamed);
    record('重命名分组后环境名保持不变', envNameKept && envNotRenamed, `环境仍为 ${envName1}`);

    // 5. deleting non-empty group B must be blocked
    const rowB2 = page.locator('[data-testid="env-group-item"]').filter({ hasText: '子B' }).first();
    await rowB2.hover();
    await rowB2.locator('[data-testid="env-group-delete"]').first().click();
    await page.waitForTimeout(800);
    const bodyText = await page.evaluate(() => document.body.innerText);
    const blocked = bodyText.includes('分组下还有环境');
    record('删除非空分组被拒绝', blocked);

    // manifest file
    let manifest = null;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(args.collection, 'environments', '.bruno-groups.json'), 'utf8'));
    } catch (e) {}
    record('分组清单已写入 .bruno-groups.json', Boolean(manifest && Array.isArray(manifest.groups) && manifest.groups.length >= 2), manifest ? JSON.stringify(manifest.groups) : 'missing');
    const assignment = manifest && manifest.assignments ? manifest.assignments[envName1] : null;
    record('环境归属记录指向新分组且环境名未变', Boolean(assignment && assignment[0] === '分组A2'), assignment ? JSON.stringify(assignment) : 'missing');

    await page.screenshot({ path: path.join(repoRoot, 'tools/bruno-spring-sync/verify/preview-env-groups.png'), fullPage: false });
  } catch (error) {
    record('脚本执行异常', false, error.message);
    if (page) {
      await page.screenshot({ path: path.join(repoRoot, 'tools/bruno-spring-sync/verify/preview-env-groups-error.png') }).catch(() => {});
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
