set -euo pipefail
cd "$(dirname "$0")"
draw() {
    blender -b -t 3 --python-exit-code 1 -P render.py
}
EDIT=1 draw
SIZE=512 SPP=32 draw
python3 clean.py boy/preview.png
FRONT=1 SIZE=1024 SPP=30 draw
python3 clean.py boy/front.png
BLINK=1 SIZE=340 SPP=16 draw
python3 clean.py boy/blink.png
BACK=1 SIZE=420 SPP=16 draw
REVERSE=1 SIZE=420 SPP=16 draw
python3 clean.py boy/back.png boy/reverse.png
