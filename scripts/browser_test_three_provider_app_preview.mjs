import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const root = process.cwd() + "/preview-dist";
const mime = {".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json; charset=utf-8"};
const server = createServer(async (req,res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url,"http://localhost").pathname);
    const file = normalize(join(root, pathname === "/" ? "index.html" : pathname));
    if (!file.startsWith(root)) throw new Error("invalid path");
    const body = await readFile(file);
    res.writeHead(200,{"content-type":mime[extname(file)] || "application/octet-stream","cache-control":"no-store"});
    res.end(body);
  } catch { res.writeHead(404); res.end("Not found"); }
});
await new Promise(resolve => server.listen(4173,"127.0.0.1",resolve));
const browser = await chromium.launch({headless:true});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto("http://127.0.0.1:4173/",{waitUntil:"networkidle"});
  const country = page.locator("#country-select");
  const region = page.locator("#region-select");
  if (await country.locator("option").count() !== 8) throw new Error("Country selector is not 8 countries");
  const counts = {};
  for (const code of ["JP","KR","CN","VN","TH","MY","SG","ID"]) {
    await country.selectOption(code);
    counts[code] = await region.locator("option").count();
    if (!counts[code]) throw new Error(`No regions for ${code}`);
    await page.locator("#load-forecast").click();
    await page.locator("#daytime-panel:not([hidden])").waitFor({timeout:15000});
    for (const label of ["Visual Crossing","Foreca","Open-Meteo"]) {
      if (!(await page.locator("#hourly-results").getByText(label,{exact:true}).count())) throw new Error(`${code}: missing ${label} provider card`);
    }
  }
  if (errors.length) throw new Error("Browser errors: " + errors.join(" | "));
  console.log(JSON.stringify({status:"passed",countryCount:8,regionCounts:counts,providerCards:["Visual Crossing","Foreca","Open-Meteo"],browserErrors:errors}));
} finally {
  await browser.close();
  server.close();
}
