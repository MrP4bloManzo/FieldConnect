"""Optimize the existing official logo for PDF embedding without altering its design."""
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parent.parent
image = Image.open(root / 'public/assets/fieldconnect-logo-clean.png').convert('RGBA')
image = image.crop(image.getbbox())
image.thumbnail((900, 620), Image.Resampling.LANCZOS)
image.save(root / 'public/assets/report-logo.png', optimize=True)
print('Official logo prepared for PDF reports.')
