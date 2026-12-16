"""The recordings of the Python backend's answers still match what it answers (INTENT.md, criterion 2)."""

import json
import subprocess
import sys
from pathlib import Path

RECORD = Path(__file__).resolve().parents[1] / "reference" / "record.py"
RECORDINGS = RECORD.parent / "recordings"


def recorded_on_disk() -> dict[str, dict]:
    return {file.stem: json.loads(file.read_text(encoding="utf-8")) for file in RECORDINGS.glob("*.json")}


def test_the_recordings_match_the_backends_answers(tmp_path):
    # A process of its own, because recording fixes the clock and the database path for the whole process.
    script = (
        "import json,sys;sys.path.insert(0, sys.argv[1]);import record;"
        "json.dump(record.record_all(), open(sys.argv[2], 'w'))"
    )
    out = tmp_path / "fresh.json"
    result = subprocess.run(
        [sys.executable, "-c", script, str(RECORD.parent), str(out)], capture_output=True, text=True, check=False
    )
    assert result.returncode == 0, result.stderr
    assert json.loads(out.read_text(encoding="utf-8")) == recorded_on_disk()


def test_every_recording_is_an_answer_to_a_read():
    recordings = recorded_on_disk()
    assert len(recordings) > 1000
    assert all(recording["status"] == 200 for recording in recordings.values())
