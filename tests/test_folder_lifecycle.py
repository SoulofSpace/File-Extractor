"""Removing a folder or deleting files from disk must clean the whole index."""
import sqlite3

import numpy as np

from intellifile.database import Database
from intellifile.models import DiscoveredFile
from intellifile.vector_store import SQLiteFlatVectorStore


def _add(db, folder_id, path):
    st = path.stat()
    return db.upsert_file(folder_id, DiscoveredFile(path, path.suffix, st.st_size, st.st_ctime, st.st_mtime))


def _count(db_path, sql, args=()):
    with sqlite3.connect(db_path) as conn:
        return conn.execute(sql, args).fetchone()[0]


def test_remove_folder_drops_files_and_derived_rows(tmp_path):
    folder = tmp_path / "docs"
    folder.mkdir()
    a = folder / "a.txt"
    a.write_text("alpha")
    b = folder / "b.txt"
    b.write_text("beta")
    db_path = tmp_path / "t.sqlite3"
    db = Database(db_path)
    store = SQLiteFlatVectorStore(db_path)
    folder_id = db.add_folder(folder)
    ids = [_add(db, folder_id, a), _add(db, folder_id, b)]
    store.add_vectors("file", ids, np.ones((2, 8), dtype=np.float32), "test-model")
    db.upsert_file_chunks(ids[0], [{"chunk_index": 0, "chunk_text": "alpha"}])

    assert db.folder_id_for_path(str(folder)) == folder_id
    assert db.remove_folder(folder_id) == 2

    assert _count(db_path, "SELECT COUNT(*) FROM indexed_folders") == 0
    assert _count(db_path, "SELECT COUNT(*) FROM files") == 0
    assert _count(db_path, "SELECT COUNT(*) FROM file_search") == 0
    assert _count(db_path, "SELECT COUNT(*) FROM files_fts_semantic") == 0
    assert _count(db_path, "SELECT COUNT(*) FROM file_chunks") == 0
    assert _count(db_path, "SELECT COUNT(*) FROM embeddings") == 0
    store.invalidate_all()
    assert store.query_nearest(np.ones(8, dtype=np.float32), "test-model") == []


def test_reconcile_removes_files_deleted_from_disk(tmp_path):
    folder = tmp_path / "pics"
    folder.mkdir()
    keep = folder / "keep.txt"
    keep.write_text("stay")
    gone = folder / "gone.txt"
    gone.write_text("bye")
    db_path = tmp_path / "t.sqlite3"
    db = Database(db_path)
    folder_id = db.add_folder(folder)
    _add(db, folder_id, keep)
    gone_id = _add(db, folder_id, gone)
    gone.unlink()

    assert db.reconcile_missing_files(folder_id=folder_id) == 1
    assert _count(db_path, "SELECT COUNT(*) FROM files") == 1
    assert _count(db_path, "SELECT COUNT(*) FROM file_search WHERE file_id = ?", (str(gone_id),)) == 0


def test_foreign_keys_are_enforced_on_every_connection(tmp_path):
    db = Database(tmp_path / "t.sqlite3")
    with db.connection() as conn:
        assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1
