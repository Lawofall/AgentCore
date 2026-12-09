"""Unit tests for the workspace zip archive diff helper (used by turn_diff)."""

import hashlib
import io
import zipfile

from agentcore.workspace.archive_diff import diff_archives


def _zip(files: dict[str, bytes]) -> bytes:
    """Build a snapshot-shaped zip (POSIX names, file entries) from path → bytes."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for path, content in files.items():
            zf.writestr(path, content)
    return buf.getvalue()


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def test_diff_archives_detects_add_modify_delete():
    base = _zip({"a.py": b"old", "keep.py": b"same", "gone.py": b"bye"})
    result = _zip({"a.py": b"new", "keep.py": b"same", "added.py": b"hi"})

    changes = {c.path: c for c in diff_archives(base, result)}

    assert "keep.py" not in changes
    assert [c.path for c in diff_archives(base, result)] == [
        "a.py",
        "added.py",
        "gone.py",
    ]

    mod = changes["a.py"]
    assert mod.change_type == "modified"
    assert mod.base_sha == _sha(b"old") and mod.result_sha == _sha(b"new")
    assert mod.content == "new" and mod.is_binary is False and mod.size_bytes == 3

    add = changes["added.py"]
    assert add.change_type == "added"
    assert add.base_sha is None and add.result_sha == _sha(b"hi")
    assert add.content == "hi" and add.size_bytes == 2

    rm = changes["gone.py"]
    assert rm.change_type == "deleted"
    assert rm.base_sha == _sha(b"bye") and rm.result_sha is None
    assert rm.content is None and rm.size_bytes == 0


def test_diff_archives_binary_result_has_no_inline_text():
    blob = b"\x89PNG\x00\x01\x02"
    changes = diff_archives(_zip({}), _zip({"img.png": blob}))

    assert len(changes) == 1
    c = changes[0]
    assert c.change_type == "added"
    assert c.is_binary is True and c.content is None
    assert c.result_sha == _sha(blob) and c.size_bytes == len(blob)


def test_diff_archives_identical_is_empty():
    same = _zip({"a.py": b"x", "b/c.txt": b"y"})
    assert diff_archives(same, same) == []
