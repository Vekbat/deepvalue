import {comparisonGroups,historicalRows} from "./helpers/comparisons"
import {describe,it,expect,vi} from 'vitest'
import {research,snapshot} from '@/terminal/data'
import * as terminal from '@/terminal/data'
import apd from '@/data/demo/APD.json'
import {dec8} from './fixtures/dec2026'
import {dec8Price,peerEstimate,withDec8Peers} from './helpers/terminalPeers'
import {modelResearch} from './helpers/modelData'
import {GET} from '@/app/api/terminal/route'
import {specialty,findRows,screenReason,split,requestFilter} from '@/terminal/filters'
import {PRECEDENT_LIBRARY} from '@/data/precedents/library'
import {dealStats,outcomes} from '@/terminal/outcomes'
import {quoteStates} from '@/ai/dealExtraction'
import {checkMemo} from '@/ai/memoText'
import {changes,restore,fresh} from '@/terminal/preferences'
vi.mock('server-only',()=>({}))
describe('saved terminal',()=>{
it('screens with named fields and excludes missing values',async()=>{
const s=await snapshot()
expect(historicalRows.filter(r=>split(r)!==null)).toHaveLength(386)
expect(historicalRows.filter(split)).toHaveLength(131)
const expected=comparisonGroups(s.rows)
expect(s.rows.filter(r=>split(r)!==null)).toHaveLength(expected.eligible)
expect(s.rows.filter(split).map(r=>r.ticker)).toEqual(expected.opposite.map(r=>r.ticker))
const nonnegative = {...specialty,minGrowth:'0'}
expect(requestFilter('Specialty chemicals up to 15x')).toEqual(specialty)
expect(findRows(s.rows,specialty,{}).filter(r=>!screenReason(r,specialty)).map(r=>r.ticker).sort()).toEqual(['ALB','LYB','PPG'])
expect(requestFilter('Find specialty chemicals at or below 15x EV / LTM EBITDA with nonnegative sales growth in the latest fiscal year.')).toEqual(nonnegative)
expect(requestFilter('sales growth last month')).toBeNull()
expect(findRows(s.rows,nonnegative,{}).filter(r=>!screenReason(r,nonnegative)).map(r=>r.ticker)).toEqual(['PPG'])
expect(screenReason({...s.rows[0],growth:null,evEbitda:14},nonnegative)).toBe('Missing growth')
expect(changes(s.rows,{key:s.key,date:s.date,rows:s.rows})).toEqual([])
expect(restore('bad',new URLSearchParams())).toEqual(fresh)
},30000)
it('reconciles Air Products with the stored business inputs and filing provenance',async()=>{
const d=await modelResearch('APD')
expect(d?.peers?.sets[0].price).toBeCloseTo(peerEstimate('APD').price,6)
expect(d?.peers?.sets.find(r=>r.excluded==='LIN')?.price).toBeCloseTo(peerEstimate('APD','LIN').price,2)
const set=(await withDec8Peers('APD',research))?.peers?.sets
expect(set?.[0].price).toBeCloseTo(((19.2187003265+20.0840989165)/2*4697.1-13841.9)/222.693409,6)
expect(set?.find(r=>r.excluded==='LIN')?.price).toBeCloseTo(361.46,2)
expect(d?.history.at(-1)?.capex?.value).toBe(-4203900000)
expect(d?.docs.some(f=>f.url.includes('000000296926000050'))).toBe(true)
expect((await research('JPM'))?.peers).toBeNull()
})
it('keeps unverified deals out of completions',()=>{
const group=PRECEDENT_LIBRARY.deals.filter(d=>d.industryGroup==='Chemicals')
expect(dealStats(group)).toEqual({ev:'15.15x (6)',premium:'29.05% (4)'})
const closed=group.filter(d=>outcomes[d.id]?.status==='Completed')
expect(closed).toHaveLength(6)
expect(dealStats(closed)).toEqual({ev:'14.99x (5)',premium:'25.10% (3)'})
expect(dealStats(closed.slice(0,2)).ev).toContain('Insufficient')
})
it('rejects stale snapshots, handles missing and returns typed quotes',async()=>{
const get=(s:string)=>GET(new Request('https://example.test/api/terminal?symbols='+s))
expect((await get('../test')).status).toBe(400)
expect((await get('APD&snapshot=stale')).status).toBe(409)
const data=await(await get('APD,MISSING')).json()
expect(data.date).toBe(apd.quote.asOf)
expect(data.results[0].price).toBe(apd.quote.price)
expect(data.results[1].error).toBeTruthy()
const saved=await snapshot()
const row=saved.rows.find(r=>r.ticker==='APD')!
const loader=vi.spyOn(terminal,'snapshot').mockResolvedValueOnce({
  ...saved,key:'dec8',date:dec8,rows:[{...row,price:dec8Price('APD')}],
})
try {
  const historical=await(await get('APD,MISSING')).json()
  expect(historical.results[0].price).toBe(310.55)
  expect(historical.results[1].error).toBeTruthy()
} finally {
  loader.mockRestore()
}
},30000)
it('rejects swapped claim meanings',()=>{
expect(quoteStates('premiumPercent',25,'A price of $25 per share')).toBe(false)
expect(quoteStates('enterpriseValueMillions',3000,'An equity value of $3 billion')).toBe(false)
const m=checkMemo({headline:'WACC is 11.5% in FY2024.',summary:'',sections:[],caveats:[]},{company:'Example',ticker:'EX',asOf:'2026-12-08',facts:[{label:'FY2025 gross margin',value:'11.5%'}]})
expect(m.unsupported).toEqual(['11.5%'])
})
})
