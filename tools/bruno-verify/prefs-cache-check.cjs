#!/usr/bin/env node
/** 校验「缓存」偏好页已无文件缓存、测试版页仍可用。 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const repoRoot = path.resolve(__dirname, '../..');
const pw = require(path.join(repoRoot, 'node_modules/playwright'));

(async () => {
  const appPath = path.join(repoRoot, 'packages/bruno-electron/out/mac-arm64/Bruno.app');
  const executablePath = path.join(appPath, 'Contents/MacOS/Bruno');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-prefs-ud-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await pw._electron.launch({ executablePath, args: ['--no-sandbox', `--user-data-dir=${userDataDir}`], env });
  const page = await app.firstWindow();
  await page.setDefaultTimeout(15000);
  await page.waitForSelector('text=Untitled Workspace', { timeout: 30000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.getByTestId('preferences-button').click().catch(async () => {
    await page.locator('button[aria-label*="偏好"], button[aria-label*="Preferences"], [data-testid*="preferences"]').first().click();
  });
  await page.waitForTimeout(800);
  await page.getByRole('tab', { name: '缓存' }).click();
  await page.waitForTimeout(500);
  const cacheText = await page.locator('body').innerText();
  const shot1 = path.join(os.tmpdir(), 'prefs-cache.png');
  await page.screenshot({ path: shot1, fullPage: false });

  await page.getByRole('tab', { name: '测试版' }).click();
  await page.waitForTimeout(500);
  const betaText = await page.locator('body').innerText();
  const shot2 = path.join(os.tmpdir(), 'prefs-beta.png');
  await page.screenshot({ path: shot2, fullPage: false });

  const result = {
    cacheHasFileCache: /文件缓存/.test(cacheText),
    cacheHasSSL: /SSL 会话缓存/.test(cacheText),
    cacheHasSize: /Cache size/.test(cacheText),
    betaHasFileCache: /文件缓存/.test(betaText),
    pageErrors: errors,
    shots: [shot1, shot2]
  };
  console.log(JSON.stringify(result, null, 2));
  await app.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
