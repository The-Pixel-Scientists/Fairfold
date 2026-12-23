const r=require('./rig.cjs');
global.go=(fn)=>(async()=>{const {ctx,page,say,key,X}=await r.start(); const k=r.kit(page,say,key);
const L=(n,o={})=>page.getByRole('link',{name:n,...o}).first(), B=(n,o={})=>page.getByRole('button',{name:n,...o}).first();
const step=async(n,f)=>{console.log('\n--- '+n); try{await f();}catch(e){console.log('!! '+String(e).split('\n')[0]);}};
await r.sleep(1200); await fn({ctx,page,say,key,X,L,B,step,...k,sleep:r.sleep}); await ctx.close(); r.end();})().catch(e=>{console.error(e);process.exit(1)});
