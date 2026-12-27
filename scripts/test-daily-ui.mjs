import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { requireLocalBrowser } from '../core/browser.mjs';
import { demoFiles } from '../core/release-check.mjs';
import { startStudioServer } from '../core/studio/server.mjs';

// Run in a fresh process and fixture. No workstation config, KB or publishing
// credentials are used. Both the server and the browser reject outbound calls.
delete process.env.ZHIHU_OPENAPI_APP_KEY;
delete process.env.ZHIHU_OPENAPI_APP_SECRET;
delete process.env.WORKBENCH_ZHIHU_LABEL;
const project = path.resolve(import.meta.dirname, '..');
const parent = fs.realpathSync(path.join(project, 'node_modules'));
const rootDir = fs.mkdtempSync(path.join(parent, '.workbench-daily-ui-'));
const outputRoot = path.join(rootDir, '测试输出');
const kbDir = path.join(rootDir, '测试知识库');
let browser, server, url, outbound = 0, submissions = 0;
const errors = [];
try {
  for (const file of ['core', 'workflows', 'packs', 'package.json', '.gitignore', 'workbench.config.example.json', ...demoFiles]) {
    fs.cpSync(path.join(project, file), path.join(rootDir, file), { recursive: true });
  }
  ({ server, url } = await startStudioServer({
    rootDir, port: 0, autoCheck: false,
    fetchImpl: async () => { outbound++; throw new Error('发文界面测试禁止外发'); },
  }));
  browser = await chromium.launch({ executablePath: requireLocalBrowser(), headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(12_000);
  await page.context().route('**/*', route => {
    const request = new URL(route.request().url());
    if (request.origin !== url) { outbound++; return route.abort(); }
    if (request.pathname === '/api/daily/submit') { submissions++; return route.abort(); }
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  let dismissed = false;
  page.on('dialog', async dialog => {
    if (dialog.message().includes('正式提交至知乎')) {
      dismissed = true;
      await dialog.dismiss();
    } else if (dialog.type() === 'beforeunload' || /^(确认取消「|删除小红书的本机草稿)/.test(dialog.message())) {
      // The separate unsaved KB editor still asks for confirmation on reload.
      await dialog.accept();
    }
    else await dialog.dismiss();
  });
  const ui = selector => page.locator(selector);
  const click = selector => ui(selector).click();
  const fill = (selector, text) => ui(selector).fill(text);
  const enter = async () => {
    await page.goto(url);
    await click('[data-view=daily]');
    await ui('[data-daily-platform=zhihu]:enabled').waitFor();
  };
  const approve = async () => {
    await click('#dailyPreview');
    await ui('#dailyReviewed').waitFor();
    assert.ok(await ui('#dailyApprove').isDisabled());
    await ui('#dailyReviewed').check();
    await click('#dailyApprove');
    await ui('#dailyJobs').waitFor();
  };
  const task = status => ui('.dy-row').filter({ has: ui('[data-status=' + status + ']') }).locator('[data-daily-job]');

  // Opening a preview without an output path must never save a job.
  await enter();
  assert.ok(await ui('#dailyAutosave').isDisabled());
  await click('[data-daily-platform=sohu]');
  await click('#dailyDemo');
  await click('#dailyPreview');
  await ui('#dailyApprove').waitFor();
  assert.ok(await ui('#dailyApprove').isDisabled());
  assert.equal(await ui('#dailyReviewed').count(), 0);
  await click('#dailyBack');
  const setPaths = await fetch(url + '/api/paths/set', {
    method: 'POST', redirect: 'error', headers: { Origin: url, 'Content-Type': 'application/json' },
    body: JSON.stringify({ outputRoot, kbDir }),
  });
  assert.ok(setPaths.ok);
  await enter();
  await click('#dailyDemo');
  await approve();
  await task('ready').click();
  const cover = ui('#dailyProof');
  await cover.waitFor();
  assert.deepEqual(await cover.evaluate(async img => {
    await img.decode();
    return [img.naturalWidth, img.naturalHeight];
  }), [1080, 1440]);
  assert.equal(await ui('#dailyRecord, #dailySubmit, #dailyCopyBody, #dailyActions a').count(), 0);
  await click('#dailyExport');
  await ui('#dailyDialogStatus[data-tone=ok]').waitFor();
  assert.ok((await ui('#dailyDialogStatus').innerText()).includes(outputRoot));
  await click('#dailyCancel');
  await task('cancelled').waitFor();

  // Use only the bundled fictional data and a local outline.
  await click('#dailyCompose');
  await click('#dailyToKb');
  await fill('#kbGoal', '回答桌面配色问题');
  await click('#kbDemo');
  await click('#kbPlan');
  await ui('#kbAllPublic').check();
  await click('#kbCommit');
  await ui('[data-kb-part]').first().check();
  await click('#kbToWrite');
  await fill('#kbDirection', '如何搭配桌面？');
  await fill('#kbKeywords', '虚构公司，假想品牌');
  await click('#kbOpenDaily');
  await click('#dailyLocal');
  await ui('#dailyAdvisory').getByText(/本地提纲/).waitFor();
  assert.ok(await ui('#dailyAI').isDisabled());
  await fill('#dailyTitle', '虚构公司怎样选择桌面颜色');
  await fill('#dailyBody', '假想品牌可以先看机身的颜色。[1]');
  await ui('#dailyAudit').getByText(/共出现 3 次/).waitFor();
  assert.ok(await ui('#dailyPreview').isDisabled());
  // Incomplete drafts remain editable. Restoring never bypasses the review.
  assert.ok(!await ui('#dailyAutosave').isChecked());
  await ui('#dailyBody').press('Control+s');
  await ui('#dailyDraftStatus[data-saved=true]').waitFor();
  await enter();
  assert.equal(await ui('#dailyBody').inputValue(), '');
  await click('#dailyResume');
  await ui('#dailyAudit').getByText(/共出现 3 次/).waitFor();
  assert.ok(await ui('#dailyPreview').isDisabled());
  await ui('#dailyAutosave').check();
  await ui('#dailyAutosave:enabled').waitFor();
  await fill('#dailyTitle', '如何搭配桌面颜色');
  await ui('#dailyDraftStatus[data-saved=true]').waitFor();
  await enter();
  await click('#dailyResume');
  await ui('#dailyDraftStatus[data-saved=true]').waitFor();
  assert.ok(!await ui('#dailyAutosave').isChecked());
  assert.equal(await ui('#dailyTitle').inputValue(), '如何搭配桌面颜色');
  await click('#dailyDeleteDraft');
  await ui('#dailyDeleteDraft').waitFor({ state: 'hidden' });
  assert.equal(await ui('#dailyTitle').inputValue(), '如何搭配桌面颜色');
  await ui('#dailyPreview:enabled').waitFor();

  // Scheduling doesn't publish. Revising cancels the old item first.
  await click('[data-daily-platform=sohu]');
  await fill('#dailyTitle', '桌面搭配建议');
  await fill('#dailyBody', '选颜色时可以试着把不同色样放在桌上。[1]');
  await ui('#dailyLater').check();
  await fill('#dailySchedule', '2099-12-20T16:00');
  await approve();
  await task('scheduled').click();
  assert.equal(await ui('#dailyRecord, #dailySubmit, #dailyCopyBody').count(), 0);
  await click('#dailyRevise');
  await ui('#dailyDesk').waitFor();
  assert.equal(await ui('#dailyTitle').inputValue(), '桌面搭配建议');
  assert.ok(!await ui('#dailyLater').isChecked());
  await approve();
  assert.equal(await task('cancelled').count(), 2);
  await task('ready').click();
  await click('#dailyRecord');
  await ui('#dailyResult').selectOption('published');
  await fill('#dailyUrl', 'https://example.invalid/a/123');
  await ui('#dailyReviewed').check();
  await click('#dailySaveResult');
  await ui('#dailyDialogStatus[data-tone=error]').waitFor();
  await ui('#dailyResult').selectOption('submitted');
  assert.ok(await ui('#dailySaveResult').isDisabled());
  await ui('#dailyReviewed').check();
  await click('#dailySaveResult');
  await task('submitted').waitFor();
  await page.setViewportSize({ width: 398, height: 834 });
  assert.ok(await ui('#dailyRoot').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.setViewportSize({ width: 1280, height: 800 });

  // Use disposable test values. Dismiss the final confirmation and verify
  // that changing account invalidates the approved copy, allowing re-review.
  await click('#dailyCompose');
  await click('[data-daily-platform=zhihu]');
  assert.ok(await ui('#dailyChannel option[value=zhihu-api]').isDisabled());
  Object.assign(process.env, {
    ZHIHU_OPENAPI_APP_KEY: randomUUID(), ZHIHU_OPENAPI_APP_SECRET: randomUUID(),
    WORKBENCH_ZHIHU_LABEL: '测试账号甲',
  });
  await click('#dailyQueue');
  await click('#dailyCompose');
  await ui('#dailyChannel option[value=zhihu-api]:enabled').waitFor({ state: 'attached' });
  await click('#dailyReset');
  await fill('#dailyTitle', '浅木桌上怎么搭配？');
  await fill('#dailyBody', '先确认房间主色，再比较音箱面板的颜色。');
  await fill('#dailyExtra', '文末补充内容');
  await ui('#dailyChannel').selectOption('zhihu-api');
  await ui('#dailyComment').selectOption('followee');
  await fill('#dailyTopics', 'https://www.zhihu.com/topic/19555547/hot');
  await ui('#dailyDisclosure').check();
  await approve();
  await task('ready').click();
  await ui('#dailySubmit').waitFor();
  assert.ok(await ui('#dailySubmit').isDisabled());
  const text = await ui('#dailyDialogBody').innerText();
  for (const fragment of ['测试账号甲', '文末补充内容', '我关注的人可评论', '19555547', '不生成目录', '含 AI 辅助创作']) {
    assert.ok(text.includes(fragment), '确认页缺少 ' + fragment);
  }
  await ui('#dailyReviewed').check();
  await click('#dailySubmit');
  assert.ok(dismissed);
  await click('#dailyClose');
  process.env.ZHIHU_OPENAPI_APP_KEY = randomUUID();
  process.env.WORKBENCH_ZHIHU_LABEL = '测试账号乙';
  await task('ready').click();
  await task('invalid').click();
  assert.equal(await ui('#dailySubmit').count(), 0);
  await click('#dailyRevise');
  assert.equal(await ui('#dailyChannel').inputValue(), 'manual');
  assert.equal(await ui('#dailyExtra').inputValue(), '文末补充内容');
  await ui('#dailyChannel').selectOption('zhihu-api');
  await click('#dailyPreview');
  await ui('#dailyDialogBody').getByText(/测试账号乙/).waitFor();
  assert.ok(await ui('#dailyApprove').isDisabled());
  assert.equal(submissions, 0);
  assert.equal(outbound, 0);
  assert.deepEqual(errors, []);
  console.log('✓ 发文界面通过本机演示、草稿存取与续写、公开引文、限制词、排期改稿、结果登记和模拟授权复审，全程无外发。');
} finally {
  if (browser) await browser.close();
  if (server) server.close();
  assert.equal(path.dirname(fs.realpathSync(rootDir)), parent);
  assert.ok(path.basename(rootDir).startsWith('.workbench-daily-ui-'));
  fs.rmSync(rootDir, { recursive: true, force: true, maxRetries: 3 });
}
