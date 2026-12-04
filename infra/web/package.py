"""Build and package the demo Lambda without credentials or development dependencies."""

from pathlib import Path
import os
import subprocess
import tempfile
import zipfile

root=Path(__file__).resolve().parents[2]
private=root/".scramble-private"
os.umask(0o077)
subprocess.run(["pnpm","build"],cwd=root,check=True)
with tempfile.TemporaryDirectory() as tmp:
    bundle=Path(tmp)/"adapter.mjs"
    subprocess.run([
      "pnpm","dlx","esbuild@0.27.3","infra/web/adapter.mjs","--bundle","--platform=node","--target=node24","--format=esm",
      '--banner:js=import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
      '--define:process.env.NODE_ENV="production"',f"--outfile={bundle}",
    ],cwd=root,check=True)
    assets=root/"dist"/"client"/"assets"
    archive=Path(tmp)/"web-package.zip"
    with zipfile.ZipFile(archive,"w",compression=zipfile.ZIP_DEFLATED) as z:
        z.write(bundle,"adapter.mjs")
        for asset in assets.iterdir():
            if asset.is_file(): z.write(asset,"assets/"+asset.name)
    os.replace(archive,private/"web-package.zip")
print("Server archive ready.")
