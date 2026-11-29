import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const root=path.resolve("app-data-preview");
const types={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".json":"application/json; charset=utf-8",".css":"text/css; charset=utf-8"};
const server=http.createServer((req,res)=>{
 let pathname=decodeURIComponent(new URL(req.url,"http://localhost").pathname);
 if(pathname==="/")pathname="/index.html";
 const file=path.resolve(root,"."+pathname);
 if(!file.startsWith(root+path.sep)&&file!==path.join(root,"index.html")){res.writeHead(403);return res.end("Forbidden")}
 fs.readFile(file,(err,body)=>{if(err){res.writeHead(404);return res.end("Not found: "+pathname)}
  res.writeHead(200,{"content-type":types[path.extname(file)]||"application/octet-stream"});res.end(body)});
});
await new Promise(resolve=>server.listen(4173,"127.0.0.1",resolve));
const browser=await chromium.launch({headless:true});
const page=await browser.newPage();
const errors=[];
page.on("pageerror",e=>errors.push(e.message));
page.on("console",msg=>{if(msg.type()==="error")errors.push(msg.text())});
try{
 await page.goto("http://127.0.0.1:4173/",{waitUntil:"networkidle"});
 await page.waitForFunction(()=>{
  const text=document.querySelector("#status")?.textContent||"";
  return text.includes("資料載入成功")||text.includes("載入失敗");
 },{timeout:15000}).catch(()=>{});
 const initialStatus=await page.locator("#status").innerText({timeout:5000});
 if(!initialStatus.includes("資料載入成功"))
  throw new Error("Preview did not finish loading. Status: "+initialStatus+"; browser errors: "+errors.join(" | "));
 const countries=["JP","KR","CN","VN","TH","MY","SG","ID"];
 const results=[];
 for(const code of countries){
  await page.selectOption("#country",code);
  await page.waitForFunction(()=>document.querySelector("#region")?.options.length>0);
  const regionCount=await page.locator("#region option").count();
  if(regionCount<1)throw new Error(code+" has no selectable subregions");
  await page.selectOption("#region",{index:0});
  await page.waitForFunction(()=>document.querySelectorAll("#result .item").length===3);
  const label=await page.locator("#result h2").innerText();
  const ranks=await page.locator("#result .rank").allInnerTexts();
  if(ranks.length!==3||!ranks[0].startsWith("Top 1")||!ranks[1].startsWith("Top 2")||!ranks[2].startsWith("Top 3"))
    throw new Error(code+" Top 3 cards/rank order mismatch");
  results.push({countryCode:code,regionCount,selectedRegion:label,recommendations:ranks.length});
 }
 await page.selectOption("#country","JP");
 await page.selectOption("#region",{index:0});
 await page.selectOption("#month",{label:"2027-01"}).catch(async()=>{await page.selectOption("#month",{index:1})});
 await page.waitForFunction(()=>document.querySelectorAll("#result .item").length===3);
 if(errors.length)throw new Error("Browser console/page errors: "+errors.join(" | "));
 console.log(JSON.stringify({valid:true,countriesChecked:results,monthSwitchChecked:true,consoleErrors:errors.length},null,2));
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
