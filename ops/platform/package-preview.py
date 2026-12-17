#!/usr/bin/env python3
"""Create the manifest-verified additive LAN preview bundle from a source checkout."""
import argparse
import gzip
import hashlib
import io
import json
import os
import pathlib
import re
import subprocess
import tarfile
import tempfile


def main():
    root = pathlib.Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-dir', type=pathlib.Path, default=root/'.local/preview-packages')
    args = parser.parse_args()
    excluded = {'node_modules', 'dist', '.next', '.git', '.local', '__pycache__'}
    contents = {}
    try:
        tracked = subprocess.check_output(['git', 'ls-files', '-z'], cwd=root).decode().split('\0')
    except (OSError, subprocess.CalledProcessError):
        raise ValueError('Run the packager from a Git source checkout')
    for relative in tracked:
        if not relative.startswith(('platform/', 'web-next/', 'ops/platform/')):
            continue
        path = root/relative
        filename = path.name
        if any(part in excluded for part in path.relative_to(root).parts):
            continue
        if path.is_symlink():
            raise ValueError('Source symlinks are not supported: '+relative)
        if not path.is_file():
            raise ValueError('Tracked source is missing: '+relative)
        if path.suffix in {'.pyc', '.tsbuildinfo', '.log', '.key', '.pem', '.crt', '.sqlite', '.db', '.zip', '.gz'}:
            continue
        if (filename.startswith('.env') or '.env.' in filename or path.suffix == '.env') and not filename.endswith('.example'):
            continue
        if filename.endswith('-audit.json'):
            continue
        data = path.read_bytes()
        try:
            data.decode('utf-8')
            data = data.replace(b'\r\n', b'\n')
        except UnicodeDecodeError:
            pass
        values = re.findall(rb'(?:sk_(?:test|live)_[A-Za-z0-9]{24,}|FLWSECK_(?:TEST|LIVE)-[A-Za-z0-9-]{25,}|\bre_[A-Za-z0-9]{24,}\b|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)', data)
        if any(b'fictional' not in value.lower() for value in values):
            raise ValueError('Credential-shaped source value requires review: '+relative)
        contents[relative] = data
    for name in ['compose.platform.yaml', 'compose.platform-test.yaml']:
        contents[name] = (root/name).read_bytes().replace(b'\r\n', b'\n')
    contents = dict(sorted(contents.items()))
    if len(contents)+1 > 300 or sum(map(len, contents.values())) > 30*1024*1024:
        raise ValueError('Bundle exceeds the stage-preview limits')
    manifest = {name: hashlib.sha256(data).hexdigest() for name, data in contents.items()}
    release = hashlib.sha256(json.dumps(manifest, sort_keys=True, separators=(',', ':')).encode()).hexdigest()[:12]
    contents['SOURCE-SHA256.json'] = (json.dumps(manifest, sort_keys=True, indent=2)+'\n').encode()
    output = args.output_dir.resolve()
    output.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix='.preview-', dir=output)
    archive = output/('dexxadate-phase11-'+release+'.tar.gz')
    try:
        with os.fdopen(descriptor, 'wb') as raw:
            with gzip.GzipFile(filename='', mode='wb', fileobj=raw, mtime=0) as compressed:
                with tarfile.open(fileobj=compressed, mode='w', format=tarfile.PAX_FORMAT) as bundle:
                    for name, data in contents.items():
                        entry = tarfile.TarInfo(name)
                        entry.size = len(data)
                        entry.mode = 0o644
                        entry.mtime = 0
                        bundle.addfile(entry, io.BytesIO(data))
        digest = hashlib.sha256(pathlib.Path(temporary).read_bytes()).hexdigest()
        if archive.exists():
            if archive.is_symlink() or hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
                raise ValueError('Existing archive differs; use another output directory')
        else:
            # Exclusive output avoids replacing another bundle or following a symlink.
            with archive.open('xb') as destination, open(temporary, 'rb') as source:
                while chunk := source.read(1024*1024):
                    destination.write(chunk)
            archive.chmod(0o600)
        print(json.dumps({'release': release, 'files': len(contents), 'archive': str(archive), 'sha256': digest,
                          'scope': 'additive LAN platform preview; not a core/cloud production deployment'}))
    finally:
        pathlib.Path(temporary).unlink(missing_ok=True)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError) as error:
        raise SystemExit(str(error))
