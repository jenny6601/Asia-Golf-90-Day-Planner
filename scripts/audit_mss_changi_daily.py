#!/usr/bin/env python3
"""Stage 4G: retrieve MSS Changi monthly PDFs and compare daily rainfall.

Research-only. Uses the official MSS monthly PDF endpoint; no forecast ingestion,
station approval, bias correction, or UI/deployment changes.
"""
from __future__ import annotations
import argparse, calendar, json, math, re, time
from datetime import date
from pathlib import Path
from urllib.request import Request, urlopen\nfrom urllib.parse import urlencode

BASE = "https://www.weather.gov.sg/files/dailydata/DAILYDATA_S24_{year}{month:02d}.pdf"
REFERER = "https://www.weather.gov.sg/climate-historical-daily/"
GHCN_ID = "SNM00048698"\nNEA_DATASET_ID = "d_03bb2eb67ad645d0188342fa74ad7066"\nNEA_API = "https://data.gov.sg/api/action/datastore_search"

def month_sequence(start_year=1991, end_year=2020):
    return [(y, m) for y in range(start_year, end_year + 1) for m in range(1, 13)]

def parse_rain(value):
    if value is None or str(value).strip().lower() in {"", "na", "n/a", "null", "-", "--", "_", "///"}:
        return None
    try:
        x = float(str(value).strip().replace(",", ""))
        return x if math.isfinite(x) and x >= 0 else None
    except (TypeError, ValueError):
        return None

def parse_table_rows(rows, year, month):
    """Parse MSS table rows: Day, daily rainfall, remaining weather elements."""
    result = {}
    for row in rows or []:
        if not row or len(row) < 2:
            continue
        try:
            day = int(str(row[0]).strip())
        except (TypeError, ValueError):
            continue
        if not 1 <= day <= calendar.monthrange(year, month)[1]:
            continue
        rain = parse_rain(row[1])
        if rain is None:
            continue
        key = date(year, month, day).isoformat()
        if key in result:
            raise ValueError(f"Duplicate MSS Changi date: {key}")
        result[key] = rain
    return result

def download_pdf(year, month, opener=urlopen):
    url = BASE.format(year=year, month=month)
    req = Request(url, headers={
        "User-Agent": "Mozilla/5.0 (compatible; AsiaGolfClimateResearch/1.0)",
        "Referer": REFERER,
        "Accept": "application/pdf,*/*",
    })
    with opener(req, timeout=45) as response:
        data = response.read()
    if not data.startswith(b"%PDF"):
        raise ValueError(f"Not a PDF response for {year}-{month:02d}")
    return data, url

def parse_pdf(data, year, month):
    try:
        import pdfplumber
    except ImportError as exc:
        raise RuntimeError("pdfplumber is required to parse official MSS PDFs") from exc
    import io
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        text = "\n".join(page.extract_text() or "" for page in pdf.pages)
        if "Changi" not in text:
            raise ValueError(f"Station identity not Changi for {year}-{month:02d}")
        rows = []
        for page in pdf.pages:
            for table in page.extract_tables() or []:
                rows.extend(table)
        values = parse_table_rows(rows, year, month)
        if not values:
            # Fallback for text-layer PDFs where the table extractor misses borders.
            for line in text.splitlines():
                cells = re.split(r"\s{2,}", line.strip())
                if len(cells) >= 2:
                    try:
                        day = int(cells[0])
                    except ValueError:
                        continue
                    if 1 <= day <= calendar.monthrange(year, month)[1]:
                        rain = parse_rain(cells[1])
                        if rain is not None:
                            values[date(year, month, day).isoformat()] = rain
        if not values:
            raise ValueError(f"No daily rainfall rows parsed for {year}-{month:02d}")
        return values

