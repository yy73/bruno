#!/usr/bin/env node
/**
 * 无头验证「从项目同步」是否真的把接口写进集合。
 *
 * 用法：
 *   NODE_PATH=<repo>/node_modules node tools/bruno-spring-sync/verify/verify-sync.cjs \
 *     --app <.../Bruno.app> --collection <集合目录> --project <Spring 项目根> \
 *     [--src <相对源码目录>]... [--reset] [--delete] [--expect-ops N]
 *
 * 退出码 0 = 通过；1 = 失败（打印 FAIL 原因）。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const repoRoot = path.resolve(__dirname, '../../..');
function loadPlaywright() {
  const candidates = [path.join(repoRoot, 'node_modules/playwright')];
  for (const c of candidates) {
    try {
      return require(c);
    } catch (e) {
      /* try next */
    }
  }
  return require('playwright');
}

function parseArgs(argv) {
  const out = { src: [], expectOps: null, reset: false, delete: false, keep: false, scan: false, selectClasses: [], selectMethods: [] };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--app') out.app = argv[++i];
    else if (a === '--collection') out.collection = argv[++i];
    else if (a === '--project') out.project = argv[++i];
    else if (a === '--src') out.src.push(argv[++i]);
    else if (a === '--expect-ops') out.expectOps = parseInt(argv[++i], 10);
    else if (a === '--reset') out.reset = true;
    else if (a === '--delete') out.delete = true;
    else if (a === '--scan') out.scan = true;
    else if (a === '--select-class') out.selectClasses.push(argv[++i]);
    else if (a === '--select-method') out.selectMethods.push(argv[++i]);
    else if (a === '--keep') out.keep = true;
    else if (a === '-h' || a === '--help') out.help = true;
  }
  return out;
}

function requestFiles(collectionPath) {
  const found = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) {
        if (!['node_modules', '.git', 'environments', 'mocks'].includes(name)) walk(p);
      } else if (/\.(bru|ya?ml)$/.test(name) && !/^(folder|collection)\./.test(name) && name !== 'opencollection.yml') {
        found.push(path.relative(collectionPath, p));
      }
    }
  };
  walk(collectionPath);
  return found.sort();
}

