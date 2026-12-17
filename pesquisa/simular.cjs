// Executar com Node.js. Lê somente os templates locais de confiança do CRM.
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const assert = require('node:assert/strict')
const crm = process.argv[2] || path.resolve(__dirname, '../../django/crm')
const read = file => fs.readFileSync(path.join(crm, file), 'utf8')
const template = name => read('timers/templates/timers/' + name + '.html')
function extract(html, name) {
  const match = html.match(new RegExp('^( +)function ' + name + '\\([^]*?^\\1}', 'm'))
  assert.ok(match, name)
  return match[0]
}
const base = Date.UTC(2026, 0, 1)
const state = {status:'RUNNING', id:1, last_started_at:new Date(base).toISOString(),
  current_round:1, rounds:3, current_state:'WORK', time_remaining:60, duration:60, interval:10}
const screens = ['timer_run','TV','cast_receiver'].map(name => {
  const html = template(name)
  return vm.runInNewContext(extract(html,'parseDate') + '\n' + extract(html,'getTimerStateAt') + '\ngetTimerStateAt')
})
const show = (screen, ms, s=state) => screens[screen](s, new Date(base + ms))
for (let ms=0; ms<=201000; ms+=10) {
  const results = screens.map((_,i) => JSON.stringify(show(i,ms)))
  assert.equal(new Set(results).size,1,'Divergência em ' + ms)
}
console.log('Concordância em 20.101 instantes com relógio comum')
console.log('Sem descanso, exatamente em 60 s:',show(0,60000,{...state,interval:0}))
async function simulate(outbound, inbound) {
  const arrival = 10200
  const iso = ms => new Date(base + ms).toISOString()
  const data = {...state,server_received_at:iso(arrival-inbound),server_time:iso(arrival-inbound)}
  let now = base + arrival - inbound - outbound
  const ctx = vm.createContext({window:{},Date:class extends Date {static now(){return now}},
    render(){},fetch:async()=>{now=base+arrival;return {ok:true,json:async()=>data}}})
  vm.runInContext(read('crm/static/crm/js/timer_sync.js'),ctx)
  await ctx.window.timerClockFetch('simulado')
  vm.runInContext('let skewOffset=0,activeTimerState;\n'+extract(template('TV'),'updateState'),ctx)
  ctx.updateState(data)
  const tv = vm.runInContext('skewOffset',ctx)
  const tablet = ctx.window.timerSkewOffset
  console.log({outbound,inbound,tv,tablet,ref:show(0,arrival).time_remaining,
    tvSeconds:show(1,arrival+tv).time_remaining,tabletSeconds:show(0,arrival+tablet).time_remaining})
}
function castSample(tabletOffset,up,down){
  const ctx = vm.createContext({clockRequest:base,renderReceiver(){},
    Date:class extends Date {static now(){return base+up+down}}})
  vm.runInContext('let receiverSkewOffset=0,clockSynchronized=false;\n'+
    extract(template('cast_receiver'),'applyClockResponse'),ctx)
  const stamp = base + up + tabletOffset
  ctx.applyClockResponse({sent:base,received:stamp,serverSent:stamp})
  return vm.runInContext('receiverSkewOffset',ctx)
}
;(async()=>{
  for(const pair of [[40,40],[40,2040],[2040,40],[2040,2040]]) await simulate(...pair)
  console.log('Cast, erro em ms', [castSample(0,10,10),castSample(-1000,10,10),castSample(0,10,2010)])
})()
