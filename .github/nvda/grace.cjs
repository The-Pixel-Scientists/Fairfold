require('./head.js'); go(async({page,L,B,step,enter,foc,key,type,space,signin,state,say})=>{
await signin('Grace Milburn','http://console.localhost:41531/');
await step('2',async()=>{ await enter(L('My reviews',{exact:true}),3000); await foc(page.locator('tbody a, main li a[href*="/reviews/"]').first()); });
await step('3',async()=>{ await enter(page.locator('main a[href*="/reviews/"]').filter({hasText:/Continue/}).first(),3500); });
await step('4',async()=>{ const g=page.getByRole('radio'); console.log(await g.count()); await foc(g.first()); await key('Down',1500); await key('Down',1500); });
await step('5',async()=>{ await enter(B(/Submit review/),2500); await key('Tab'); await key('Return',1200); await state(); });
await step('6',async()=>{ for(const t of await page.getByRole('main').getByRole('textbox').all()) if(!(await t.inputValue())) await t.fill('It will help people who need it.'); const names=new Set(await page.getByRole('radio').evaluateAll(x=>x.map(e=>e.name))); for(const n of names){ const r=page.locator(`input[name="${n}"]`); if(!await page.locator(`input[name="${n}"]:checked`).count()) await r.nth(2).check({force:true}); } await page.waitForTimeout(2500); await enter(B(/Submit review/),3500); const d=page.getByRole('dialog'); if(await d.count()) await enter(d.getByRole('button').last(),3500); await key('Tab');});
});
