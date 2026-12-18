set -e
blender -b -t 3 --python-exit-code 1 -P finish.py > render.log 2>&1
blender -b --python-exit-code 1 -P verify.py > verify.log 2>&1