def fetch_archive(start_year, end_year, output_dir, opener=urlopen, pause=0.15):
    output_dir.mkdir(parents=True, exist_ok=True)
    records, manifest, failures = {}, [], []
    for year, month in month_sequence(start_year, end_year):
        try:
            data, url = download_pdf(year, month, opener)
            (output_dir / f"DAILYDATA_S24_{year}{month:02d}.pdf").write_bytes(data)
            month_values = parse_pdf(data, year, month)
            overlap = set(records) & set(month_values)
            if overlap:
                raise ValueError(f"Duplicate dates across MSS monthly files: {sorted(overlap)[:3]}")
            records.update(month_values)
            manifest.append({"year": year, "month": month, "url": url,
                             "status": "parsed", "bytes": len(data), "days": len(month_values)})
        except Exception as exc:
            failures.append({"year": year, "month": month, "error": str(exc)})
            manifest.append({"year": year, "month": month, "status": "failed", "error": str(exc)})
        if pause:
            time.sleep(pause)
    return records, manifest, failures


def fetch_nea_admiralty(opener=urlopen, page_size=1000, pause=0.1):
    """Fetch the separate NEA open dataset; it contains Admiralty, not Changi."""
    rows, offset, total = [], 0, None
    while total is None or offset < total:
        query = urlencode({"resource_id": NEA_DATASET_ID, "limit": page_size, "offset": offset})
        req = Request(f"{NEA_API}?{query}", headers={"User-Agent": "AsiaGolfClimateResearch/1.0"})
        with opener(req, timeout=45) as response:
            payload = json.loads(response.read().decode("utf-8"))
        if not payload.get("success"):
            raise RuntimeError(f"NEA datastore API failed at offset {offset}")
        result = payload.get("result") or {}
        page = result.get("records") or []
        if total is None:
            total = int(result.get("total", len(page)))
        if not page:
            break
        rows.extend(page)
        offset += len(page)
        if pause:
            time.sleep(pause)
    values = {}
    missing = 0
    for row in rows:
        if str(row.get("station", "")).strip() != "Admiralty":
            continue
        try:
            day = date.fromisoformat(str(row.get("date", "")).strip()).isoformat()
        except ValueError:
            continue
        rain = parse_rain(row.get("daily_rainfall_total"))
        if rain is None:
            missing += 1
            continue
        if day in values:
            raise ValueError(f"Duplicate NEA Admiralty date: {day}")
        values[day] = rain
    return values, {"datasetId": NEA_DATASET_ID, "rawRows": len(rows),
                    "validAdmiraltyDays": len(values), "missingAdmiraltyRainfall": missing,
                    "firstDate": min(values) if values else None,
                    "lastDate": max(values) if values else None}

