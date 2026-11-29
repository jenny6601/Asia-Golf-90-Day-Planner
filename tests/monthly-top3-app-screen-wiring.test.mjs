import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

const app=await fs.readFile("assets/js/app.js","utf8");
const html=await fs.readFile("index.html","utf8");
const integration=await fs.readFile("assets/js/monthly-top3-app-integration.js","utf8");

test("existing monthly analysis screen imports the Top 3 integration facade",()=>{
 assert.match(app,/from ["']\.\/monthly-top3-app-integration\.js["']/);
 assert.match(app,/function appendMonthlyTop3Panel\(/);
 assert.match(app,/appendMonthlyTop3Panel\(suitabilitySection,group,month\)/);
});

test("Top 3 panel is attached inside the existing monthly suitability section",()=>{
 const section=app.indexOf('section\(host,"③ "+month+"｜本月高爾夫適打評估"');
 const attach=app.indexOf("appendMonthlyTop3Panel(suitabilitySection,group,month)");
 const following=app.indexOf("const summary=node",attach);
 assert.ok(section>=0&&attach>section&&following>attach);
});

test("App reads the published same-origin data path and preserves fallback behavior",()=>{
 assert.match(app,/url:"\.\/public\/data\/asia-80-region-monthly-top3-display-policy\.json"/);
 assert.match(app,/推薦資料暫時無法載入；原有月分析不受影響/);
 assert.match(integration,/getAppMonthlyTop3Months/);
 assert.match(integration,/getAppMonthlyTop3Selection/);
});

test("existing HTML shell and UI entry point remain unchanged by the Top 3 module",()=>{
 assert.match(html,/assets\/js\/app\.js/);
 assert.doesNotMatch(html,/monthly-top3-app-integration/);
});

// Regression guard: the existing App shell remains the owner of screen navigation.
