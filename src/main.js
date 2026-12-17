'use strict';
const {app, BrowserWindow, ipcMain, dialog, shell, net} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
let win;
const SETEC_ORIGINS = new Set(['setec.mk', 'www.setec.mk']);
const DEFAULT_SETTINGS = { detailEndpoint: 'https://www.setec.mk/api/medusa/products-with-details-web?handle={handle}', searchEndpoint: '', searchKey: '', months: 24, interestPct: 0 };
function settingsFile() {return path.join(app.getPath('userData'), 'settings.json');}
function loadSettings() {try {const s = {...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))}; if (!s.detailEndpoint) s.detailEndpoint = DEFAULT_SETTINGS.detailEndpoint; return s;} catch {return {...DEFAULT_SETTINGS};}}
function validTemplate(value) {
  if (!value) return true;
  try {const u = new URL(value.replaceAll('{handle}', 'demo').replaceAll('{query}', 'demo').replaceAll('{code}', '12345'));
    return u.protocol === 'https:' && (SETEC_ORIGINS.has(u.hostname) || u.hostname.endsWith('.setec.mk')) && !u.username && !u.password;
  } catch {return false;}
}
function cleanSettings(incoming) {
  const s = {...loadSettings()};
  for (const k of ['detailEndpoint', 'searchEndpoint']) {
    if (typeof incoming[k] === 'string') {
      const v = incoming[k].trim(); if (!validTemplate(v)) throw new Error('Дозволени се само HTTPS адреси на setec.mk.');
      s[k] = v;
    }
  }
  if (typeof incoming.searchKey === 'string') s.searchKey = incoming.searchKey.trim();
  for (const k of ['months', 'interestPct']) if (Number.isFinite(Number(incoming[k]))) s[k] = Number(incoming[k]);
  if (!Number.isInteger(s.months) || s.months < 1 || s.months > 120) throw new Error('Број на рати: од 1 до 120.');
  if (s.interestPct < 0 || s.interestPct > 100) throw new Error('Камата: од 0 до 100%.');
  return s;
}
function getSample() {return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'example-response.json'), 'utf8'));}
async function fetchJson(template, vars) {
  let url = template;
  for (const [k,v] of Object.entries(vars)) url = url.replaceAll(`{${k}}`, encodeURIComponent(String(v)));
  if (!validTemplate(url)) throw new Error('Неважечка Setec HTTPS адреса.');
  const controller = new AbortController(); const timeout = setTimeout(()=>controller.abort(), 18000);
  try {
    const result = await net.fetch(url, {method:'GET', headers:{Accept:'application/json'}, signal:controller.signal});
    if (!result.ok) throw new Error('Setec серверот одговори со HTTP ' + result.status);
    const raw = await result.text();
    if (raw.length > 3_000_000) throw new Error('Премногу голем одговор.');
    try {return JSON.parse(raw);} catch {throw new Error('Одговорот не е JSON. Провери го Network Request URL.');}
  } finally {clearTimeout(timeout);}
}
function parseProduct(input) {
  const p = input?.product || input?.data?.product || input;
  if (!p || typeof p !== 'object' || !p.title && !p.name) throw new Error('Во одговорот не е пронајден производ.');
  const variants = Array.isArray(p.variants) ? p.variants : [];
  const variant = variants[0] || {};
  const prices = variant.calculated_price || {};
  const club = p.price_lists?.find(row=>row.price_list?.role === 'club')?.prices?.amount;
  const levels = variants.flatMap(v => (v.inventory || []).flatMap(i => i.location_levels || []));
  const stock = levels.flatMap(level => {
    const channels = (level.stock_locations || []).flatMap(loc => loc.sales_channels || []);
    return channels.map(channel => ({name:String(channel.name || 'Непозната локација'), quantity: Number(level.available_quantity) || 0}));
  });
  const byName = new Map();
  for (const x of stock) byName.set(x.name, (byName.get(x.name) || 0) + x.quantity);
  return {
    id: String(p.id || p.external_id || p.handle || ''), code: String(p.external_id || ''),
    title: String(p.title || p.name), handle: String(p.handle || ''),
    description: String(p.description || ''),
    image: [p.thumbnail, ...(p.images || []).map(i=>i.url)].find(v => typeof v === 'string' && /^https:\/\//.test(v)) || '',
    category: String(p.categories?.at(-1)?.name || ''), brand: String(p.product_extra_details?.manufacturer?.name || ''),
    warrantyMonths: p.product_extra_details?.output_warranty ?? null,
    price: Number(club ?? prices.calculated_amount ?? p.price ?? 0),
    regularPrice: Number(prices.original_amount ?? club ?? p.price ?? 0),
    attributes: (p.attributes || []).filter(a=>a.name && a.value).map(a=>({name:String(a.name),value:String(a.value)})),
    stock: [...byName].map(([name,quantity])=>({name,quantity})), stockKnown: levels.length > 0,
    fetchedAt: new Date().toISOString(), source: 'live'
  };
}
async function searchLive(q,s) {
  if (!s.searchKey) throw new Error('Внеси го Meilisearch search клучот во Поставки.');
  const response=await net.fetch('https://search.sp.solslab.dev/indexes/products/search',{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json',Authorization:'Bearer '+s.searchKey,Origin:'https://www.setec.mk',Referer:'https://www.setec.mk/'},body:JSON.stringify({q,limit:30,offset:0,filter:"status = 'published' AND is_web_active = 'true'",matchingStrategy:'all'}),signal:AbortSignal.timeout(18000)});
  if(!response.ok) throw new Error('Search HTTP '+response.status);
  const raw=await response.json();
  let hits=findProducts(raw);
  if(/^\d{4,8}$/.test(q)) hits=hits.filter(p=>String(p.external_id||p.code||p.sku||'')===q || (p.variants||[]).some(v=>String(v.sku||'')===q));
  return hits;
}
async function detailFor(hit,s) {
  if(!hit.handle) throw new Error('Недостасува handle за производот.');
  return parseProduct(await fetchJson(s.detailEndpoint,{handle:hit.handle,code:hit.external_id||'',query:''}));
}
function findProducts(raw) {
  if (Array.isArray(raw)) return raw;
  for (const v of [raw.products,raw.data?.products,raw.results,raw.data?.results,raw.hits]) if (Array.isArray(v)) return v;
  return [raw];
}
function createWindow() {
  win = new BrowserWindow({width:1480,height:920,minWidth:1030,minHeight:690,backgroundColor:'#080f1f',title:'Setec Tools — Windows',
    webPreferences:{preload:path.join(__dirname,'preload.js'),nodeIntegration:false,contextIsolation:true,sandbox:true}});
  win.removeMenu(); win.loadFile(path.join(__dirname,'index.html'));
  win.webContents.setWindowOpenHandler(({url}) => {if (/^https:\/\/(www\.)?setec\.mk\//.test(url)) shell.openExternal(url);return {action:'deny'};});
  win.webContents.on('will-navigate',e=>e.preventDefault());
}
app.whenReady().then(()=>{
  ipcMain.handle('settings:get',()=>loadSettings());
  ipcMain.handle('settings:save',(_e,data)=>{const s=cleanSettings(data || {});fs.writeFileSync(settingsFile(),JSON.stringify(s,null,2));return s;});
  ipcMain.handle('sample:get',()=>({...parseProduct(getSample()),source:'sample'}));
  ipcMain.handle('product:lookup',async (_e,input)=>{
    const code=String(input?.code || '').trim();const handle=String(input?.handle || '').trim();
    if (code.length > 120 || handle.length > 200) throw new Error('Пребарувањето е предолго.');
    const s=loadSettings();if (!s.detailEndpoint) throw new Error('За читање во живо постави Detail Request URL во Поставки (од Network → Fetch/XHR).');
    if (!handle && code && !s.detailEndpoint.includes('{code}')) {const hits=await searchLive(code,s); if(hits.length!==1) throw new Error('Не е пронајден единствен производ за шифрата.'); return detailFor(hits[0],s);}
    const response = await fetchJson(s.detailEndpoint,{code,handle:handle || code,query:code});
    const product=parseProduct(response);
    if (code && product.code && /^\d+$/.test(code) && product.code !== code) throw new Error('Одговорот е за друга шифра ('+product.code+'). Провери го URL шаблонот.');
    return product;
  });
  ipcMain.handle('product:search',async (_e,query)=>{
    const q=String(query || '').trim();if (!q || q.length > 120) throw new Error('Внеси валиден назив или шифра.');
    const s=loadSettings();
    if (/^\d{4,8}$/.test(q) && s.detailEndpoint && s.detailEndpoint.includes('{code}')) {
      const product=parseProduct(await fetchJson(s.detailEndpoint,{code:q,handle:q,query:q}));
      if (product.code !== q) throw new Error('Пронајден е друг производ.');return [product];
    }
    if (!s.searchEndpoint) {const hits=await searchLive(q,s); const out=[]; for(let i=0;i<hits.length;i+=5){const batch=await Promise.allSettled(hits.slice(i,i+5).map(h=>detailFor(h,s))); for(const x of batch) if(x.status==='fulfilled') out.push(x.value); } if(hits.length&&!out.length) throw new Error('Не може да се прочитаат деталите од Setec.'); return out;}
    const raw=await fetchJson(s.searchEndpoint,{query:q,code:q,handle:q});
    const results=findProducts(raw).slice(0,70);
    return results.map(p=>{try{return parseProduct(p);}catch{return null;}}).filter(Boolean);
  });
  ipcMain.handle('external:open', (_e, url) => {const parsed = new URL(String(url)); if(parsed.protocol !== 'https:' || !SETEC_ORIGINS.has(parsed.hostname)) throw new Error('Недозволена врска.');return shell.openExternal(parsed.toString());});
  createWindow(); app.on('activate',()=>{if (BrowserWindow.getAllWindows().length===0) createWindow();});
});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});