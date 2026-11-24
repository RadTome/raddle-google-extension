import struct
from pathlib import Path

root = Path(__file__).resolve().parent
for path in sorted(root.glob("*.png")):
    width, height = struct.unpack(">II", path.read_bytes()[16:24])
    print(f"{path.name}: {width}x{height}")

short = (
    "Your quest companion for raddle.quest — clue marks, notes, streaks, "
    "archive & a victory celebration. No answers, no spoilers."
)
print(f"short description characters: {len(short)}")
