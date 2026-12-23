require('./head.js'); go(async({page,L,B,step,enter,foc,key,type,space,signin,state,say})=>{
await signin('Jordan Heslop','http://portal.localhost:41532/');
await step('every page: browse keys',async()=>{for(const k of ['h','h','h','d','d','k','Down','Down']) await key(k);});
await step('2 open application',async()=>{await enter(L(/^Continue application/));});
await step('3-4 section',async()=>{await enter(L('Skills and pathways',{exact:true}),3500); await foc(page.getByRole('checkbox',{name:'Electronics'})); await key('space',2500); await type(page.getByRole('textbox').first(),'An apprenticeship'); await page.waitForTimeout(1500); await enter(B(/come back later/));});
await step('4b check',async()=>{await enter(L(/check your answers/i),3500); await key('Tab');await key('Tab');});
await step('5 grant',async()=>{await enter(L(/^Your applications/)); await enter(L(/^Your grant/)); });
await step('6 report',async()=>{await enter(page.locator('main a[href*="progress-reports/"]').first()); await foc(page.getByRole('textbox').first()); await enter(B(/Send report/),2500); await key('Tab'); await key('Return',900); await state();});
await step('7 out',async()=>{await enter(B('Sign out'),3500);});
});
