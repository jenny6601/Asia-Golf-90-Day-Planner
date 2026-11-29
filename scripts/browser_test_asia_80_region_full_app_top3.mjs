import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const root=path.resolve("app-data-preview");
const types={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".json":"application/json; charset=utf-8",".css":"text/css; charset=utf-8"};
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
const errors=[];
page.on("pageerror",e=>errors.push(e.message));
page.on("console",msg=>{if(msg.type()==="error"&&!msg.text().includes("net::ERR_FAILED"))errors.push(msg.text())});
// External weather calls are intentionally blocked: this test isolates local App wiring and Top 3 data loading.
await page.route("**/*",route=>{
 const url=new URL(route.request().url());
 if(url.hostname==="127.0.0.1"||url.hostname==="localhost")return route.continue();
 return route.abort();
});
try{
 await page.goto("http://127.0.0.1:4174/full-app/index.html",{waitUntil:"domcontentloaded"});
 await page.waitForSelector(".overview-tile",{timeout:15000});
 await page.locator(".overview-tile").filter({hasText:"日本"}).click();
 await page.waitForSelector(".region-choice:not(.subregion-choice)",{timeout:10000});
 await page.locator(".region-choice:not(.subregion-choice)").first().click();
 await page.waitForSelector(".subregion-choice",{timeout:10000});
 const selectedRegion=await page.locator(".subregion-choice strong").first().innerText();
 await page.locator(".subregion-choice").first().click();
 await page.waitForSelector(".monthly-analysis-open",{timeout:15000});
 await page.locator(".monthly-analysis-open").first().click();
 await page.waitForSelector(".monthly-top3-app-panel",{timeout:15000});
 await page.waitForFunction(()=>document.querySelectorAll(".monthly-top3-app-card").length===3,{timeout:15000});
 const cards=await page.locator(".monthly-top3-app-card").count();
 const text=await page.locator(".monthly-top3-app-panel").innerText();
 if(cards!==3)throw new Error("Real App did not render exactly three Top 3 cards");
 if(!text.includes("TOP 1")||!text.includes("TOP 2")||!text.includes("TOP 3"))
  throw new Error("Real App Top 3 ranks are missing or out of order");
 if(errors.length)throw new Error("Browser errors: "+errors.join(" | "));
 console.log(JSON.stringify({valid:true,app:"full-app",country:"JP",selectedSubregion:selectedRegion,top3Cards:cards,externalWeatherCallsBlocked:true,consoleErrors:0},null,2));
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
