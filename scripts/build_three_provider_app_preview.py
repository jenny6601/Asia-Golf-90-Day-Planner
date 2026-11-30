#!/usr/bin/env python3
"""Assemble a self-contained, same-origin three-provider App preview."""
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "preview-dist"

def copy_file(source: str, target: str) -> None:
    src, dst = ROOT / source, OUT / target
    if not src.is_file():
        raise FileNotFoundError(src)
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)

def main() -> None:
    if OUT.exists():
        shutil.rmtree(OUT)
    copy_file("index.html", "index.html")
    copy_file("config/global/weather-subregions.json", "config/global/weather-subregions.json")
    copy_file("assets/js/app.js", "assets/js/app.js")
    copy_file("assets/js/daytime-weather.js", "assets/js/daytime-weather.js")
    copy_file("assets/css/style.css", "assets/css/style.css")
    copy_file("forecast-data/data/short-range-80-regions.json", "data/short-range-80-regions.json")
    print(f"Built standalone preview at {OUT}")
if __name__ == "__main__":
    main()
