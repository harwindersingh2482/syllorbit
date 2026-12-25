# -*- mode: python ; coding: utf-8 -*-
from PyInstaller.utils.hooks import collect_all
from PyInstaller.utils.hooks import copy_metadata

datas = []
binaries = [('C:/Users/harwi/AppData/Local/Temp/claude/s/404418185652/scratchpad/venv/Lib/site-packages/av.libs/avcodec-62-f9b51e088eb15c09257cc9ac4669ecd9.dll', 'av.libs'), ('C:/Users/harwi/AppData/Local/Temp/claude/s/404418185652/scratchpad/venv/Lib/site-packages/av.libs/avdevice-62-2b38b5819bce6b094b20d8fc232272c9.dll', 'av.libs'), ('C:/Users/harwi/AppData/Local/Temp/claude/s/404418185652/scratchpad/venv/Lib/site-packages/av.libs/avfilter-11-c606587965c8160efb3e7e15e1643121.dll', 'av.libs'), ('C:/Users/harwi/AppData/Local/Temp/claude/s/404418185652/scratchpad/venv/Lib/site-packages/av.libs/avformat-62-be340f900ac3e529fa43d6b94af6240d.dll', 'av.libs'), ('C:/Users/harwi/AppData/Local/Temp/claude/s/404418185652/scratchpad/venv/Lib/site-packages/av.libs/avutil-60-9a4864cd181886a6d86e1a869861260e.dll', 'av.libs'), ('C:/Users/harwi/AppData/Local/Temp/claude/s/404418185652/scratchpad/venv/Lib/site-packages/av.libs/swresample-6-b0fef318c5e9260655e474786bf407b1.dll', 'av.libs'), ('C:/Users/harwi/AppData/Local/Temp/claude/s/404418185652/scratchpad/venv/Lib/site-packages/av.libs/swscale-9-35288d01242e93111035e384f6e9e34d.dll', 'av.libs')]
hiddenimports = []
datas += copy_metadata('faster-whisper')
tmp_ret = collect_all('faster_whisper')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]
tmp_ret = collect_all('ctranslate2')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]
tmp_ret = collect_all('av')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]
tmp_ret = collect_all('huggingface_hub')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]
tmp_ret = collect_all('tokenizers')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]


a = Analysis(
    ['C:/Users/harwi/Downloads/HARVIONYX/Syllorbit/python/transcribe.py'],
    pathex=[],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='HarvionyxWhisperWorker',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name='HarvionyxWhisperWorker',
)
