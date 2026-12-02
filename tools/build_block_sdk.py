"""Package the offline custom block toolkit for extraction on Linux or Windows."""
from pathlib import Path
import sys
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app.release import read_version


def build():
    version = read_version(ROOT)
    name = f"Pipeline-Studio-Block-SDK-{version}"
    output = ROOT / "desktop" / "dist" / "sdk"
    output.mkdir(parents=True, exist_ok=True)
    artifact = output / f"{name}.zip"
    files = [
        ROOT / "VERSION",
        ROOT / "app" / "static" / "core.js",
        ROOT / "tools" / "block-sdk.cjs",
        ROOT / "tools" / "studio-mcp.cjs",
        ROOT / "sdk" / "README.md",
        ROOT / "sdk" / "block.schema.json",
        *sorted((ROOT / "sdk" / "examples").glob("*.json")),
    ]
    with tempfile.TemporaryDirectory(prefix=".sdk-", dir=output) as temp:
        archive = Path(temp) / artifact.name
        with ZipFile(archive, "w", compression=ZIP_DEFLATED) as bundle:
            for file in files:
                bundle.write(file, (Path(name) / file.relative_to(ROOT)).as_posix())
        archive.replace(artifact)
    return artifact


if __name__ == "__main__":
    print(build())
