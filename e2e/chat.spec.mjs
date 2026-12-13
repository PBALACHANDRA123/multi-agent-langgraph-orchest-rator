import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
test.beforeEach(async({page})=>{
  for(const f of ['chat.html','chat.mjs'])await page.route('**/'+f,r=>r.fulfill({contentType:f.endsWith('html')?'text/html':'text/javascript',body:readFileSync('web/'+f)}));
  await page.goto('/chat.html');
});
test('file search quotes text without persisting it',async({page})=>{
 await page.check('#remember');
 await page.setInputFiles('#file',{name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('Plan\nDeadline Friday')});
 await page.fill('#question','Deadline');
 await page.click('#send');
 await expect(page.locator('#feed')).toContainText('Line 2 · Deadline Friday');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 await page.reload();
 await expect(page.locator('article')).toHaveCount(0);
});
test('streamed UI, opt-in persistence and deletion with a worker fixture',async({page})=>{
 await page.route('**/model.mjs',r=>r.fulfill({contentType:'text/javascript',body:'onmessage=()=>{postMessage({chunk:"Hello "});postMessage({chunk:"world"});postMessage({done:true})}'}));
 await page.check('#remember');
 await page.fill('#question','hello');
 await page.click('#send');
 await expect(page.locator('.assistant')).toContainText('Hello world');
 await expect(page.locator('#send')).toBeEnabled();
 await page.reload();
 await expect(page.locator('.assistant')).toContainText('Hello world');
 await page.click('#clear');await page.reload();
 await expect(page.locator('article')).toHaveCount(0);
});
test('stop a pending worker and allow retry',async({page})=>{
 await page.route('**/model.mjs',r=>r.fulfill({contentType:'text/javascript',body:'onmessage=()=>{}'}));
 await page.fill('#question','hello');await page.click('#send');await page.click('#stop');
 await expect(page.locator('#retry')).toBeVisible();
 await page.click('#retry');await expect(page.locator('#stop')).toBeEnabled();
});
