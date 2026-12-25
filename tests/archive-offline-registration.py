"""Developer/CI packaging only; not included in the user ZIP."""
import argparse
from pathlib import Path, PurePosixPath
import stat
import zipfile

parser = argparse.ArgumentParser()
parser.add_argument("operation", choices=["pack", "extract"])
parser.add_argument("folder", type=Path)
parser.add_argument("archive", type=Path)
args = parser.parse_args()
max_files_exclusive = 66  # Previous limit of 60, the five extension icon PNGs, and web-table.mjs (#94).

if args.operation == "pack":
    with zipfile.ZipFile(args.archive, "x", compression=zipfile.ZIP_STORED) as out:
        files = sorted((p for p in args.folder.rglob("*") if p.is_file()),
                       key=lambda p: p.relative_to(args.folder).as_posix())
        assert 5 < len(files) < max_files_exclusive
        for file in files:
            assert not file.is_symlink()
            name = "csvbroin-registration-check/" + file.relative_to(args.folder).as_posix()
            info = zipfile.ZipInfo(name, (2020, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | 0o644) << 16
            body = file.read_bytes()
            assert len(body) < 1000000
            out.writestr(info, body, compress_type=zipfile.ZIP_STORED)
else:
    args.folder.mkdir(exist_ok=False)
    with zipfile.ZipFile(args.archive, "r") as src:
        names = set()
        assert 5 < len(src.infolist()) < max_files_exclusive
        for entry in src.infolist():
            name = entry.filename
            path = PurePosixPath(name)
            assert name not in names and "\\" not in name and ":" not in name
            assert not path.is_absolute() and ".." not in path.parts and path.parts[0] == "csvbroin-registration-check"
            assert stat.S_ISREG(entry.external_attr >> 16)
            assert not entry.is_dir() and entry.file_size < 1000000
            names.add(name)
            dest = args.folder.joinpath(*path.parts)
            dest.parent.mkdir(parents=True, exist_ok=True)
            with dest.open("xb") as file:
                file.write(src.read(entry))
        assert src.testzip() is None
