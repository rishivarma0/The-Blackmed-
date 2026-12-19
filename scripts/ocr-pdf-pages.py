"""Offline QA helper: OCR rendered page-NNN.png files into a private JSON page log.

Usage: python3 scripts/ocr-pdf-pages.py /private/tmp/rendered-pages
Requires Tesseract. Keep source material and generated output outside Git.
"""
import concurrent.futures
import json
import pathlib
import subprocess
import sys

directory = pathlib.Path(sys.argv[1]).resolve()
def recognize(path):
    result = subprocess.run(['tesseract', str(path), 'stdout', '--psm', '6'], capture_output=True, text=True, check=True)
    return {'number': int(path.stem.split('-')[-1]), 'text': result.stdout, 'method': 'ocr', 'confidence': None}

with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    pages = list(pool.map(recognize, sorted(directory.glob('page-*.png'))))
(directory / 'pages.json').write_text(json.dumps(pages))
print(f'OCR complete: {len(pages)} pages; private output: {directory / "pages.json"}')
