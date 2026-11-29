#!/usr/bin/env python3
"""Unpack a legacy CBV with uncbv, validate sizes, and restore filename encoding."""

import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path, PureWindowsPath


def unpack(executable, archive, destination, charset):
    archive_size = Path(archive).stat().st_size
    with Path(archive).open("rb") as stream:
        header = stream.read(8)
        if len(header) < 8:
            raise ValueError("Truncated CBV header")
        magic, count, record_size = struct.unpack_from("<HHB", header)
        if magic != 8 or record_size not in (149, 173):
            raise ValueError("Expected a CBV archive with 149- or 173-byte directory records")
        directory = stream.read(count * record_size)
    if len(directory) != count * record_size:
        raise ValueError("Truncated CBV directory")

    members = []
    names = set()
    cursor = 8 + count * record_size
    for index in range(count):
        record = directory[index * record_size:(index + 1) * record_size]
        name = record[:128].split(b"\0", 1)[0]
        offset, packed, size = struct.unpack_from("<III", record, 128)
        # uncbv consumes contiguous blocks using the 32-bit size fields.
        if record_size == 173 and struct.unpack_from("<QQQ", record, 149) != (offset, packed, size):
            raise ValueError("Unsupported 64-bit CBV member bounds")
        if len(name) == 128 or offset != cursor or packed > 0x7fffffff or size > 0x7fffffff or offset + packed > archive_size:
            raise ValueError("Invalid CBV member bounds")
        cursor += packed
        original = PureWindowsPath(name.decode("windows-1252"))
        decoded = PureWindowsPath(name.decode(charset))
        if (not decoded.parts or decoded.drive or decoded.root
                or ".." in decoded.parts or original.drive or original.root
                or ".." in original.parts or any(":" in part for part in decoded.parts)):
            raise ValueError("Invalid archive member path")
        identity = str(decoded).casefold()
        if identity in names:
            raise ValueError("Duplicate archive member path")
        names.add(identity)
        members.append((Path(*original.parts), Path(*decoded.parts), size))

    databases = [decoded for _, decoded, _ in members if decoded.suffix.lower() == ".cbh"]
    if len(databases) != 1:
        raise ValueError("Expected exactly one .cbh database in the archive")

    # uncbv can report errors with exit code zero. Validate every member before
    # copying anything into the persistent database directory.
    with tempfile.TemporaryDirectory(prefix="yakov-cbv-") as temporary:
        staging = Path(temporary).resolve()
        subprocess.run([executable, "extract", archive, "--output=" + temporary,
                        "--no-confirm"], check=True, stdout=sys.stderr)
        for original, _, size in members:
            source = staging / original
            if source.is_symlink() or not source.is_file() or staging not in source.resolve().parents or source.stat().st_size != size:
                raise ValueError(f"Missing or incomplete archive member: {original}")
        destination = Path(destination).resolve()
        for original, decoded, _ in members:
            target = destination / decoded
            if destination not in target.resolve().parents:
                raise ValueError("Archive destination escapes scratch directory")
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(staging / original, target)
    return destination / databases[0]


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        print(unpack(*sys.argv[1:]))
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(f"CBV extraction failed: {error}")