(async () => {
  const args = parseArgs(process.argv);
  if (args.help || !args.app || !args.collection || !args.project) {
    console.log('用法: verify-sync.cjs --app <Bruno.app> --collection <dir> --project <dir> [--src <rel>]... [--reset] [--delete] [--scan] [--select-class <qn>]... [--select-method <key>]... [--expect-ops N]');
    process.exit(args.help ? 0 : 1);
  }
  const executablePath = args.app.endsWith('.app') ? path.join(args.app, 'Contents/MacOS/Bruno') : args.app;
  const userDataDir = args.keep ? path.join(os.tmpdir(), 'bruno-verify-ud') : fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-verify-'));
  const errors = [];
  let tempHomeDir = null;
  const pw = loadPlaywright();

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;

  // 隔离用户目录：Bruno 首次启动会往「文档/bruno」播种示例集合，直接用真实 HOME 会污染你的文档目录。
  // 注意 macOS 上 app.getPath('documents') 走 NSHomeDirectory，只认 CFFIXED_USER_HOME，不认 $HOME。
  // 需要复用真实 HOME 时显式传 BRUNO_VERIFY_REAL_HOME=1。
  if (process.env.BRUNO_VERIFY_REAL_HOME !== '1') {
    const fakeHome = process.env.BRUNO_VERIFY_HOME || fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-verify-home-'));
    fs.mkdirSync(fakeHome, { recursive: true });
    env.HOME = fakeHome;
    env.CFFIXED_USER_HOME = fakeHome;
    // 双保险：直接关掉示例集合播种（app 支持这个环境变量）。
    env.DISABLE_SAMPLE_COLLECTION_IMPORT = 'true';
    if (!args.keep) tempHomeDir = fakeHome;
  } else if (!env.HOME) {
    env.HOME = os.homedir();
  }

  const app = await pw._electron.launch({ executablePath, args: ['--no-sandbox', `--user-data-dir=${userDataDir}`], env });
  try {
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded').catch(() => {});
    // 启动可能较慢（尤其紧跟打包之后），轮询等待界面真正渲染出内容
    let rendered = false;
    for (let i = 0; i < 60; i++) {
      rendered = await page
        .evaluate(() => Boolean(document.body && document.body.innerText && document.body.innerText.trim().length > 50))
        .catch(() => false);
      if (rendered) break;
      await page.waitForTimeout(1000);
    }
    if (!rendered) throw new Error('界面在 60s 内没有渲染出内容');
    await page.waitForTimeout(2500);

    // 欢迎弹窗已从产品里移除；这里仅做兜底（旧版本 app 仍可能弹出），
    // 出现就点掉，正常情况下一轮即退出。
    for (let i = 0; i < 10; i++) {
      const welcome = page.locator('[data-testid="welcome-modal"]');
      if (!(await welcome.count())) break;
      const skip = page.getByRole('button', { name: '跳过' });
      const start = page.getByRole('button', { name: '开始使用' });
      if (await skip.count()) await skip.first().click().catch(() => {});
      else if (await start.count()) await start.first().click().catch(() => {});
      await page.waitForTimeout(500);
    }

    await app.evaluate(async ({ dialog }, p) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
    }, args.collection);

    await page.getByText('概览', { exact: true }).first().click().catch(() => {});
    await page.waitForTimeout(800);
    // 打开集合：showOpenDialog 已被 stub 成直接返回我们的集合目录。
    await page.locator('button', { hasText: '打开集合' }).first().click();
    // 首次启动会自动播种一个示例集合，侧栏会同时有它；按目录名精确定位我们的集合，
    // 等不到就直接失败，绝不回退到「第一个集合」而把同步写错地方。
    // 集合显示名：优先 bruno.json 的 name，其次 opencollection.yml 里的 info.name。
    let collName = path.basename(args.collection);
    try {
      const cfg = JSON.parse(fs.readFileSync(path.join(args.collection, 'bruno.json'), 'utf8'));
      if (cfg && cfg.name) collName = cfg.name;
    } catch (e) {
      try {
        const yml = fs.readFileSync(path.join(args.collection, 'opencollection.yml'), 'utf8');
        const m = yml.match(/^\s*name:\s*(.+?)\s*$/m);
        if (m) collName = m[1].replace(/^['"]|['"]$/g, '');
      } catch (e2) {}
    }
    const ourRow = page
      .locator(`[data-testid="sidebar-collection-row"]:has(#sidebar-collection-name[title="${collName}"])`)
      .first();
    await ourRow.waitFor({ state: 'visible', timeout: 60000 });
    await ourRow.click();
    await page.waitForTimeout(2500);

    await page.locator('[data-testid="more-actions"]').first().click();
    await page.waitForTimeout(600);
    await page.getByText('从项目同步', { exact: true }).first().click();
    await page.waitForTimeout(900);

    await page.fill('[data-testid="project-sync-path"]', args.project);
    if (args.src.length) await page.fill('[data-testid="project-sync-src"]', args.src.join('\n'));
    if (args.reset) await page.locator('[data-testid="project-sync-reset"]').check();
    if (args.delete) await page.locator('[data-testid="project-sync-delete"]').check();

    if (args.scan || args.selectClasses.length || args.selectMethods.length) {
      await page.locator('[data-testid="project-sync-scan"]').click();
      await page.waitForSelector('[data-testid^="endpoint-class-"]', { timeout: 90000 });
      await page.waitForTimeout(500);
      if (args.selectClasses.length || args.selectMethods.length) {
        await page.locator('[data-testid="project-sync-clear"]').click();
        await page.waitForTimeout(200);
        for (const qn of args.selectClasses) {
          await page.locator(`[data-testid="endpoint-class-${qn}"]`).check();
        }
        if (args.selectMethods.length) {
          const expands = page.locator('[data-testid^="endpoint-expand-"]');
          const n = await expands.count();
          for (let i = 0; i < n; i++) {
            await expands.nth(i).click().catch(() => {});
          }
          await page.waitForTimeout(300);
          for (const key of args.selectMethods) {
            await page.locator(`[data-testid="endpoint-method-${key}"]`).check();
          }
        }
      }
    }

    await page.locator('button', { hasText: '保存并同步' }).first().click();
    await page.waitForTimeout(1000);

    // 等到弹窗消失（成功会关闭弹窗）或出现错误
    let modalGone = false;
    for (let i = 0; i < 120; i++) {
      await page.waitForTimeout(1000);
      const modal = page.locator('[data-testid="project-sync-modal"]');
      if (!(await modal.count())) {
        modalGone = true;
        break;
      }
    }
    if (!modalGone) {
      const text = await page.locator('[data-testid="project-sync-modal"]').innerText().catch(() => '');
      throw new Error('弹窗仍在（同步失败）：' + text.replace(/\n/g, ' | ').slice(0, 400));
    }

    await page.waitForTimeout(2500);
    const files = requestFiles(args.collection);
    console.log(`\n生成请求文件: ${files.length} 个`);
    files.slice(0, 12).forEach((f) => console.log('  · ' + f));
    if (files.length > 12) console.log(`  … 其余 ${files.length - 12} 个`);

    if (args.expectOps != null && files.length !== args.expectOps) {
      errors.push(`请求数量不符：期望 ${args.expectOps}，实际 ${files.length}`);
    }
    if (!files.length) errors.push('没有生成任何请求文件');
  } catch (e) {
    errors.push(e.message);
  } finally {
    await app.close().catch(() => {});
    if (!args.keep) fs.rmSync(userDataDir, { recursive: true, force: true });
    if (tempHomeDir) fs.rmSync(tempHomeDir, { recursive: true, force: true });
  }

  if (errors.length) {
    console.log('\n❌ FAIL');
    errors.forEach((e) => console.log('   - ' + e));
    process.exit(1);
  }
  console.log('\n✅ PASS');
  process.exit(0);
})();
