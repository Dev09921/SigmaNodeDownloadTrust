// Bounded ZIP inspection and property-list extraction via Python's standard library.
export const ZIP_INSPECT = String.raw`
import json, shutil, stat, sys, zipfile
from pathlib import Path, PurePosixPath

archive_path, destination = sys.argv[1:]
root = Path(destination).resolve()
with zipfile.ZipFile(archive_path) as archive:
    entries = archive.infolist()
    if any(entry.filename == 'AndroidManifest.xml' and not entry.is_dir() for entry in entries):
        result = {'format': 'apk'}
        if len(entries) > 30000:
            result['inspectionLimit'] = 'APK entry count exceeds the inspection limit of 30000'
        elif sum(entry.file_size for entry in entries) > 2 * 1024 * 1024 * 1024:
            result['inspectionLimit'] = 'APK expanded size exceeds the inspection limit of 2 GiB'
        print(json.dumps(result))
        sys.exit(0)
    if len(entries) > 30000:
        raise ValueError('ZIP entry count exceeds limit')
    apps = set()
    for entry in entries:
        parts = PurePosixPath(entry.filename).parts
        if not parts or parts[0] == '__MACOSX':
            continue
        for index, part in enumerate(parts):
            if part.lower().endswith('.app'):
                apps.add('/'.join(parts[:index+1]))
                break
    if len(apps) != 1:
        print(json.dumps({'format': 'zip'}))
        sys.exit(0)
    app = next(iter(apps))
    app_parts = PurePosixPath(app).parts
    listing = {}
    expanded = 0
    for entry in entries:
        name = entry.filename.rstrip('/')
        parts = name.split('/')
        if tuple(parts[:len(app_parts)]) != app_parts:
            continue
        if not name or any(part in ('', '.', '..') or '\\' in part or '\x00' in part for part in parts):
            raise ValueError('unsafe ZIP entry path')
        if name in listing:
            raise ValueError('duplicate ZIP entry')
        mode = entry.external_attr >> 16
        kind = stat.S_IFMT(mode)
        if kind not in (0, stat.S_IFREG, stat.S_IFDIR, stat.S_IFLNK):
            raise ValueError('unsupported ZIP entry type')
        expanded += entry.file_size
        if expanded > 1024 * 1024 * 1024 or entry.flag_bits & 1:
            raise ValueError('ZIP expansion limit or encrypted entry')
        listing[name] = (entry, kind)
    for name in listing:
        for parent in PurePosixPath(name).parents:
            if str(parent) in listing and not listing[str(parent)][0].is_dir():
                raise ValueError('ZIP directory conflicts with another entry')
    symlinks = []
    for name, (entry, kind) in listing.items():
        target = root.joinpath(*name.split('/'))
        if kind == stat.S_IFLNK:
            if entry.file_size > 4096:
                raise ValueError('oversized symlink')
            link_to = archive.read(entry).decode('utf-8')
            if not link_to or link_to.startswith('/') or '\\' in link_to or '\x00' in link_to:
                raise ValueError('unsafe symbolic link')
            symlinks.append((target, link_to))
        elif entry.is_dir():
            target.mkdir(parents=True, exist_ok=True)
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(entry) as source, target.open('xb') as output:
                shutil.copyfileobj(source, output, length=128*1024)
    for target, link_to in symlinks:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.symlink_to(link_to)
    for target, _ in symlinks:
        if not target.resolve(strict=False).is_relative_to(root.joinpath(*app_parts)):
            raise ValueError('symbolic link escapes app bundle')
    bundle = root.joinpath(*app_parts)
    if not bundle.is_dir():
        raise ValueError('APP is not a bundle directory')
    print(json.dumps({'format': 'app', 'path': str(bundle)}))
`;

export const PLIST_INSPECT = String.raw`
import json, pathlib, plistlib, sys
root = pathlib.Path(sys.argv[1]).resolve()
info = (root / 'Contents' / 'Info.plist').resolve()
if not info.is_relative_to(root) or info.stat().st_size > 1024 * 1024:
    raise ValueError('invalid or oversized property list')
with info.open('rb') as source:
    data = plistlib.load(source)
record = {key: data.get(key) for key in ('CFBundleName', 'CFBundleDisplayName', 'CFBundleIdentifier', 'CFBundleShortVersionString', 'CFBundleVersion') if isinstance(data.get(key), str)}
name = data.get('CFBundleExecutable')
if isinstance(name, str) and name not in ('', '.', '..') and '/' not in name and '\\' not in name:
    executable = (root / 'Contents' / 'MacOS' / name).resolve()
    if executable.is_relative_to(root) and executable.is_file():
        record['executable'] = str(executable)
print(json.dumps(record))
`;

