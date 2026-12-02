#!/usr/bin/env python3
"""Online SQLite snapshot and immutable media. No automatic deletion of backups."""
import argparse
import datetime
import os
import pathlib
import sqlite3
import tarfile
import tempfile

parser = argparse.ArgumentParser()
parser.add_argument('--data', required=True, help='Application DATA_DIR')
parser.add_argument('--output', required=True, help='Destination directory outside DATA_DIR')
args = parser.parse_args()
source = pathlib.Path(args.data).expanduser().resolve()
output = pathlib.Path(args.output).expanduser().resolve()
if not (source / 'staging.sqlite').is_file():
    raise SystemExit('No staging.sqlite found. Nothing was created or changed.')
if output == source or source in output.parents:
    raise SystemExit('Choose a backup destination outside DATA_DIR.')
output.mkdir(parents=True, exist_ok=True, mode=0o700)
stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
archive = output / f'souqna-data-{stamp}.tar.gz'
with tempfile.TemporaryDirectory(prefix='.souqna-snapshot-', dir=output) as tmp:
    snapshot = pathlib.Path(tmp) / 'staging.sqlite'
    with sqlite3.connect((source / 'staging.sqlite').as_uri() + '?mode=ro', uri=True) as src, sqlite3.connect(snapshot) as dst:
        src.backup(dst)
        if dst.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
            raise RuntimeError('SQLite integrity check failed')
    os.chmod(snapshot, 0o600)
    pending = pathlib.Path(tmp) / 'backup.tar.gz'
    with tarfile.open(pending, 'w:gz') as tar:
        tar.add(snapshot, arcname='staging.sqlite')
        if (source / 'media').is_dir():
            tar.add(source / 'media', arcname='media')
    os.chmod(pending, 0o600)
    os.replace(pending, archive)
print(archive)
