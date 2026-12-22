"""
vector_store.py — SQLiteFlatVectorStore implementation for FILE XTRACTOR V2.
Decoupled vector storage and nearest-neighbor search backed by SQLite BLOB storage
and memory-mapped NumPy matrices for sub-millisecond retrieval.
"""

from __future__ import annotations

import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple
import numpy as np

from .domain.interfaces import VectorMatch, VectorStore


class _ModelIndex:
    """In-memory cache for fast vector dot-product similarity."""

    def __init__(self, dimension: int):
        self.dimension = dimension
        self.entities: List[Tuple[str, int]] = []  # [(entity_type, entity_id), ...]
        self.matrix: Optional[np.ndarray] = None   # Shape: [N, dimension], float32

    def set_vectors(self, entities: List[Tuple[str, int]], matrix: np.ndarray) -> None:
        self.entities = entities
        if len(entities) > 0 and matrix.shape[0] == len(entities):
            # Ensure float32 and L2-normalized
            norms = np.linalg.norm(matrix, axis=1, keepdims=True)
            norms[norms == 0] = 1.0
            self.matrix = (matrix / norms).astype(np.float32)
        else:
            self.matrix = None


class _ChunkIndex:
    """In-memory compact prefix matrix plus full precision vectors for rescoring."""

    def __init__(self, chunk_ids: np.ndarray, file_ids: np.ndarray, pages: np.ndarray,
                 texts: List[str], prefixes: np.ndarray, prefix_norms: np.ndarray,
                 full_vectors: np.ndarray):
        self.chunk_ids = chunk_ids
        self.file_ids = file_ids
        self.pages = pages
        self.texts = texts
        self.prefixes = prefixes
        self.prefix_norms = prefix_norms
        self.full_vectors = full_vectors
        self.prefix_tensor: Optional[Any] = None


