#!/usr/bin/env node
/**
 * 验证环境「复制 / 删除 / 导入」后分组归属（.bruno-groups.json 的 assignments）行为：
 *   1. 复制分组内的环境 → 副本仍归属同一分组
 *   2. 删除副本 → 其 assignment 被清理（不留孤儿 key）
 *   3. 导入外部环境（Postman JSON）→ 落在根，不污染分组
 * 用法：
 *   NODE_PATH=<repo>/node_modules node tools/bruno-spring-sync/verify/verify-env-ownership.cjs \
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

const readGroups = (collection) => {
  const f = path.join(collection, 'environments', '.bruno-groups.json');
  if (!fs.existsSync(f)) return { groups: [], assignments: {} };
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (e) {
    return { groups: [], assignments: {} };
  }
};

(async () => {
  const args = parseArgs(process.argv);
  if (!args.app || !args.collection) {
    console.log('用法: verify-env-ownership.cjs --app <Bruno.app> --collection <dir>');
    process.exit(1);
  }
  const collection = args.collection;

  const executablePath = path.join(args.app, 'Contents/MacOS/Bruno');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-own-'));
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-own-home-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.HOME = fakeHome;
  env.CFFIXED_USER_HOME = fakeHome;
  env.DISABLE_SAMPLE_COLLECTION_IMPORT = 'true';

  let collName = 'ownership';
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

    // open environment settings
    await page.locator('.environment-selector').first().click();
    await page.waitForTimeout(800);
    await page.locator('[data-testid="configure-env"]').first().click();
    await page.waitForTimeout(1800);

    const envRow = (name) =>
      page
        .locator('[data-testid="collection-env-list-item"]')
        .filter({ has: page.locator('[data-testid="collection-env-name"]', { hasText: new RegExp(`^${name}$`) }) })
        .first();

    const waitGroups = async (predicate, timeout = 8000) => {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        const data = readGroups(collection);
        if (predicate(data)) return data;
        await page.waitForTimeout(300);
      }
      return readGroups(collection);
    };

    // ---- 1. 复制分组内的环境 ----
    await (await envRow('seed')).click();
    await page.waitForTimeout(600);
    await page.locator('[data-testid="env-copy-action"]').first().click();
    const copyInput = page.locator('[data-testid="copy-environment-name-input"]').first();
    await copyInput.waitFor({ state: 'visible', timeout: 10000 });
    await copyInput.fill('seed2');
    await page.locator('[data-testid="copy-environment-modal-submit-btn"]').first().click();
    await page.waitForTimeout(1500);

    const afterCopy = await waitGroups((d) => d.assignments && d.assignments['seed2']);
    record(
      '复制环境后副本仍归属原分组',
      Boolean(afterCopy.assignments && afterCopy.assignments['seed2'] && JSON.stringify(afterCopy.assignments['seed2']) === JSON.stringify(['G'])),
      JSON.stringify(afterCopy.assignments)
    );
    record('复制环境生成了文件 seed2.yml', fs.existsSync(path.join(collection, 'environments', 'seed2.yml')));

    // ---- 2. 删除副本，assignment 应被清理 ----
    await (await envRow('seed2')).click();
    await page.waitForTimeout(600);
    await page.locator('[data-testid="env-delete-action"]').first().click();
    await page.locator('[data-testid="delete-environments-modal-submit-btn"]').first().click();
    await page.waitForTimeout(1500);

    const afterDelete = await waitGroups((d) => !d.assignments || !d.assignments['seed2']);
    record(
      '删除环境后其分组归属被清理（无孤儿 key）',
      Boolean(!afterDelete.assignments || !afterDelete.assignments['seed2']),
      JSON.stringify(afterDelete.assignments)
    );
    record('删除环境后文件 seed2.yml 已移除', !fs.existsSync(path.join(collection, 'environments', 'seed2.yml')));

    // ---- 3. 导入外部环境（Postman JSON）→ 根节点，不进入分组 ----
    const importFile = path.join(os.tmpdir(), 'bruno-imported-env.json');
    fs.writeFileSync(
      importFile,
      JSON.stringify({ id: 'imp-1', name: 'imported', values: [{ key: 'baseUrl', value: 'http://localhost:9090', enabled: true }] })
    );
    await page.locator('[data-testid="import-environment-btn"]').first().click();
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 15000 }),
      page.locator('[data-testid="import-environment"]').first().click()
    ]);
    await chooser.setFiles(importFile);
    await page.waitForTimeout(1500);
    const importSubmit = page.locator('[data-testid="import-environment-modal-submit-btn"]').first();
    await importSubmit.waitFor({ state: 'visible', timeout: 15000 });
    await importSubmit.click();
    await page.waitForTimeout(2000);

    const afterImport = await waitGroups((d) => true, 8000);
    const importedName = 'imported';
    record(
      '导入环境不写入分组归属（仍在根节点）',
      Boolean(!afterImport.assignments || !afterImport.assignments[importedName]),
      JSON.stringify(afterImport.assignments)
    );
    record('导入环境生成了文件 imported.yml', fs.existsSync(path.join(collection, 'environments', 'imported.yml')));

    // 分组记录应仍指向 seed（未被复制/删除/导入破坏）
    const finalData = readGroups(collection);
    record(
      '分组记录仍完整（seed 仍归属 G）',
      Boolean(finalData.assignments && JSON.stringify(finalData.assignments['seed']) === JSON.stringify(['G'])),
      JSON.stringify(finalData.assignments)
    );

    await page.screenshot({ path: path.join(repoRoot, 'tools/bruno-spring-sync/verify/preview-env-ownership.png') });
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
