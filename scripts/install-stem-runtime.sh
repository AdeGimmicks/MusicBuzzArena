#!/usr/bin/env sh
# Run from the repository root after npm install on the Render host.
set -eu

python3 -m venv .stem-venv
python=.stem-venv/bin/python
"$python" -m pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu \
  'torch==2.8.0+cpu' 'torchaudio==2.8.0+cpu'
"$python" -m pip install --no-cache-dir 'demucs==4.0.1' 'soundfile==0.14.0'
encoder=$(node -p 'require("ffmpeg-static")')
ln -sf "$encoder" .stem-venv/bin/ffmpeg
"$python" -c 'import demucs, torch, torchaudio; assert "soundfile" in torchaudio.list_audio_backends()'
.stem-venv/bin/ffmpeg -version >/dev/null
