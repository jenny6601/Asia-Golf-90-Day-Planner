import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const root=path.resolve("app-data-preview");
const types={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".json":"application/json; charset=utf-8",".css":"text/css; charset=utf-8"};
const registry=JSON.parse(fs.readFileSync(path.join(root,"full-app/config/global/weather-subregions.json"),"utf8"));
const targets=registry.countries.flatMap(country=>(country.subregions||[]).map(subregion=>({
 countryCode:country.countryCode,countryNameZh:country.countryNameZh,
 region:subregion.regionDisplayName||subregion.region,
 label:subregion.label||subregion.subregion||subregion.id,id:subregion.id
})));
if(targets.length!==80)throw new Error(`Expected 80 App subregions, found ${targets.length}`);
const server=http.createServer((req,res)=>{
 const pathname=decodeURIComponent(new URL(req.url,"http://localhost").pathname);
 const relative=pathname==="/"?"/index.html":pathname;
 const file=path.resolve(root,"."+relative);
 if(!file.startsWith(root+path.sep)){res.writeHead(403);return res.end("Forbidden")}
 fs.readFile(file,(err,body)=>{if(err){res.writeHead(404);return res.end("Not found: "+relative)}
  res.writeHead(200,{"content-type":types[path.extname(file)]||"application/octet-stream"});res.end(body)});
});
await new Promise(resolve=>server.listen(4174,"127.0.0.1",resolve));
const browser=await chromium.launch({headless:true});
const page=await browser.newPage();
const errors=[],dataResponses=[];
page.on("pageerror",e=>errors.push(e.message));
page.on("response",response=>{
 if(response.url().includes("asia-80-region-monthly-top3-display-policy.json"))
  dataResponses.push({url:response.url(),status:response.status()});
});
page.on("console",msg=>{if(msg.type()==="error"&&!msg.text().includes("net::ERR_FAILED"))errors.push(msg.text())});
await page.route("**/*",route=>{
 const url=new URL(route.request().url());
 if(url.hostname==="127.0.0.1"||url.hostname==="localhost")return route.continue();
 return route.abort();
});
const results=[];
async function clickMatching(locator,expected,extract){
 const values=await locator.evaluateAll((els,mode)=>els.map(el=>mode==="strong"?(el.querySelector("strong")?.innerText||""):el.innerText),extract);
 const index=values.findIndex(value=>extract==="strong"?value.trim()===expected:value.includes(expected));
 if(index<0)throw new Error(`Cannot find App option: ${expected}; available=${values.join(" | ")}`);
 await locator.nth(index).click();
}
try{
 for(let index=0;index<targets.length;index++){
  const target=targets[index];
  await page.goto("http://127.0.0.1:4174/full-app/index.html",{waitUntil:"domcontentloaded"});
  await page.waitForSelector(".overview-tile",{timeout:15000});
  await clickMatching(page.locator(".overview-tile"),target.countryNameZh,"text");
  await page.waitForSelector(".region-choice:not(.subregion-choice)",{timeout:12000});
  await clickMatching(page.locator(".region-choice:not(.subregion-choice)"),target.region,"text");
  await page.waitForSelector(".subregion-choice",{timeout:12000});
  await clickMatching(page.locator(".subregion-choice"),target.label,"strong");
  await page.waitForSelector(".monthly-analysis-open",{timeout:20000});
  await page.locator(".monthly-analysis-open").first().click();
  await page.waitForSelector(".monthly-top3-app-panel",{timeout:12000});
  await page.waitForSelector(".monthly-top3-month-select",{state:"visible",timeout:12000});
  await page.waitForFunction(()=>{const select=document.querySelector(".monthly-top3-month-select");return !!select&&select.options.length===3;},undefined,{timeout:12000}).catch(async error=>{
   const diagnostic=await page.locator(".monthly-top3-app-panel").innerText().catch(()=>"(panel missing)");
   throw new Error("Month selector did not load 3 forecast-horizon months for "+target.id+
    "; panel="+diagnostic+"; dataResponses="+JSON.stringify(dataResponses)+
    "; consoleErrors="+JSON.stringify(errors)+"; cause="+error.message);
  });
  const monthOptions=await page.locator(".monthly-top3-month-select option").evaluateAll(nodes=>nodes.map(n=>n.value));
  if(monthOptions.length!==3)throw new Error(`Expected 3 selectable months in the current 90-day horizon for ${target.id}; got ${monthOptions.length}`);
  const monthSelect=page.locator(".monthly-top3-month-select");
  await monthSelect.selectOption(monthOptions[0]);
  await page.waitForFunction(()=>document.querySelectorAll(".monthly-top3-app-card").length===3,{timeout:12000});
  const lastMonthIndex=monthOptions.length-1;
  await monthSelect.selectOption(monthOptions[lastMonthIndex]);
  await page.waitForFunction((month)=> {
   const cards=[...document.querySelectorAll(".monthly-top3-app-card strong")];
   return cards.length===3&&cards.every(card=>card.innerText.includes(month));
  },monthOptions[lastMonthIndex],{timeout:12000});
  const cards=await page.locator(".monthly-top3-app-card").count();
  const panelText=await page.locator(".monthly-top3-app-panel").innerText();
  if(cards!==3||!panelText.includes("TOP 1")||!panelText.includes("TOP 2")||!panelText.includes("TOP 3"))
   throw new Error(`Top 3 cards invalid for ${target.id}`);
  results.push({id:target.id,countryCode:target.countryCode,region:target.region,label:target.label,top3Cards:cards,availableMonths:monthOptions.length,monthSwitch:"first-to-last"});
  if((index+1)%10===0)console.log(JSON.stringify({progress:`${index+1}/80`}));
 }
 if(errors.length)throw new Error("Browser errors: "+errors.slice(0,20).join(" | "));
 const byCountry=Object.fromEntries(registry.countries.map(c=>[c.countryCode,results.filter(r=>r.countryCode===c.countryCode).length]));
 console.log(JSON.stringify({valid:true,app:"full-app",subregionsChecked:results.length,byCountry,okinawaSubregions:results.filter(r=>r.id.startsWith("JP-OKI-")),top3CardsPerSubregion:3,consoleErrors:0,externalWeatherCallsBlocked:true},null,2));
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