def parse_ghcn_dly(text, station_id=GHCN_ID):
    out = {}
    for line in text.splitlines():
        if len(line) < 21 or line[:11] != station_id or line[17:21] != "PRCP":
            continue
        y, m = int(line[11:15]), int(line[15:17])
        for day in range(1, min(31, (len(line)-21)//8) + 1):
            cell = line[21+(day-1)*8:21+day*8]
            if len(cell) != 8:
                continue
            raw, qflag = int(cell[:5]), cell[6]
            if raw == -9999 or qflag.strip():
                continue
            try:
                key = date(y, m, day).isoformat()
            except ValueError:
                continue
            out[key] = max(0.0, raw / 10.0)
    return out

def scores(obs, model, dates, threshold=1.0):
    pairs = [(obs[d], model[d]) for d in dates if d in obs and d in model]
    if not pairs:
        return {"pairedDays": 0, "status": "no-overlap"}
    hit = sum(o >= threshold and m >= threshold for o, m in pairs)
    miss = sum(o >= threshold and m < threshold for o, m in pairs)
    false = sum(o < threshold and m >= threshold for o, m in pairs)
    errors = [m-o for o, m in pairs]
    return {
        "pairedDays": len(pairs), "hits": hit, "misses": miss,
        "falseAlarms": false, "correctDry": len(pairs)-hit-miss-false,
        "POD": hit/(hit+miss) if hit+miss else None,
        "FAR": false/(hit+false) if hit+false else None,
        "CSI": hit/(hit+miss+false) if hit+miss+false else None,
        "MAE_mm": sum(abs(e) for e in errors)/len(errors),
        "meanBias_mm": sum(errors)/len(errors),
    }

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--start-year", type=int, default=1991)
    p.add_argument("--end-year", type=int, default=2020)
    p.add_argument("--pdf-dir", type=Path, required=True)
    p.add_argument("--era5-file", type=Path, required=True)
    p.add_argument("--ghcn-file", type=Path, required=True)
    p.add_argument("--output", type=Path, required=True)
    a=p.parse_args()
    archive, manifest, failures=fetch_archive(a.start_year, a.end_year, a.pdf_dir)
    ghcn=parse_ghcn_dly(a.ghcn_file.read_text(encoding="ascii", errors="replace"))
    era_payload=json.loads(a.era5_file.read_text(encoding="utf-8"))
    era={d: float(v) for d,v in zip(era_payload["daily"]["time"], era_payload["daily"]["precipitationMm"]) if v is not None}
    # Same-date comparison window only. Daily accumulation cutoff is not yet harmonized.
    common=sorted(set(archive)&set(ghcn)&set(era))\n    fourway_common=sorted(set(archive)&set(ghcn)&set(nea)&set(era))\n    same_period=sorted(d for d in fourway_common if "2009-01-01" <= d <= "2017-11-30")
    result={
        "schemaVersion":1, "status":"diagnostic-only" if not failures else "partial-acquisition-diagnostic-only",
        "source":{"agency":"Meteorological Service Singapore","station":"Changi","stationCode":"S24",
                  "stationId":GHCN_ID,"officialPortal":REFERER,"officialRecordPeriod":"Jan 1981-current",
                  "requestedPeriod":f"{a.start_year}-01 through {a.end_year}-12"},
        "neaAdmiraltyAcquisition":nea_meta,\n        "acquisition":{"monthsRequested":len(month_sequence(a.start_year,a.end_year)),
                       "monthsParsed":sum(x["status"]=="parsed" for x in manifest),
                       "failedMonths":failures,"dailyRows":len(archive),
                       "firstDate":min(archive) if archive else None,"lastDate":max(archive) if archive else None},
        "sameISODateScores":{
            "MSS_Changi_vs_ERA5":scores(archive,era,sorted(set(archive)&set(era))),
            "GHCN_Changi_vs_ERA5":scores(ghcn,era,sorted(set(ghcn)&set(era))),
            "MSS_Changi_vs_GHCN_Changi":scores(archive,ghcn,sorted(set(archive)&set(ghcn))),
            "threeWayCommonDays":len(common),
            "MSS_Changi_vs_ERA5_threeWayWindow":scores(archive,era,common),
            "GHCN_Changi_vs_ERA5_threeWayWindow":scores(ghcn,era,common),
        },
        "dailyBoundaryStatus":"not-harmonized",
        "caveats":[
          "MSS daily accumulation cutoff and timezone have not been verified; same ISO date is provisional.",
          "GHCN and MSS Changi are nominally the same station but may differ in source processing, instrument, QC and reporting convention.",
          "ERA5 is a gridded estimate, not a station observation.",
          "Missing rainfall is excluded and never imputed as zero.",
          "Partial month retrieval prevents a complete-period conclusion.",
          "No station approval, forecast correction, engine ingestion, UI change, main merge or production deployment."
        ],
        "monthlyManifest":manifest
    }
    a.output.parent.mkdir(parents=True,exist_ok=True)
    a.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({"status":result["status"],"monthsParsed":result["acquisition"]["monthsParsed"],
                      "failedMonths":len(failures),"dailyRows":len(archive),
                      "threeWayCommonDays":len(common)},ensure_ascii=False))
    if failures:
        raise SystemExit(f"{len(failures)} MSS monthly PDFs could not be retrieved or parsed; inspect report")

if __name__=="__main__":
    main()
