"""List enrolled guest IDs only, without exporting biometric vectors.

Run from recognition/: python scripts/list_enrollments.py
"""
import os
import sys
from pathlib import Path

# Support executing from arbitrary directories.
PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))
from helbling_voice_api.voiceprint import VoiceprintStore, _project_path

path = str(_project_path(os.getenv('VOICEPRINT_DB', 'private_data/voiceprints.sqlite3')))
if not Path(path).expanduser().exists():
    print(f'No database yet at {Path(path).expanduser().resolve()}')
    raise SystemExit(0)
store = VoiceprintStore(path)
print('Database:', store.path)
print('Index:', store.index_info())
for row in store.list_profiles():
    print(f"{row['guest_id']:<28} {row['samples']} samples  expires={row['expires_at_utc']}")
