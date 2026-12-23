require('./head.js'); go(async({page,L,B,step,enter,foc,key,type,space,signin,state,say})=>{
await signin('Mark Hedley','http://portal.localhost:41532/');
await step('2',async()=>{ await enter(L(/outcome/i)); });
await step('3 start',async()=>{await page.goto('http://portal.localhost:41532/hollinsea/programmes'); await page.waitForTimeout(1500); await enter(page.locator('main a[href*="/programmes/"]').first(),2500); await enter(L('Start application'),2500); await enter(B('Start application'),3500); console.log(page.url()); await enter(L(/Check you can apply/),3000);  await enter(page.locator('main form button').first(),2500);});
await step('4 not eligible',async()=>{const n=page.locator('main').getByRole('radio',{name:'No'}).first(); await foc(n); await key('space',2500); await enter(page.locator('main form button').first(),2500); await state(); console.log((await page.locator('main').innerText()).slice(0,900));});
});
