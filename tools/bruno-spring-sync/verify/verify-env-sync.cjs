#!/usr/bin/env node
/**
 * 验证：在「环境」设置页新建分组/环境后，右上角环境下拉无需重启即可同步为树形
 * （回归「设置页已保存、但顶部下拉仍是扁平旧状态」的跨组件不同步 bug）。
 *
 * 用法：
 *   NODE_PATH=<repo>/node_modules node tools/bruno-spring-sync/verify/verify-env-sync.cjs \
 *     --app <.../Bruno.app> [--collection <临时集合目录>]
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
  if (!args.app) {
    console.log('用法: verify-env-sync.cjs --app <Bruno.app> [--collection <dir>]');
    process.exit(1);
  }
  const collection = args.collection || fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-envsync-coll-'));
  fs.mkdirSync(path.join(collection, 'environments'), { recursive: true });
  fs.writeFileSync(path.join(collection, 'environments', 'seed.yml'), 'name: seed\nvariables:\n  - name: baseUrl\n    value: http://localhost:8080\n');
  fs.writeFileSync(
    path.join(collection, 'opencollection.yml'),
    'opencollection: 1.0.0\n\ninfo:\n  name: envsync\n\nbundled: false\n'
  );

  const executablePath = path.join(args.app, 'Contents/MacOS/Bruno');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-envsync-'));
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-envsync-home-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.HOME = fakeHome;
  env.CFFIXED_USER_HOME = fakeHome;
  env.DISABLE_SAMPLE_COLLECTION_IMPORT = 'true';

  let collName = 'envsync';
  try {
    const yml = fs.readFileSync(path.join(collection, 'opencollection.yml'), 'utf8');
    const m = yml.match(/^\s*name:\s*(.+?)\s*$/m);
    if (m) collName = m[1].replace(/^['"]|['"]$/g, '');
  } catch (e) {}

  const pw = loadPlaywright();
  const app = await pw._electron.launch({ executablePath, args: ['--no-sandbox', `--user-data-dir=${userDataDir}`], env });
  try {
    const page = await app.firstWindow();
    await page.waitForTimeout(4500);
    await app.evaluate(async ({ dialog }, p) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
    }, collection);
    await page.locator('button', { hasText: '打开集合' }).first().click().catch(() => {});
    await page.waitForTimeout(2000);
    const row = page.locator(`[data-testid="sidebar-collection-row"]:has(#sidebar-collection-name[title="${collName}"])`).first();
    await row.waitFor({ state: 'visible', timeout: 60000 });
    await row.click();
    await page.waitForTimeout(1500);

    // open environment settings via dropdown -> configure
    await page.locator('.environment-selector').first().click();
    await page.waitForTimeout(800);
    await page.locator('[data-testid="configure-env"]').first().click();
    await page.waitForTimeout(1500);

    // create a group "AI组"
    await page.locator('[data-testid="create-env-group"]').first().click();
    const groupInput = page.locator('[data-testid="env-group-create-input"]').first();
    await groupInput.waitFor({ state: 'visible', timeout: 10000 });
    await groupInput.fill('AI组');
    await groupInput.press('Enter');
    await page.waitForTimeout(1200);
    const groupRows = await page.locator('[data-testid="env-group-item"]').allInnerTexts();
    record('设置页出现分组 AI组', groupRows.some((t) => t.includes('AI组')), JSON.stringify(groupRows));

    // add env "local" under the group
    await page.locator('[data-testid="env-group-add-env"]').first().click();
    const envInput = page.locator('[data-testid="env-create-in-group-input"]').first();
    await envInput.waitFor({ state: 'visible', timeout: 10000 });
    await envInput.fill('local');
    await envInput.press('Enter');
    await page.waitForTimeout(1500);

    // Now WITHOUT restart: open header dropdown and assert it reflects the tree
    await page.locator('.environment-selector').first().click();
    await page.waitForTimeout(1200);
    const readRows = () =>
      page.evaluate(() => {
        const root = document.querySelector('.tippy-box') || document.body;
        return [...root.querySelectorAll('[data-testid="env-group-item"],[data-testid="env-list-item"]')].map((r) => ({
          t: r.getAttribute('data-testid'),
          text: (r.innerText || '').replace(/\s+/g, ' ').trim(),
          pl: r.style.paddingLeft
        }));
      });
    const rows = await readRows();
    record('顶部下拉无需重启即出现分组 AI组', rows.some((r) => r.t === 'env-group-item' && r.text.includes('AI组')), JSON.stringify(rows));
    record('顶部下拉分组计数为 1', rows.some((r) => r.t === 'env-group-item' && /AI组\s+1/.test(r.text)), JSON.stringify(rows));
    record('顶部下拉出现环境 local', rows.some((r) => r.t === 'env-list-item' && r.text.includes('local')));

    // select local, assert trigger shows full path AI组-local
    await page.locator('.tippy-box [data-testid="env-list-item"]').filter({ hasText: 'local' }).first().click();
    await page.waitForTimeout(1000);
    const trigger = (await page.locator('[data-testid="environment-selector-trigger"]').first().innerText()).replace(/\s+/g, ' ').trim();
    record('选中后触发器显示完整路径 AI组-local', trigger.includes('AI组-local'), trigger);

    // Rename the environment from the DETAIL PANE (a different code path than the inline
    // list rename) and confirm the group assignment follows it.
    await page.locator('[data-testid="collection-env-list-item"]').filter({ hasText: 'local' }).first().click();
    await page.waitForTimeout(800);
    await page.locator('[data-testid="env-rename-action"]').first().click();
    const renameInput = page.locator('[data-testid="env-rename-input"]').first();
    await renameInput.waitFor({ state: 'visible', timeout: 10000 });
    await renameInput.fill('local2');
    await renameInput.press('Enter');
    await page.waitForTimeout(1500);

    await page.locator('.environment-selector').first().click();
    await page.waitForTimeout(1000);
    const rows2 = await readRows();
    record('详情页重命名后下拉仍是分组 AI组 1', rows2.some((r) => r.t === 'env-group-item' && /AI组\s+1/.test(r.text)), JSON.stringify(rows2));
    record('详情页重命名后下拉出现 local2', rows2.some((r) => r.t === 'env-list-item' && r.text.includes('local2')));
    await page.keyboard.press('Escape').catch(() => {});

    const groupsFile = path.join(collection, 'environments', '.bruno-groups.json');
    const groupData = JSON.parse(fs.readFileSync(groupsFile, 'utf8'));
    record(
      '分组记录跟随详情页重命名（local2 而非 local）',
      Boolean(groupData.assignments && groupData.assignments['local2'] && !groupData.assignments['local']),
      JSON.stringify(groupData.assignments)
    );

    await page.screenshot({ path: path.join(repoRoot, 'tools/bruno-spring-sync/verify/preview-env-sync.png') });
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${failed.length === 0 ? '✅ PASS' : '❌ FAIL'} (${results.length - failed.length}/${results.length})`);
  process.exit(failed.length === 0 ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
