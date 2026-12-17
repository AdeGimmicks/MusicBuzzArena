"""Create a ZIP of estimated stems from a stereo mix using Demucs 4."""

import os
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZIP_STORED, ZipFile


def generate(source, destination):
    with tempfile.TemporaryDirectory(prefix="separate-", dir=destination.parent) as directory:
        work = Path(directory)
        subprocess.run(
            [sys.executable, "-m", "demucs", "-n", "htdemucs", "-d", "cpu",
             "--segment", "4", "--shifts", "0", "--flac", "-o", str(work), str(source)],
            env={
                **os.environ,
                "PATH": str(Path(sys.executable).parent) + os.pathsep + os.environ.get("PATH", ""),
                "OMP_NUM_THREADS": "2",
                "MKL_NUM_THREADS": "2",
            },
            check=True,
        )
        separated = work / "htdemucs" / source.stem
        with ZipFile(destination, "x", compression=ZIP_STORED) as archive:
            for stem in ("drums", "bass", "vocals", "other"):
                track = separated / f"{stem}.flac"
                if track.stat().st_size <= 42:
                    raise ValueError(f"Empty {stem} stem")
                archive.write(track, track.name)


if __name__ == "__main__":
    generate(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve())
