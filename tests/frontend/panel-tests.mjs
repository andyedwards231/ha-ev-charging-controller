import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {existsSync,readFileSync,mkdirSync} from 'node:fs';
import {createServer} from 'node:http';

const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
mkdirSync(new URL('./artifacts/',import.meta.url),{recursive:true});

async function withPage(run,viewport={width:1487,height:1058},query='') {
  const files={
    '/panel-preview.html':'./panel-preview.html',
    '/custom_components/ev_charge_controller/frontend/ev-charge-panel.js':'../../custom_components/ev_charge_controller/frontend/ev-charge-panel.js',
    '/custom_components/ev_charge_controller/frontend/figtree.woff2':'../../custom_components/ev_charge_controller/frontend/figtree.woff2',
  };
  const server=createServer((request,response)=>{
    const path=files[new URL(request.url,'http://localhost').pathname];
    if(!path){response.writeHead(404).end();return;}
    response.setHeader('Content-Type',path.endsWith('.js')?'text/javascript':path.endsWith('.woff2')?'font/woff2':'text/html');
    response.end(readFileSync(new URL(path,import.meta.url)));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({headless:true,...(existsSync(chrome)?{executablePath:chrome}:{})});
  try {
    const page=await browser.newPage({viewport});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/panel-preview.html${query}`);
    await page.locator('ev-charge-panel').waitFor();
    await run(page);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
}

const DESKTOP={width:1487,height:1058};
const shot=(page,name)=>page.screenshot({path:new URL(`./artifacts/${name}.png`,import.meta.url).pathname,fullPage:true});
const press=(panel,action,value)=>panel.locator(`[data-do="${action}"]${value===undefined?'':`[data-value="${value}"]`}:visible`).first().click();
const by=(panel,label)=>panel.getByRole('button',{name:label,exact:true}).click();
const calls=page=>page.evaluate(()=>serviceCalls);
const saved=(page,count=1)=>page.waitForFunction(n=>serviceCalls.length>=n,count,{timeout:3000});
const text=async panel=>(await panel.locator('.page').textContent()).replace(/\s+/g,' ');
const set=(page,...args)=>page.evaluate(args=>preview.set(...args),args);
const openPlan=async panel=>{await panel.locator('.status').waitFor();await press(panel,'tab','plan');};

test('the page shows the battery, plan, prices and cost without calling any service',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await panel.locator('.status').waitFor();
  const shown=await text(panel);
  assert.match(shown,/Battery61%/);
  assert.match(shown,/Target100%/);
  assert.match(shown,/Electricity1\.3p/);
  assert.match(shown,/Charger5\.5 kW/);
  assert.match(shown,/Charging now/);
  assert.match(shown,/£0\.26for 25 kWh/);
  assert.match(shown,/Planned to 96% so far.*when more prices come out/);
  assert.match(shown,/Plugged in.*24 A, 5\.5 kW/);
  assert.match(shown,/Prices not out yet/);
  assert.deepEqual(await calls(page),[]);
  await shot(page,'panel-now-dark');
},DESKTOP,'?capture=1'));

test('the list joins periods that follow on and adds up their cost',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await press(panel,'view','list');
  const rows=panel.locator('.list>div');
  assert.equal(await rows.count(),2,'nine half hours make two periods');
  const first=(await rows.first().textContent()).replace(/\s+/g,' ');
  assert.match(first,/11:30 – 15:30/);
  assert.match(first,/−0\.2p–1\.9p/);
  assert.match(first,/4h/);
  assert.match(first,/£0\.25/);
}));

test('a covered target compares the plan with starting now and shows the time to spare',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await panel.locator('.status').waitFor();
  await page.evaluate(()=>{const plan=hass.states[preview.ids.plan].attributes;const slot={...plan.rates[21],grid_energy_kwh:2.76},last={...plan.rates[22],grid_energy_kwh:2.76};
    preview.set('plan',null,{forecast_schedule:[slot,last],forecast_series:[{time:plan.rates[0].start,soc:61},{time:slot.start,soc:61},{time:last.end,soc:68.7}],forecast_soc:68.7,forecast_cost:.096,forecast_grid_energy_kwh:5.52,forecast_shortfall_kwh:0,forecast_completion:last.end,rates_complete:true});
    preview.set('target_percent','68');preview.set('status','Waiting for selected slot',{observed_charging:false});});
  const shown=await text(panel);
  assert.match(shown,/Charging at 22:00/);
  assert.match(shown,/This plan£0\.10Starting now£0\.07/);
  assert.match(shown,/Reaches 68%23:0010h to spare/,'the clocks go back that night');
  assert.doesNotMatch(shown,/so far/);
}));

test('several taps are saved together, with only the settings that changed',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await openPlan(panel);
  await by(panel,'Lower target');
  await by(panel,'Lower target');
  await by(panel,'Raise price limit');
  await panel.getByRole('switch',{name:'Never charge above the price limit'}).click();
  assert.match(await text(panel),/Charge to90%/);
  assert.deepEqual(await calls(page),[]);
  await saved(page);
  assert.deepEqual(await calls(page),[{domain:'ev_charge_controller',service:'set_request',data:{config_entry_id:'preview-controller',target_percent:90,max_cheap_rate:2.5,hard_price_ceiling:true}}]);
  assert.match(await text(panel),/Charge to90%/);
  assert.match(await text(panel),/Stick to the limitAlways/);
  await shot(page,'panel-plan-dark');
},DESKTOP,'?capture=1'));

test('changing only the price limit does not restart a finished request',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await openPlan(panel);
  await by(panel,'Lower price limit');
  await saved(page);
  assert.deepEqual((await calls(page))[0].data,{config_entry_id:'preview-controller',max_cheap_rate:1.5});
}));

test('the ready-by day and time are sent as local time across a clock change',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await openPlan(panel);
  assert.match(await text(panel),/Sunday 25 OctoberReady by−08:00/,'08:00 UTC is 08:00 once the clocks have gone back');
  await by(panel,'Earlier');
  await saved(page);
  assert.equal((await calls(page))[0].data.deadline,'2026-10-25T07:30');
  assert.match(await text(panel),/Ready by−07:30/);
  await by(panel,'Ready by Tuesday 27 October');
  await saved(page,2);
  assert.equal((await calls(page))[1].data.deadline,'2026-10-27T07:30');
  await by(panel,'Ready by Saturday 24 October');
  await saved(page,3);
  assert.equal((await calls(page))[2].data.deadline,'2026-10-24T12:30','07:30 today has gone, so it is an hour from now');
  assert.equal(await panel.locator('.l24[aria-pressed=true]').count(),1);
}));

test('a ready-by time that has passed asks for a new one',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await panel.locator('.status').waitFor();
  await set(page,'deadline','2026-10-20T16:00:00Z');
  assert.match(await text(panel),/Choose when you next need the car.*20 October, so nothing is planned/);
  await by(panel,'Set a time');
  assert.match(await text(panel),/No day chosen/);
  await by(panel,'Ready by Monday 26 October');
  await saved(page);
  assert.equal((await calls(page))[0].data.deadline,'2026-10-26T17:00');
  assert.doesNotMatch(await text(panel),/Choose when/);
}));

test('"Ready by" waits for a time before it is saved',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await openPlan(panel);
  await page.evaluate(()=>{preview.set('mode','flexible');preview.set('deadline','unknown');});
  await press(panel,'mode','deadline');
  await page.waitForTimeout(900);
  assert.deepEqual(await calls(page),[]);
  await by(panel,'Ready by Monday 26 October');
  await saved(page);
  assert.deepEqual((await calls(page))[0].data,{config_entry_id:'preview-controller',mode:'deadline',deadline:'2026-10-26T08:00'});
}));

test('a finished request can be planned again',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await panel.locator('.status').waitFor();
  await set(page,'plan',null,{forecast_schedule:[],forecast_basis:'The deadline request is complete; the forecast stays flat until the request changes.'});
  await by(panel,'Plan another');
  assert.deepEqual((await calls(page))[0],{domain:'ev_charge_controller',service:'set_request',data:{config_entry_id:'preview-controller',target_percent:100}});
}));

test('each way of charging shows only the settings it uses',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await openPlan(panel);
  await press(panel,'mode','cheap_top_up');
  assert.equal(await panel.getByRole('button',{name:'Raise target'}).count(),0);
  assert.equal(await panel.getByRole('button',{name:'Later',exact:true}).count(),0);
  assert.match(await text(panel),/The car’s own limit/);
  await press(panel,'mode','flexible');
  assert.equal(await panel.getByRole('button',{name:'Raise target'}).count(),1);
  assert.equal(await panel.getByRole('button',{name:'Later',exact:true}).count(),0);
  await saved(page);
  assert.deepEqual((await calls(page)).map(call=>call.data.mode),['flexible']);
}));

test('a refused save goes back to the saved value and says why',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await openPlan(panel);
  await page.evaluate(()=>{window.rejectNextSave=true;});
  await by(panel,'Lower target');
  await panel.locator('.toast').getByText('Mock save rejected').waitFor();
  assert.match(await text(panel),/Charge to100%/);
}));

test('a change stays on screen until Home Assistant confirms it, through other updates',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await openPlan(panel);
  await page.locator('#delay').click();
  await by(panel,'Lower target');
  await page.evaluate(()=>preview.replaceStatusSoc(62));
  await saved(page);
  assert.match(await text(panel),/Charge to95%.*Now 62%/);
  await page.locator('#ack').click();
  assert.match(await text(panel),/Charge to95%/);
  await set(page,'target_percent','70');
  assert.match(await text(panel),/Charge to70%/,'a later change made elsewhere is shown');
}));

test('leaving the page saves a change straight away',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await openPlan(panel);
  await by(panel,'Lower target');
  await panel.evaluate(el=>el.remove());
  assert.equal((await calls(page))[0].data.target_percent,95);
}));

test('switches act once, on this controller only',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await panel.locator('.status').waitFor();
  await set(page,'status',null,{manual_hold_until:'2026-10-24T13:00:00Z',observed_charging:false});
  assert.match(await text(panel),/Stopped by hand until 14:00/);
  await by(panel,'Resume');
  await by(panel,'Boost');
  await panel.getByRole('button',{name:/Stop boost/}).waitFor();
  await by(panel,'Auto');
  await by(panel,'Paused');
  await press(panel,'tab','plan');
  await panel.getByRole('switch',{name:'Watch only'}).click();
  assert.deepEqual((await calls(page)).map(({domain,service,data})=>[domain,service,data.entity_id]),[
    ['button','press','button.ev_charge_controller_resume'],
    ['switch','turn_on','switch.ev_charge_controller_boost'],
    ['switch','turn_off','switch.ev_charge_controller_automatic_control'],
    ['switch','turn_on','switch.ev_charge_controller_monitoring_only'],
  ]);
  assert.match(await text(panel),/Watching only/);
}));

test('a failed command is an alert with a way to try again',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await panel.locator('.status').waitFor();
  await set(page,'status','Command failed',{reason:'No <b>charging</b> feedback after 3 tries. Price coverage: x',observed_charging:false});
  assert.match(await panel.getByRole('alert').textContent(),/No <b>charging<\/b> feedback after 3 tries\.Try again/);
  await by(panel,'Try again');
  assert.equal((await calls(page))[0].data.entity_id,'button.ev_charge_controller_resume');
}));

test('missing readings, unplugged, away and a low car limit are explained',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await panel.locator('.status').waitFor();
  await set(page,'status',null,{car_limit:80});
  assert.match(await text(panel),/The car stops at 80%/);
  await set(page,'status','Unplugged',{connected:false,observed_charging:false});
  assert.match(await panel.locator('.status').textContent(),/Unplugged/);
  assert.equal(await panel.getByRole('button',{name:'Boost'}).isDisabled(),true);
  await set(page,'status','Away',{connected:true,home:false});
  assert.match(await panel.locator('.status').textContent(),/Away from home/);
  await set(page,'status','Battery data unavailable',{home:true,soc:null,reason:'Target charging is suspended until battery data is valid.'});
  await set(page,'plan',null,{forecast_series:[],forecast_schedule:[],forecast_soc:null,forecast_cost:null,forecast_basis:'Waiting for a fresh battery reading.'});
  const shown=await text(panel);
  assert.match(shown,/Target charging is suspended until battery data is valid/);
  assert.match(shown,/Waiting for a fresh battery reading/);
  assert.doesNotMatch(shown,/NaN|undefined|null/);
  await set(page,'status','unavailable');
  assert.match(await text(panel),/Charging data is unavailable/);
}));

test('reading the chart gives the battery and price at that time',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await panel.locator('[data-plot]').hover({position:{x:3,y:80}});
  assert.match(await panel.locator('.tip').textContent(),/11:3\dBattery 6[12]%Electricity 1\.3pCharging/);
  await panel.locator('.fig').first().hover();
  assert.equal(await panel.locator('.tip').count(),0);
}));

test('light and dark follow Home Assistant until a choice is made, which is then kept',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await panel.locator('.status').waitFor();
  const dark=()=>page.locator('ev-charge-panel').evaluate(el=>el.hasAttribute('dark'));
  const ground=()=>page.locator('ev-charge-panel').evaluate(el=>getComputedStyle(el).backgroundColor);
  assert.equal(await dark(),true);
  await page.evaluate(()=>{hass.themes={darkMode:false};preview.refresh();});
  assert.equal(await dark(),false);
  assert.equal(await ground(),'rgb(238, 242, 241)');
  await by(panel,'Switch to dark mode');
  assert.equal(await dark(),true);
  assert.equal(await ground(),'rgb(15, 24, 23)');
  await by(panel,'Switch to light mode');
  await page.reload();
  await panel.locator('.status').waitFor();
  assert.equal(await page.evaluate(()=>hass.themes.darkMode),true);
  assert.equal(await dark(),false,'the saved choice wins over Home Assistant');
  await shot(page,'panel-now-light');
},DESKTOP,'?capture=1'));

test('the switch still works when the browser blocks storage',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await panel.locator('.status').waitFor();
  await page.evaluate(()=>Object.defineProperty(window,'localStorage',{get(){throw new Error('blocked');}}));
  await by(panel,'Switch to light mode');
  await page.evaluate(()=>preview.replaceStatusSoc(63));
  assert.equal(await panel.evaluate(el=>el.hasAttribute('dark')),false);
}));

test('no controller and a failed lookup each say what to do',()=>withPage(async page=>{
  await page.locator('ev-charge-panel').getByText('No EV Charge Controller found').waitFor();
},DESKTOP,'?scenario=empty').then(()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await panel.getByText('The controller couldn’t be loaded').waitFor();
  await page.evaluate(()=>{preview.registryFails=false;});
  await by(panel,'Try again');
  await panel.locator('.status').waitFor();
},DESKTOP,'?scenario=error')));

test('several cars can be chosen between, each with its own settings',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await panel.locator('[data-controller]').selectOption('second-controller');
  assert.match(await text(panel),/Battery43%/);
  await press(panel,'tab','plan');
  await by(panel,'Raise price limit');
  await saved(page);
  assert.deepEqual((await calls(page))[0].data,{config_entry_id:'second-controller',max_cheap_rate:6.5});
},DESKTOP,'?scenario=second'));

test('unrelated updates leave the page alone and related ones keep keyboard focus',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await openPlan(panel);
  await panel.getByRole('button',{name:'Lower target'}).focus();
  const result=await panel.evaluate(el=>{
    let changes=0;const watcher=new MutationObserver(list=>{changes+=list.length;});
    watcher.observe(el.shadowRoot,{subtree:true,childList:true,attributes:true,characterData:true});
    el.hass={...hass,states:{...hass.states,'sensor.unrelated':{entity_id:'sensor.unrelated',state:'1',attributes:{}}}};
    changes+=watcher.takeRecords().length;const before=el.shadowRoot.activeElement;
    preview.replaceStatusSoc(62);
    return {changes,kept:before===el.shadowRoot.activeElement&&before.getAttribute('aria-label')==='Lower target'};
  });
  assert.deepEqual(result,{changes:0,kept:true});
}));

for(const [width,theme] of [[1024,'dark'],[390,'dark'],[320,'light']]) test(`both pages fit ${width}px`,()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await page.evaluate(()=>{document.querySelector('.shell').style.gridTemplateColumns='minmax(0,1fr)';document.querySelector('aside').style.display='none';panel.narrow=true;});
  await panel.locator('.status').waitFor();
  if(theme==='light')await by(panel,'Switch to light mode');
  for(const tab of ['now','plan']){
    await press(panel,'tab',tab);
    const wide=await panel.evaluate(el=>{const edge=el.getBoundingClientRect().right;return [...el.shadowRoot.querySelectorAll('button,.card,b,strong,.tag')].filter(item=>item.offsetParent&&!item.closest('.l24')&&item.getBoundingClientRect().right>edge+0.5).map(item=>item.className||item.textContent);});
    assert.deepEqual(wide,[],`${tab} at ${width}px`);
    await shot(page,`panel-${tab}-${width}-${theme}`);
  }
},{width,height:844},'?capture=1'));

test('registry discovery recovers when Home Assistant replaces its connection',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await panel.getByText('The controller couldn’t be loaded').waitFor();
  await page.evaluate(()=>preview.replaceConnectionAndRecover());
  await panel.locator('.status').waitFor();
  assert.ok(await page.evaluate(()=>preview.discoveryCalls)>=2);
  assert.ok(await page.evaluate(()=>preview.callbacks.size)>=1);
} , {width:1487,height:1058}, '?scenario=error'));

test('registry event burst triggers a bounded number of discovery requests',()=>withPage(async page=>{
  await page.waitForFunction(()=>preview.callbacks.size>0&&preview.registryCompleteCalls===1);
  const before=await page.evaluate(()=>preview.discoveryCalls);
  await page.evaluate(()=>{for(let i=0;i<50;i++)preview.emit(`sensor.registry_burst_${i}`);});
  await page.waitForFunction(count=>preview.registryCompleteCalls>count,before,{timeout:1500});
  const after=await page.evaluate(()=>preview.discoveryCalls);
  assert.ok(after>before,'the event burst should refresh registry discovery');
  assert.ok(after-before<=2,`50 events should coalesce to at most two requests; got ${after-before}`);
}));

test('registry event during initial discovery triggers a follow-up after the stale response',()=>withPage(async page=>{
  await page.waitForFunction(()=>preview.discoveryCalls===1&&preview.callbacks.size>0);
  await page.evaluate(()=>{
    preview.extraRegistryEntries=[{entity_id:'sensor.ev_charge_controller_second_status',platform:'ev_charge_controller',config_entry_id:'second-controller',unique_id:'second-controller_status'}];
    preview.emit('entity_registry_updated');
    preview.releaseFirstRegistry();
  });
  const selector=page.locator('ev-charge-panel [data-controller]');
  await selector.waitFor();
  await page.waitForFunction(()=>preview.registryCompleteCalls>=2);
  assert.equal(await page.evaluate(()=>preview.discoveryCalls),2);
  assert.ok((await selector.locator('option').evaluateAll(options=>options.map(option=>option.value))).includes('second-controller'));
} , {width:1487,height:1058}, '?scenario=inflight'));

test('unrelated state updates do not rediscover entities and disconnect unsubscribes',()=>withPage(async page=>{
  const panel=page.locator('ev-charge-panel');
  await panel.locator('.status').waitFor();
  const discoveries=await page.evaluate(()=>preview.discoveryCalls);
  for(let i=0;i<5;i++) await page.evaluate(i=>{const el=document.querySelector('ev-charge-panel');el.hass={...hass,states:{...hass.states,[`sensor.unrelated_${i}`]:{entity_id:`sensor.unrelated_${i}`,state:String(i),attributes:{}}}};},i);
  assert.equal(await page.evaluate(()=>preview.discoveryCalls),discoveries);
  await panel.evaluate(el=>el.remove());
  await page.waitForFunction(()=>unsubscribeCalls===1);
  assert.equal(await page.evaluate(()=>preview.callbacks.size),0);
}));
