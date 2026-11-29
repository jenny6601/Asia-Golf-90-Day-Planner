#!/usr/bin/env node
import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const EXPECTED = { JP:37, KR:6, CN:7, VN:6, TH:7, MY:8, SG:1, ID:8 };
const DAY = 86400000;
const addDays = (value, n) => {
  const date = new Date(value + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0,10);
};
const gapDays = (a,b) => Math.abs((Date.parse(a+"T00:00:00Z")-Date.parse(b+"T00:00:00Z"))/DAY);
const assert = (ok,message) => { if (!ok) throw new Error(message); };

export function auditFinalRecommendations(dataset) {
  assert(dataset?.totalRegions===80 && Array.isArray(dataset.regions) && dataset.regions.length===80,
    "Final report must contain exactly 80 regions");
  assert(dataset.monthlyRegionBuckets===240 && dataset.totalRecommendations===720,
    "Final report must contain exactly 240 region-month buckets and 720 recommendations");
  const countryCounts = Object.fromEntries(Object.keys(EXPECTED).map(k=>[k,0]));
  const statusCounts = { no_clear_window:0, caution:0, compare_options:0 };
  const scoreBands = { very_low:0, low:0, middle:0, higher:0 };
  const confidenceCounts = {};
  const monthlyCounts = {};
  let zeroScoreRecommendations=0, highRiskRecommendations=0, limitedEvidenceRecommendations=0;
  let checkedBuckets=0, checkedRecommendations=0;
  const seen = new Set();

  for (const region of dataset.regions) {
    const code=region.countryCode, id=region.subregionId;
    assert(Object.hasOwn(EXPECTED,code), "Unknown country code: "+code);
    assert(typeof id==="string" && id.length>0, "Missing subregion ID");
    const key=code+"|"+id;
    assert(!seen.has(key), "Duplicate region: "+key);
    seen.add(key); countryCounts[code]++;
    assert(Array.isArray(region.monthlyRecommendations), "Missing months: "+key);

    for (const month of region.monthlyRecommendations) {
      checkedBuckets++;
      assert(/^\\d{4}-(0[1-9]|1[0-2])$/.test(month.month||""), "Invalid month: "+key);
      monthlyCounts[month.month]=(monthlyCounts[month.month]||0)+1;
      const rows=month.recommendations;
      assert(Array.isArray(rows) && rows.length===3, "Expected 3 candidates: "+key+" "+month.month);
      let veryLow=0, low=0, highRisk=0, limited=0;
      for (let i=0;i<rows.length;i++) {
        const item=rows[i], label=key+" "+month.month+" rank "+(i+1);
        assert(item.rank===i+1, "Incorrect rank sequence: "+label);
        assert(Number.isFinite(item.planningScore) && item.planningScore>=0 && item.planningScore<=100,
          "Invalid planning score: "+label);
        if (i>0) assert(rows[i-1].planningScore>=item.planningScore,
          "Ranks are not sorted by descending score: "+label);
        assert(/^\\d{4}-\\d{2}-\\d{2}$/.test(item.startDate||"") &&
          /^\\d{4}-\\d{2}-\\d{2}$/.test(item.endDate||"") &&
          gapDays(item.startDate,item.endDate)===4,
          "Invalid five-day trip window: "+label);
        assert(item.startDate.slice(0,7)===month.month, "Departure month mismatch: "+label);
        assert(Array.isArray(item.golfDates) && item.golfDates.length===3 &&
          item.golfDates.every((d,j)=>d===addDays(item.startDate,j+1)),
          "Golf dates must be travel days 2-4: "+label);
        assert(item.travelDays===5 && item.nights===4 && item.golfDays===3,
          "Invalid itinerary dimensions: "+label);
        if (i>0) assert(gapDays(rows[i-1].startDate,item.startDate)>=5,
          "Five-day recommendation windows overlap: "+label);
        assert(typeof item.qualityScoreBand==="string" && typeof item.climateRiskLevel==="string",
          "Missing quality or climate annotation: "+label);
        scoreBands[item.qualityScoreBand]=(scoreBands[item.qualityScoreBand]||0)+1;
        confidenceCounts[item.confidence]=(confidenceCounts[item.confidence]||0)+1;
        if(item.qualityScoreBand==="very_low") veryLow++;
        if(item.qualityScoreBand==="low") low++;
        if(item.climateRiskLevel==="high") highRisk++;
        if(item.confidence==="有限") limited++;
        if(item.planningScore===0) zeroScoreRecommendations++;
        if(item.climateRiskLevel==="high") highRiskRecommendations++;
        if(item.confidence==="有限") limitedEvidenceRecommendations++;
        checkedRecommendations++;
      }
      const q=month.qualityCounts||{};
      assert(q.veryLowScore===veryLow && q.lowScore===low && q.highRisk===highRisk && q.limitedEvidence===limited,
        "Quality counters do not match recommendation rows: "+key+" "+month.month);
      const expectedStatus=(veryLow===3||highRisk===3)?"no_clear_window":
        (veryLow>0||low>0||highRisk>0||limited>0)?"caution":"compare_options";
      assert(month.qualityStatus===expectedStatus, "Quality status mismatch: "+key+" "+month.month);
      statusCounts[expectedStatus]++;
    }
  }
  for(const [code,count] of Object.entries(EXPECTED))
    assert(countryCounts[code]===count, "Country region count mismatch: "+code);
  assert(checkedBuckets===240 && checkedRecommendations===720, "Incomplete final recommendation coverage");
  assert(Object.values(monthlyCounts).every(n=>n===80), "Month coverage is not consistent across 80 regions");
  assert(Object.keys(monthlyCounts).length===3, "Expected three monthly buckets within this 90-day run");
  assert(JSON.stringify(statusCounts)===JSON.stringify(dataset.qualityStatusCounts),
    "Top-level quality status counts do not match rows");
  assert(zeroScoreRecommendations===0 || statusCounts.no_clear_window>0,
    "Zero-score candidates exist without no-clear-window warnings");
  return {
    valid:true, regions:seen.size, monthlyBuckets:checkedBuckets, recommendations:checkedRecommendations,
    countryCounts, monthlyCounts, qualityStatusCounts:statusCounts, scoreBandCounts:scoreBands,
    confidenceCounts, zeroScoreRecommendations, highRiskRecommendations, limitedEvidenceRecommendations,
    note:"Read-only integrity audit. Scores are relative planning heuristics, not playable-weather probabilities."
  };
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const input=JSON.parse(await fs.readFile(process.argv[2]||"artifacts/asia-80-region-monthly-top3-final.json","utf8"));
  const result=auditFinalRecommendations(input);
  const out=process.argv[3]||"artifacts/asia-80-region-final-recommendation-audit.json";
  await fs.mkdir("artifacts",{recursive:true});
  await fs.writeFile(out,JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
}
