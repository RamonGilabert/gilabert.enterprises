"""Assemble Wind in the Fir as one offline HTML file."""

import argparse
from pathlib import Path


ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "src"
OUTPUT = ROOT / "index.html"
SECTIONS = ("cloud", "wind", "paint", "software", "labels", "intro", "lettering", "stage")


def render():
    html = (SOURCE / "frame.html").read_text(encoding="utf-8")
    for name in SECTIONS:
        marker = f"/* {name.upper()} */"
        if html.count(marker) != 1:
            raise ValueError(f"Expected exactly one {marker} in src/frame.html")
        script = (SOURCE / f"{name}.js").read_text(encoding="utf-8")
        html = html.replace(marker, script.rstrip())
    return html.encode("utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check", action="store_true", help="Check the existing page without writing it."
    )
    args = parser.parse_args()
    try:
        page = render()
        if args.check:
            if not OUTPUT.is_file() or OUTPUT.read_bytes() != page:
                parser.exit(1, "Run build.py to regenerate index.html from src/.\n")
            print("index.html matches the source.")
        else:
            OUTPUT.write_bytes(page)
            print(f"Built {OUTPUT.name} ({len(page):,} bytes).")
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
