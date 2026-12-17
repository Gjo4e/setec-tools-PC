'use strict';
const {app, BrowserWindow, ipcMain, dialog, shell, net} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
let win;
const SETEC_ORIGINS = new Set(['setec.mk', 'www.setec.mk']);
const DEFAULT_SETTINGS = { detailEndpoint: 'https://www.setec.mk/api/medusa/products-with-details-web?handle={handle}', searchEndpoint: '', searchKey: '', months: 24, interestPct: 0 };
function settingsFile() {return path.join(app.getPath('userData'), 'settings.json');}
function loadSettings() {try {const saved=JSON.parse(fs.readFileSync(settingsFile(),'utf8'));return {...DEFAULT_SETTINGS,months:saved.months??24,interestPct:saved.interestPct??0};}catch{return {...DEFAULT_SETTINGS};}}
function validTemplate(value) {
  if (!value) return true;
  try {const u = new URL(value.replaceAll('{handle}', 'demo').replaceAll('{query}', 'demo').replaceAll('{code}', '12345'));
    return u.protocol === 'https:' && (SETEC_ORIGINS.has(u.hostname) || u.hostname.endsWith('.setec.mk')) && !u.username && !u.password;
  } catch {return false;}
}
function cleanSettings(incoming) {
  const s = {...loadSettings()};
  for (const k of []) {
    if (typeof incoming[k] === 'string') {
      const v = incoming[k].trim(); if (!validTemplate(v)) throw new Error('Дозволени се само HTTPS адреси на setec.mk.');
      s[k] = v;
    }
  }
  // No search key is required. The application uses Setec's public search page.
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
const SEARCH_PAGE = 'https://www.setec.mk/search-result?q=';
let merchantWindow = null;
let merchantQueue = Promise.resolve();
function merchantSearch(query) {
  const task=()=>searchMerchantPage(query);
  const result=merchantQueue.then(task,task);
  merchantQueue=result.catch(()=>{});
  return result;
}
async function searchMerchantPage(query) {
  if (!merchantWindow || merchantWindow.isDestroyed()) {
    merchantWindow = new BrowserWindow({show:false,width:1280,height:850,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,partition:'persist:setec-merchant'}});
    merchantWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  }
  const contents=merchantWindow.webContents;
  const url=SEARCH_PAGE+encodeURIComponent(query);
  let loadError=null;
  const onFail=(_e,code,description,validated,isMain)=>{if(isMain)loadError=new Error('Setec страницата не се отвори: '+description);};
  contents.on('did-fail-load',onFail);
  try {
    await contents.loadURL(url);
    if(loadError)throw loadError;
    const script = `(()=>{let found=new Map();for(let a of document.querySelectorAll('a[href*="/products/"]')) {try {
      let u=new URL(a.getAttribute('href'),location.href);
      if(!['setec.mk','www.setec.mk'].includes(u.hostname)||!u.pathname.startsWith('/products/')||found.has(u.pathname))continue;
      let p=a.closest('article,li,[class*="product"],[class*="Product"],[class*="card"],[class*="Card"]')||a.parentElement||a;
      let name=(p.querySelector('h2,h3,h4,[class*="title"],[class*="name"]')?.textContent||a.title||a.textContent||u.pathname.split('/').pop().replace(/-/g,' ')).trim().replace(/\\s+/g,' ').slice(0,220);
      let txt=(p.innerText||'').replace(/\\s+/g,' ');
      let sku=txt.match(/(?:Шифра|SKU)\\s*:?\\s*([0-9]{4,8})/i)?.[1]||'';
      found.set(u.pathname,{handle:u.pathname.split('/').filter(Boolean).pop(),title:name,code:sku});
      if(found.size>=50)break;
    }catch(e){}}return [...found.values()]})()`;
    let hits=[];
    for(let delay of [500,800,1100,1500,2200,3000,4000,5000]){
      await new Promise(resolve=>setTimeout(resolve,delay));
      if(contents.isDestroyed())throw new Error('Setec пребарувањето е прекинато.');
      try {
        const next=await contents.executeJavaScript(script,true);
        if(Array.isArray(next)&&next.length){hits=next;break;}
      }catch(err){if(delay===5000)throw err;}
    }
    if(/^\\d{4,8}$/.test(query)) {
      // An exact SKU can be verified only after loading the product's JSON details.
      return hits;
    }
    return hits;
  }finally{contents.removeListener('did-fail-load',onFail);}
}
async function searchLive(q,s) {
  const hits=await merchantSearch(q);
  if(!hits.length)return [];
  const limit=/^\\d{4,8}$/.test(q)?Math.min(hits.length,25):Math.min(hits.length,30);
  const found=[];
  for(let i=0;i<limit;i+=5){
    const batch=await Promise.allSettled(hits.slice(i,i+5).map(h=>detailFor(h,s)));
    for(const v of batch)if(v.status==='fulfilled'&&(!/^\\d{4,8}$/.test(q)||v.value.code===q))found.push(v.value);
  }
  return found;
}
async function detailFor(hit,s) {
  if(!hit.handle)throw new Error('Недостасува handle за производот.');
  return parseProduct(await fetchJson(s.detailEndpoint,{handle:hit.handle,code:hit.code||'',query:''}));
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
    if (!handle && code && !s.detailEndpoint.includes('{code}')) {const hits=await searchLive(code,s); if(hits.length!==1) throw new Error('Не е пронајден единствен производ за шифрата.'); return hits[0];}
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
    return searchLive(q,s);
    /* Legacy custom search endpoint disabled; browser page is authoritative. */
    /*
    const raw=await fetchJson(s.searchEndpoint,{query:q,code:q,handle:q});
    const results=findProducts(raw).slice(0,70);
    return results.map(p=>{try{return parseProduct(p);}catch{return null;}}).filter(Boolean);*/
  });
  ipcMain.handle('external:open', (_e, url) => {const parsed = new URL(String(url)); if(parsed.protocol !== 'https:' || !SETEC_ORIGINS.has(parsed.hostname)) throw new Error('Недозволена врска.');return shell.openExternal(parsed.toString());});
  createWindow(); app.on('activate',()=>{if (BrowserWindow.getAllWindows().length===0) createWindow();});
});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});