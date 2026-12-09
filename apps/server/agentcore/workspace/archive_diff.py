"""Zip-archive diff helpers shared by cloud turn-baseline diff (A1+).

Compares two workspace zip archives (``storage/_archive.zip_dir``) directly in
memory by POSIX path + SHA-256 content hash without extracting to disk.
"""

from __future__ import annotations

import hashlib
import io
import zipfile
from dataclasses import dataclass
from typing import Literal

ChangeType = Literal["added", "modified", "deleted"]


@dataclass(frozen=True)
class FileChange:
    """One file's base→result delta between two workspace archives."""

    path: str
    change_type: ChangeType
    base_sha: str | None
    result_sha: str | None
    is_binary: bool
    content: str | None
    size_bytes: int


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _decode_text(data: bytes) -> str | None:
    """Decode bytes as UTF-8 text, or ``None`` when binary."""
    if b"\x00" in data:
        return None
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return None


def read_archive_entries(archive: bytes) -> dict[str, bytes]:
    """Map POSIX path → file bytes for every file entry in a workspace zip."""
    entries: dict[str, bytes] = {}
    with zipfile.ZipFile(io.BytesIO(archive)) as zf:
        for member in zf.namelist():
            if member.endswith("/"):
                continue
            with zf.open(member) as src:
                entries[member] = src.read()
    return entries


def diff_archives(base_archive: bytes, result_archive: bytes) -> list[FileChange]:
    """Diff two workspace zips into a per-file change set, sorted by path."""
    base = read_archive_entries(base_archive)
    result = read_archive_entries(result_archive)
    changes: list[FileChange] = []

    for path in sorted(set(base) | set(result)):
        b = base.get(path)
        r = result.get(path)
        if b is not None and r is not None:
            if b == r:
                continue
            text = _decode_text(r)
            changes.append(
                FileChange(
                    path=path,
                    change_type="modified",
                    base_sha=_sha256(b),
                    result_sha=_sha256(r),
                    is_binary=text is None,
                    content=text,
                    size_bytes=len(r),
                )
            )
        elif r is not None:
            text = _decode_text(r)
            changes.append(
                FileChange(
                    path=path,
                    change_type="added",
                    base_sha=None,
                    result_sha=_sha256(r),
                    is_binary=text is None,
                    content=text,
                    size_bytes=len(r),
                )
            )
        else:
            changes.append(
                FileChange(
                    path=path,
                    change_type="deleted",
                    base_sha=_sha256(b),  # type: ignore[arg-type]  # b not None here
                    result_sha=None,
                    is_binary=False,
                    content=None,
                    size_bytes=0,
                )
            )
    return changes
