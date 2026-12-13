#!/usr/bin/env node
/**
 * 无头冒烟：① 字段说明面板拖拽调高；② 侧栏点请求一律新开标签；③ 点「+」新建请求也新开标签。
 *
 * 用法：
 *   NODE_PATH=<repo>/node_modules node tools/bruno-verify/smoke-field-docs-tabs.cjs \
 *     [--app <.../Bruno.app>] [--keep]
 *
 * 退出码 0 = 通过；1 = 失败（打印 FAIL 原因）。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const repoRoot = path.resolve(__dirname, '../..');
function loadPlaywright() {
  return require(path.join(repoRoot, 'node_modules/playwright'));
}

function parseArgs(argv) {
  const out = { keep: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--app') out.app = argv[++i];
    else if (a === '--keep') out.keep = true;
    else if (a === '-h' || a === '--help') out.help = true;
  }
  return out;
}

const SPEC = {
  openapi: '3.0.3',
  info: { title: 'smoke', version: '1.0.0' },
  paths: {
    '/req-a': {
      post: {
        summary: '冒烟请求 A',
        parameters: [
          { name: 'pageNum', in: 'query', required: true, schema: { type: 'integer' }, description: '页码' },
          { name: 'pageSize', in: 'query', required: false, schema: { type: 'integer' }, description: '每页条数' }
        ],
        requestBody: {
          description: '查询条件',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  keyword: { type: 'string', description: '关键字' },
                  status: { type: 'string', description: '状态' },
                  nested: {
                    type: 'object',
                    description: '嵌套结构',
                    properties: { id: { type: 'integer', description: '嵌套 id' } }
                  }
                }
              }
            }
          }
        },
        responses: {
          200: {
            description: 'ok',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { total: { type: 'integer', description: '总数' } }
                }
              }
            }
          }
        }
      }
    }
  }
};

const ymlRequest = (name, slug) => `info:
  name: ${name}
  type: http
  seq: 1

http:
  method: POST
  url: https://echo.usebruno.com/${slug}
  body:
    type: json
    data: |-
      {
        "keyword": "k",
        "status": "1"
      }
  auth:
    type: none
`;

const buildCollection = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-smoke-coll-'));
  fs.writeFileSync(path.join(dir, 'opencollection.yml'), 'opencollection: 1.0.0\n\ninfo:\n  name: smoke\n\nbundled: false\n');
  fs.writeFileSync(path.join(dir, 'openapi.json'), JSON.stringify(SPEC, null, 2));
  fs.writeFileSync(path.join(dir, 'Req A.yml'), ymlRequest('Req A', 'req-a'));
  fs.writeFileSync(path.join(dir, 'Req B.yml'), ymlRequest('Req B', 'req-b'));
  return dir;
};

(async () => {
  const args = parseArgs(process.argv);
  const appPath = args.app || path.join(repoRoot, 'packages/bruno-electron/out/mac-arm64/Bruno.app');
  const executablePath = appPath.endsWith('.app') ? path.join(appPath, 'Contents/MacOS/Bruno') : appPath;
  const collection = buildCollection();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-smoke-ud-'));
  const errors = [];
  const results = {};
  const pageErrors = [];
  const pw = loadPlaywright();
  const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;

  const app = await pw._electron.launch({ executablePath, args: ['--no-sandbox', `--user-data-dir=${userDataDir}`], env });
  try {
    log('app launched');
    const page = await app.firstWindow();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') {
        const loc = m.location && m.location.url ? ` @${m.location.url}` : '';
        pageErrors.push(`console: ${m.text()}${loc}`);
      }
    });
    page.on('requestfailed', (r) => {
      const u = r.url();
      if (/\.(map|woff2?|ttf|png|jpe?g|svg|ico)(\?|$)/i.test(u)) return; // 静态资源噪声，忽略
      pageErrors.push(`requestfailed: ${u} ${r.failure()?.errorText || ''}`);
    });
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
    log('collection expanded');
    const rows = page.locator('[data-testid="sidebar-collection-item-row"]');
    if (!(await rows.count())) throw new Error('侧栏没有出现请求行（打开集合失败）');

    const requestTabs = page.locator('[data-testid="request-tab"]');
    const tabCount = () => requestTabs.count();

    // ---- ① 点击 Req A：应直接停在「请求体」页，字段说明面板可拖拽 ----
    await rows.filter({ hasText: 'Req A' }).first().click();
    await page.waitForTimeout(2500);

    log('request tab opened');
    const toggle = page.locator('[data-testid="body-field-docs-toggle"]');
    if (!(await toggle.count())) throw new Error('没有「字段说明」按钮（请求体页没渲染？）');
    await toggle.first().click();
    await page.waitForTimeout(1200);

    const handle = page.locator('[data-testid="body-field-docs-resize-handle"]');
    if (!(await handle.count())) throw new Error('没有拖拽分隔条（body-field-docs-resize-handle）');
    const docsPanel = page.locator('[data-testid="body-field-docs"]');
    const before = await docsPanel.first().boundingBox();
    results.docsHeightBefore = before ? Math.round(before.height) : null;
    results.docsTableVisible = (await page.locator('[data-testid="body-field-docs-table"]').count()) > 0;

    log('field docs panel opened');
    const box = await handle.first().boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 130, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(600);

    const after = await docsPanel.first().boundingBox();
    results.docsHeightAfter = after ? Math.round(after.height) : null;
    if (!(results.docsHeightAfter > results.docsHeightBefore)) {
      errors.push(`拖拽后字段说明面板没有变高：${results.docsHeightBefore} -> ${results.docsHeightAfter}`);
    }
    results.persistedHeight = await page.evaluate(() => {
      const out = {};
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.includes('request-body-field-docs-height')) out[k] = window.localStorage.getItem(k);
      }
      return out;
    });

    log('drag done');
    // ---- ③ 侧栏点另一个请求：必须新开标签（不再替换上一个） ----
    results.tabsAfterReqA = await tabCount();
    await rows.filter({ hasText: 'Req B' }).first().click();
    await page.waitForTimeout(2500);
    results.tabsAfterReqB = await tabCount();
    if (results.tabsAfterReqB !== results.tabsAfterReqA + 1) {
      errors.push(`点 Req B 没有新开标签：${results.tabsAfterReqA} -> ${results.tabsAfterReqB}`);
    }
    if (!(await requestTabs.filter({ hasText: 'Req B' }).count())) {
      errors.push('点 Req B 后标签没有出现 Req B');
    }
    if (!(await requestTabs.filter({ hasText: 'Req A' }).count())) {
      errors.push('点 Req B 后 Req A 标签被顶掉了');
    }
    // 同一个请求再点一次：应聚焦已有标签，不再重复新开
    await rows.filter({ hasText: 'Req A' }).first().click();
    await page.waitForTimeout(2500);
    results.tabsAfterReqAAgain = await tabCount();
    if (results.tabsAfterReqAAgain !== results.tabsAfterReqB) {
      errors.push(`重复点 Req A 不应再开新标签：${results.tabsAfterReqB} -> ${results.tabsAfterReqAAgain}`);
    }

    // ---- ② 预览标签 + 点「+」新建请求：应新开一个标签，而不是顶掉预览标签 ----
    results.tabsAfterOpenRequest = await tabCount();
    log('checking plus button');
    const plus = page.locator('button[aria-label="新建临时请求"]');
    if (!(await plus.count())) throw new Error('没有找到「新建临时请求」按钮');
    await plus.first().click();
    await page.waitForTimeout(3500);
    results.tabsAfterNewRequest = await tabCount();
    if (results.tabsAfterNewRequest !== results.tabsAfterOpenRequest + 1) {
      errors.push(`点「+」没有新开标签：${results.tabsAfterOpenRequest} -> ${results.tabsAfterNewRequest}`);
    }
    results.reqAStillOpen = (await requestTabs.filter({ hasText: 'Req A' }).count()) > 0;
    if (!results.reqAStillOpen) errors.push('点「+」后原来的 Req A 标签被顶掉了');

    // ---- ④ 状态栏不应再有 GitHub 仓库按钮 ----
    results.githubButtonCount = await page.locator('button[aria-label*="GitHub"], button[aria-label*="github"]').count();
    if (results.githubButtonCount !== 0) {
      errors.push(`状态栏仍有 GitHub 按钮：${results.githubButtonCount}`);
    }

    // ---- ⑤ 通知铃铛应已移除 ----
    results.notificationButtons = await page.locator('[aria-label*="Notification"], [data-testid*="notification"]').count();
    if (results.notificationButtons !== 0) {
      errors.push(`仍有通知相关按钮：${results.notificationButtons}`);
    }

    // ---- ⑥ 帮助菜单（关于 Bruno / 文档）应已移除 ----
    let helpItems = 0;
    try {
      const menuBtn = page.locator('[aria-label="Menu"], button[aria-label="Menu"]').first();
      if (await menuBtn.count()) {
        await menuBtn.click({ timeout: 5000 });
        await page.waitForTimeout(600);
        helpItems = await page.locator('[role="menu"]').getByText(/About Bruno|Documentation|关于 Bruno|^文档$/).count();
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(300);
      }
    } catch (e) {
      log('menu check skipped: ' + e.message);
    }
    results.helpMenuItems = helpItems;
    if (helpItems > 0) {
      errors.push(`App 菜单里仍有帮助项：${helpItems}`);
    }

    log('new request clicked');
    if (pageErrors.length) errors.push(...pageErrors.slice(0, 5));
  } catch (e) {
    errors.push(e.message);
  } finally {
    await app.close().catch(() => {});
    if (!args.keep) {
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(collection, { recursive: true, force: true });
    }
  }

  console.log('\n冒烟结果：' + JSON.stringify(results, null, 2));
  if (errors.length) {
    console.log('\n❌ FAIL');
    errors.forEach((e) => console.log('   - ' + e));
    process.exit(1);
  }
  console.log('\n✅ PASS');
  process.exit(0);
})();
