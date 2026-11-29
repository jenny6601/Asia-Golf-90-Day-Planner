#!/usr/bin/env node
import fs from "node:fs/promises";

const inputPath=process.argv[2]||"artifacts/asia-80-region-d17-d90-outlook.json";
const outputPath=process.argv[3]||"artifacts/asia-80-region-d17-d90-integrity-report.json";
const expectedCounts={JP:37,KR:6,CN:7,VN:6,TH:7,MY:8,SG:1,ID:8};
const dailyFields=["precipitation_sum","temperature_2m_max","temperature_2m_min"];
const finite=Number.isFinite;
const errors=[],warnings=[],counts=Object.fromEntries(Object.keys(expectedCounts).map(k=>[k,0]));
const dailyCoverage={D44:0,D45:0};
const regionReports=[];
const input=JSON.parse(await fs.readFile(inputPath,"utf8"));
const rows=Array.isArray(input.regions)?input.regions:[];
const ids=new Set();
for(const row of rows){
 const id=row?.subregionId;
 if(!id||ids.has(id))errors.push("Missing/duplicate subregionId: "+id);
 ids.add(id);
 if(!Object.hasOwn(counts,row?.countryCode))errors.push("Unexpected countryCode for "+id+": "+row?.countryCode);
 else counts[row.countryCode]++;
 if(row?.status!=="complete"||!row?.outlook)errors.push("Incomplete outlook: "+id);
 const outlook=row?.outlook||{};
 if(outlook.coverage?.expectedDays!==74||outlook.coverage?.representedDays!==74||outlook.coverage?.missingDays!==0||outlook.coverage?.overlappingDays!==0)
  errors.push("D17-D90 period coverage invalid: "+id);
 const periods=Array.isArray(outlook.periods)?outlook.periods:[];
 const weekly=periods.filter(p=>p.periodType==="weekly"&&p.modelFamily==="ECMWF EC46");
 const monthly=periods.filter(p=>p.periodType==="monthly"&&p.modelFamily==="ECMWF SEAS5");
 if(weekly.length!==5)errors.push("Expected 5 weekly EC46 periods for "+id+", got "+weekly.length);
 if(monthly.length!==2)errors.push("Expected 2 monthly SEAS5 periods for "+id+", got "+monthly.length);
 const daily=Array.isArray(row?.dailySignals)?row.dailySignals:[];
 const dailyStatus={};
 for(const lead of [44,45]){
  const matches=daily.filter(x=>x?.leadDay===lead);
  if(matches.length!==1){errors.push("Expected exactly one D"+lead+" daily signal for "+id);dailyStatus["D"+lead]=false;continue;}
  const signal=matches[0];
  const fields=signal.fields||{};
  const valuesOk=dailyFields.every(key=>finite(fields[key]));
  const provenanceOk=signal.model==="ECMWF EC46"&&signal.product==="native_daily"&&signal.provider==="Open-Meteo Seasonal Forecast API";
  const qualityOk=signal.quality==="raw_model_output_not_skill_calibrated";
  if(signal.available!==true||!valuesOk||!provenanceOk||!qualityOk)errors.push("D"+lead+" signal values/provenance invalid for "+id);
  else dailyCoverage["D"+lead]++;
  dailyStatus["D"+lead]=signal.available===true&&valuesOk&&provenanceOk&&qualityOk;
 }
 regionReports.push({countryCode:row.countryCode,subregionId:id,status:row.status,weeklyPeriods:weekly.length,monthlyPeriods:monthly.length,dailySignals:dailyStatus});
}
if(rows.length!==80)errors.push("Expected 80 regions, got "+rows.length);
for(const [country,expected] of Object.entries(expectedCounts))if(counts[country]!==expected)errors.push(country+" expected "+expected+", got "+counts[country]);
if(input.dailySignalCoverage?.expectedRegionDays!==160||input.dailySignalCoverage?.availableRegionDays!==160||input.dailySignalCoverage?.D44!==80||input.dailySignalCoverage?.D45!==80)
 errors.push("Top-level dailySignalCoverage does not match 160/160");
const report={
 schemaVersion:1,generatedAt:new Date().toISOString(),sourceArtifact:inputPath,
 status:errors.length?"FAIL":"PASS",expectedRegions:80,actualRegions:rows.length,
 countryCounts:counts,periodStructure:{expectedWeeklyEC46PerRegion:5,expectedMonthlySEAS5PerRegion:2},
 dailySignalCoverage:{expectedRegionDays:160,verifiedRegionDays:dailyCoverage.D44+dailyCoverage.D45,D44:dailyCoverage.D44,D45:dailyCoverage.D45},
 errors,warnings,regions:regionReports
};
await fs.mkdir("artifacts",{recursive:true});
await fs.writeFile(outputPath,JSON.stringify(report,null,2));
console.log(JSON.stringify({status:report.status,countryCounts:counts,dailySignalCoverage:report.dailySignalCoverage,errors}));
if(errors.length)process.exitCode=1;
