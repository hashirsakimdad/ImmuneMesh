"""Build an explicit local-only variant. Never modify the default extension."""
from pathlib import Path
import json
import shutil
import zipfile

ROOT = Path(__file__).resolve().parents[1]
dest = ROOT / "artifacts" / "connected-extension"
dest.mkdir(parents=True, exist_ok=True)
source = ROOT / "extension"
files = [p.name for p in source.iterdir() if p.suffix in (".js",".html",".css",".woff2",".txt")]
for name in files:
    shutil.copyfile(source / name, dest / name)
shutil.copyfile(ROOT / "scripts" / "handoff.js",dest / "handoff.js")
manifest = json.loads((source/"manifest.json").read_text())
manifest["version"] = "1.3.0.6"
manifest["version_name"] = "1.3.0-rc.2"
manifest["name"] = "ImmuneMesh — Local incident handoff"
csp = manifest["content_security_policy"]
csp["extension_pages"] = csp["extension_pages"].replace("connect-src 'none'", "connect-src ws://127.0.0.1:8767")
(dest/"manifest.json").write_text(json.dumps(manifest, indent=2)+"\n")
popup = dest / "popup.js"
src = popup.read_text()
anchor = "    renderReport(report,Object.freeze({...audit,reasoning}));"
assert src.count(anchor) == 1
popup.write_text("import { attachHandoff } from './handoff.js';\n" +
                 src.replace(anchor,anchor+"\n    attachHandoff(report,audit);"))
with zipfile.ZipFile(dest.parent/"ImmuneMesh-10-RC2-Extension.zip","w",zipfile.ZIP_DEFLATED) as z:
    for name in sorted([*files,"handoff.js","manifest.json"]):
        info = zipfile.ZipInfo(name)
        info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, (dest/name).read_bytes())
print(dest)
