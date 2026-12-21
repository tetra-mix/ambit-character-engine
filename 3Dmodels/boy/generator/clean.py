from PIL import Image
import numpy as np, oidn, sys

dev = oidn.NewDevice()
oidn.CommitDevice(dev)
for path in sys.argv[1:]:
    a = np.asarray(Image.open(path).convert("RGB"), dtype="f") / 255
    out = np.empty_like(a)
    f = oidn.NewFilter(dev, "RT")
    for name, data in [("color", a), ("output", out)]:
        oidn.SetSharedFilterImage(
            f, name, data, oidn.FORMAT_FLOAT3, a.shape[1], a.shape[0]
        )
    oidn.CommitFilter(f)
    oidn.ExecuteFilter(f)
    Image.fromarray(np.clip(out * 255, 0, 255).astype("uint8")).save(path)
    oidn.ReleaseFilter(f)
oidn.ReleaseDevice(dev)