class SQLiteFlatVectorStore(VectorStore):
    """
    Concrete VectorStore backed by SQLite's embeddings table.
    Maintains fast in-memory normalized matrices for zero-friction sub-millisecond
    cosine similarity searches, with zero C++ compilation dependencies.
    """

    def __init__(self, db_path: Path | str):
        self.db_path = Path(db_path)
        self._lock = threading.RLock()
        self._indices: Dict[str, _ModelIndex] = {}  # model_name -> _ModelIndex
        self._dirty_models: set[str] = set()
        self._chunk_indices: Dict[str, _ChunkIndex] = {}
        self._dirty_chunk_indices: set[str] = set()
        self._initialize_table()

    @contextmanager
    def _connection(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode = WAL;")
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    def _initialize_table(self) -> None:
        with self._lock, self._connection() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS embeddings (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    entity_type TEXT NOT NULL,
                    entity_id INTEGER NOT NULL,
                    model_name TEXT NOT NULL,
                    model_version TEXT NOT NULL,
                    dimension INTEGER NOT NULL,
                    normalization TEXT NOT NULL DEFAULT 'l2',
                    vector BLOB NOT NULL,
                    created_at TEXT NOT NULL,
                    UNIQUE(entity_type, entity_id, model_name)
                );
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_embeddings_lookup ON embeddings(entity_type, entity_id, model_name);"
            )
            conn.commit()

    @staticmethod
    def _now() -> str:
        return datetime.now(timezone.utc).isoformat()

    def add_vectors(
        self,
        entity_type: str,
        entity_ids: List[int],
        vectors: np.ndarray,
        model_name: str,
        model_version: str = "v1",
        normalization: str = "l2",
    ) -> None:
        if len(entity_ids) == 0 or len(vectors) == 0:
            return

        if len(entity_ids) != len(vectors):
            raise ValueError(f"Mismatch: {len(entity_ids)} ids vs {len(vectors)} vectors")

        vec_array = np.asarray(vectors, dtype=np.float32)
        dim = int(vec_array.shape[1])
        now = self._now()

        # Batch write to SQLite
        with self._lock, self._connection() as conn:
            params = []
            for eid, vec in zip(entity_ids, vec_array):
                blob = vec.tobytes()
                params.append((entity_type, eid, model_name, model_version, dim, normalization, blob, now))

            conn.executemany(
                """
                INSERT INTO embeddings (
                    entity_type, entity_id, model_name, model_version,
                    dimension, normalization, vector, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(entity_type, entity_id, model_name) DO UPDATE SET
                    model_version = excluded.model_version,
                    dimension = excluded.dimension,
                    normalization = excluded.normalization,
                    vector = excluded.vector,
                    created_at = excluded.created_at
                """,
                params,
            )
            conn.commit()
            # Defer a full matrix refresh until retrieval. Ingestion writes one
            # file at a time, so rebuilding the entire matrix here is quadratic.
            self._dirty_models.add(model_name)

    def query_nearest(
        self,
        query_vector: np.ndarray,
        model_name: str,
        k: int = 50,
        threshold: float = 0.0,
        filter_fn: Optional[Callable[[int], bool]] = None,
    ) -> List[VectorMatch]:
        with self._lock:
            if model_name not in self._indices or model_name in self._dirty_models:
                self.rebuild_index(model_name)

            index = self._indices.get(model_name)
            if index is None or index.matrix is None or len(index.entities) == 0:
                return []

            q = np.asarray(query_vector, dtype=np.float32).flatten()
            norm = np.linalg.norm(q)
            if norm == 0:
                return []
            q = q / norm

            # Cosine similarity via fast matrix-vector dot product
            scores = index.matrix @ q

            # Get indices sorted descending by score
            sorted_indices = np.argsort(-scores)

            matches: List[VectorMatch] = []
            for idx in sorted_indices:
                score = float(scores[idx])
                if score < threshold:
                    break

                entity_type, entity_id = index.entities[idx]
                if filter_fn is not None and not filter_fn(entity_id):
                    continue

                matches.append(
                    VectorMatch(
                        entity_type=entity_type,
                        entity_id=entity_id,
                        similarity=score,
                        metadata={"model_name": model_name},
                    )
                )
                if len(matches) >= k:
                    break

            return matches

    def delete_vectors(self, entity_type: str, entity_ids: List[int]) -> None:
        if not entity_ids:
            return

        with self._lock, self._connection() as conn:
            placeholders = ",".join("?" for _ in entity_ids)
            conn.execute(
                f"DELETE FROM embeddings WHERE entity_type = ? AND entity_id IN ({placeholders})",
                [entity_type] + list(entity_ids),
            )
            conn.commit()
            self._dirty_models.update(self._indices)

    def rebuild_index(self, model_name: str) -> None:
        with self._lock, self._connection() as conn:
            rows = conn.execute(
                """
                SELECT entity_type, entity_id, dimension, vector
                FROM embeddings
                WHERE model_name = ?
                ORDER BY id ASC
                """,
                (model_name,),
            ).fetchall()

            if not rows:
                self._indices[model_name] = _ModelIndex(dimension=0)
                self._dirty_models.discard(model_name)
                return

            dim = int(rows[0]["dimension"])
            entities: List[Tuple[str, int]] = []
            vec_list: List[np.ndarray] = []

            for r in rows:
                entities.append((str(r["entity_type"]), int(r["entity_id"])))
                arr = np.frombuffer(r["vector"], dtype=np.float32)
                vec_list.append(arr)

            matrix = np.vstack(vec_list) if vec_list else np.empty((0, dim), dtype=np.float32)
            idx = _ModelIndex(dimension=dim)
            idx.set_vectors(entities, matrix)
            self._indices[model_name] = idx
            self._dirty_models.discard(model_name)

    def entity_ids_with_vectors(self, model_name: str, entity_type: str = "file") -> set[int]:
        """IDs that already have a stored vector for this model."""
        with self._lock, self._connection() as conn:
            rows = conn.execute(
                "SELECT entity_id FROM embeddings WHERE entity_type = ? AND model_name = ?",
                (entity_type, model_name),
            ).fetchall()
        return {int(r[0]) for r in rows}

    def invalidate_all(self) -> None:
        """Rebuild every in-memory index on next use (after rows were deleted in SQL)."""
        with self._lock:
            self._dirty_models.update(self._indices.keys())
            self._dirty_chunk_indices.update(("hybrid", "pure"))

    def invalidate_chunk_index(self, mode: Optional[str] = None) -> None:
        """Defer chunk cache refresh until the next search for that mode."""
        with self._lock:
            if mode is None:
                self._dirty_chunk_indices.update(("hybrid", "pure"))
            else:
                normalized = "pure" if str(mode).lower() in ("pure", "gemma_pure") else "hybrid"
                self._dirty_chunk_indices.add(normalized)

    def rebuild_chunk_index(self, mode: str = "hybrid") -> int:
        """Load persisted chunk vectors into contiguous arrays for funnel search."""
        mode = "pure" if str(mode).lower() in ("pure", "gemma_pure") else "hybrid"
        small_col = "gemma_pure_f32" if mode == "pure" else "gemma_hybrid_int8_256"
        full_col = "gemma_pure_f32" if mode == "pure" else "gemma_hybrid_f32"
        with self._lock, self._connection() as conn:
            try:
                rows = conn.execute(
                    f"""SELECT chunk_id, file_id, page_number, chunk_text,
                               {small_col} AS prefix_vector, {full_col} AS full_vector
                        FROM file_chunks
                        WHERE {small_col} IS NOT NULL AND {full_col} IS NOT NULL
                        ORDER BY chunk_id"""
                ).fetchall()
            except sqlite3.OperationalError:
                self._chunk_indices.pop(mode, None)
                self._dirty_chunk_indices.discard(mode)
                return 0

        if not rows:
            self._chunk_indices.pop(mode, None)
            self._dirty_chunk_indices.discard(mode)
            return 0
        valid = []
        for row in rows:
            full = np.frombuffer(row["full_vector"], dtype=np.float32)
            if len(full) < 256:
                continue
            if mode == "hybrid":
                prefix = np.frombuffer(row["prefix_vector"], dtype=np.int8)
                if len(prefix) != 256:
                    continue
            else:
                prefix = np.clip(np.rint(full[:256] * 127.0), -127, 127).astype(np.int8)
            valid.append((row, prefix, full))
        if not valid:
            self._chunk_indices.pop(mode, None)
            self._dirty_chunk_indices.discard(mode)
            return 0
        # A dimension switch can leave old and new chunks side by side until
        # files are reindexed. Compare the shared Matryoshka prefix meanwhile.
        common_dim = min(len(item[2]) for item in valid)
        prefixes = np.ascontiguousarray(np.vstack([item[1] for item in valid]), dtype=np.int8)
        prefix_norms = np.linalg.norm(prefixes.astype(np.float32), axis=1).astype(np.float32)
        full_vectors = np.vstack([item[2][:common_dim] for item in valid])
        full_norms = np.linalg.norm(full_vectors, axis=1, keepdims=True)
        full_norms[full_norms == 0] = 1.0
        full_vectors /= full_norms
        del full_norms
        valid_count = len(valid)
        self._chunk_indices[mode] = _ChunkIndex(
            chunk_ids=np.asarray([int(item[0]["chunk_id"]) for item in valid], dtype=np.int64),
            file_ids=np.asarray([int(item[0]["file_id"]) for item in valid], dtype=np.int64),
            pages=np.asarray([int(item[0]["page_number"] or 1) for item in valid], dtype=np.int32),
            texts=[str(item[0]["chunk_text"] or "") for item in valid],
            prefixes=prefixes,
            prefix_norms=prefix_norms,
            full_vectors=full_vectors,
        )
        del rows, valid
        self._dirty_chunk_indices.discard(mode)
        return valid_count

    def query_chunks(
        self,
        query_vector: np.ndarray,
        mode: str = "hybrid",
        candidate_count: int = 200,
        k: int = 50,
        threshold: float = 0.0,
    ) -> List[VectorMatch]:
        """Two-stage Matryoshka candidate search with parent-file aggregation.

        Stage 1 ranks the 256d signed-int8 prefix in a single vectorized matrix
        product. Stage 2 recomputes exact full-vector cosine scores for those
        candidates and aggregates the best two chunks for each parent file.
        """
        mode = "pure" if str(mode).lower() in ("pure", "gemma_pure") else "hybrid"
        with self._lock:
            index = self._chunk_indices.get(mode)
            if index is None or mode in self._dirty_chunk_indices:
                self.rebuild_chunk_index(mode)
                index = self._chunk_indices.get(mode)
            if index is None or not len(index.file_ids):
                return []

            query = np.asarray(query_vector, dtype=np.float32).reshape(-1)
            if len(query) < 256:
                return []
            full_dim = index.full_vectors.shape[1]
            common_dim = min(len(query), full_dim)
            query = query[:common_dim]
            norm = float(np.linalg.norm(query))
            if norm <= 1e-12:
                return []
            query = query / norm

            qprefix = np.clip(np.rint(query[:256] * 127.0), -127, 127).astype(np.int8)
            qnorm = max(float(np.linalg.norm(qprefix.astype(np.float32))), 1.0)
            try:
                import torch
                if not hasattr(torch, "_int_mm"):
                    raise RuntimeError("This PyTorch build has no int8 matrix kernel")
                if index.prefix_tensor is None:
                    index.prefix_tensor = torch.from_numpy(index.prefixes)
                q_tensor = torch.from_numpy(qprefix.reshape(256, 1))
                dots = torch._int_mm(index.prefix_tensor, q_tensor).numpy().reshape(-1)
            except Exception:
                # Portable correctness fallback for builds without a CPU int8
                # GEMM kernel. Supported PyTorch builds use the int8 path above.
                dots = index.prefixes.astype(np.int32) @ qprefix.astype(np.int32)
            coarse_scores = dots / np.maximum(index.prefix_norms * qnorm, 1.0)

            take = min(max(1, int(candidate_count)), len(coarse_scores))
            selected = np.argpartition(-coarse_scores, take - 1)[:take]
            selected = selected[np.argsort(-coarse_scores[selected])]
            exact = index.full_vectors[selected, :common_dim] @ query

            by_file: dict[int, list[tuple[float, int, int, str]]] = {}
            for offset, score in zip(selected.tolist(), exact.tolist()):
                fid = int(index.file_ids[offset])
                by_file.setdefault(fid, []).append(
                    (float(score), int(index.chunk_ids[offset]), int(index.pages[offset]), index.texts[offset])
                )

            results: list[VectorMatch] = []
            for file_id, chunks in by_file.items():
                chunks.sort(key=lambda item: item[0], reverse=True)
                best = chunks[0]
                second = chunks[1][0] if len(chunks) > 1 else 0.0
                aggregate = 0.75 * best[0] + 0.25 * second
                if aggregate < threshold:
                    continue
                results.append(VectorMatch(
                    entity_type="file",
                    entity_id=file_id,
                    similarity=float(aggregate),
                    metadata={
                        "chunk_id": best[1],
                        "page_number": best[2],
                        "snippet": best[3][:500],
                        "best_chunk_similarity": best[0],
                        "second_chunk_similarity": second,
                        "retrieval_stage": 2,
                    },
                ))
            results.sort(key=lambda match: match.similarity, reverse=True)
            return results[: max(0, int(k))]
