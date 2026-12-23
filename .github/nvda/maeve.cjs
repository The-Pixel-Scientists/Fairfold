require('./head.js'); go(async({page,L,B,step,enter,foc,key,type,space,signin,state,say})=>{
await signin('Maeve Robson','http://console.localhost:41531/'); const u='http://console.localhost:41531/hollinsea';
await step('2',async()=>{ await enter(L('Team',{exact:true}),3000); await enter(B('Invite someone'),1500); await enter(B('Send invitation'),1500); await type(page.getByLabel('Email address'),'new.person@example.org'); await foc(page.getByRole('dialog').getByRole('checkbox').first()); await key('space'); await enter(B('Send invitation'),3000);});
await step('3',async()=>{ await page.goto(u+'/settings/look'); await page.waitForTimeout(2500); await enter(B('Save look'),2500);});
await step('4',async()=>{ await page.goto(u+'/settings/menu'); await page.waitForTimeout(2500); await enter(B(/Move down/),1800); await enter(B('Save menu'),2500);});
await step('5',async()=>{ await page.goto(u+'/audit-log'); await page.waitForTimeout(2500); await foc(page.getByLabel('Module')); await key('Down'); await enter(B('Apply filters'),2800); await enter(B('Clear filters'),2800); await foc(page.locator('tbody tr').first());});
await step('data protection screens',async()=>{await page.goto('http://console.localhost:41531/hollinsea/privacy'); await page.waitForTimeout(2500); await enter(page.locator('main').getByRole('link',{name:/requests/i}).first(),3000); await enter(page.locator('tbody a').first(),3000);});
});
