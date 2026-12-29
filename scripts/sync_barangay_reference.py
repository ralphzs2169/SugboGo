"""Copy the canonical backend PSA reference into the mobile bundle."""

from pathlib import Path
import shutil
import sys


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "sugbogo_backend/apps/shared/data/cebu_city_barangays.json"
DESTINATION = ROOT / "sugbogo_frontend/mobile/src/features/merchant/constants/registration/cebuCityBarangays.json"

if "--check" in sys.argv:
    if SOURCE.read_bytes() != DESTINATION.read_bytes():
        raise SystemExit("Mobile barangay reference is out of sync. Run this script without --check.")
    print("Barangay references match.")
else:
    shutil.copyfile(SOURCE, DESTINATION)
