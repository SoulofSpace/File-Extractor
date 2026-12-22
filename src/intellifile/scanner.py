import logging
import os
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Optional
import numpy as np

from PySide6.QtCore import QThread, Signal

logger = logging.getLogger(__name__)
_TIER2_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="file-xtractor-tier2")

from .database import Database
from .extractors import extract_file_content
from .models import DiscoveredFile, SUPPORTED_EXTENSIONS
from .domain.hashing import fast_mtime_size_check, compute_sha256
from .domain.phash import compute_phash

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tiff"}

# Extensions eligible for text or OCR extraction
EXTRACTABLE_EXTENSIONS = {
    # Text documents & code
    ".pdf", ".docx", ".txt", ".md", ".json", ".csv", ".py", ".js",
    ".ts", ".html", ".css", ".xml", ".yaml", ".yml", ".sql", ".c", ".cpp",
    # Images (OCR)
    ".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tiff",
}

IGNORED_SCAN_EXTS = {".db", ".db-wal", ".db-shm", ".sqlite", ".sqlite3"}


class ScanWorker(QThread):
    """
    Background worker thread that scans directories, registers files,
    and extracts text + OCR text.

    Bulletproof design:
      • Never terminates early due to unsupported, locked, or corrupted files.
      • Catches all exceptions at the individual file boundary.
      • Gracefully skips unsupported formats and records errors for corrupted files.
    """
    progress = Signal(int, int, str)
    completed = Signal(int, int)
    failed = Signal(str)

    def __init__(
        self,
        arg1: Any,
        arg2: Any,
        paths: list[Path] | None = None,
        enable_vlm: bool = True,
        parent=None,
        privacy_engine: Optional[Any] = None,
        person_service: Optional[Any] = None,
        embedding_provider: Optional[Any] = None,
        vector_store: Optional[Any] = None,
    ) -> None:
        super().__init__(parent)
        self.enable_vlm = enable_vlm
        self._doc_service: Optional[Any] = None
        self._privacy_engine: Optional[Any] = privacy_engine
        self._person_service: Optional[Any] = person_service
        self._embedding_provider = embedding_provider
        self._vector_store = vector_store
        # Handle flexible argument ordering for backward compatibility:
        # ScanWorker(path, database) OR ScanWorker(database, path/folder_id, ...)
        if isinstance(arg1, Database):
            self.database: Database = arg1
            self.folder_path: Path = Path(arg2)
        else:
            self.folder_path: Path = Path(arg1)
            self.database: Database = arg2

        self.paths = paths
        # Ensure the folder is registered in the database
        try:
            self.folder_id = self.database.add_folder(self.folder_path)
        except Exception:
            self.folder_id = 1

    def supported_paths(self) -> list[Path]:
        """Collects all existing files in the directory tree."""
        if self.paths is not None:
            return [path for path in self.paths if path.is_file()]

        found: list[Path] = []
        try:
            for root, _directories, names in os.walk(self.folder_path, followlinks=False):
                for name in names:
                    try:
                        p = Path(root) / name
                        if p.suffix.lower() in IGNORED_SCAN_EXTS:
                            continue
                        found.append(p)
                    except Exception:
                        continue
        except Exception:
            pass
        return found

    def _run_tier2_understanding(self, path: Path, file_id: int, sha_hash: str, job_id: Optional[int]) -> None:
        """Run optional VLM analysis away from the foreground scan path."""
        try:
            if job_id is not None and hasattr(self.database, "update_ingestion_job"):
                self.database.update_ingestion_job(job_id, "in_progress")
            if self._doc_service is None:
                from .vlm.document_understanding import DocumentUnderstandingService
                self._doc_service = DocumentUnderstandingService(self.database)
            self.database.upsert_index_job(self.folder_id, str(path), stage="understanding", status="in_progress")
            self._doc_service.process_file(path, file_id, sha_hash)
            self._index_file_embeddings(file_id, path)
            self.database.upsert_index_job(self.folder_id, str(path), stage="complete", status="completed")
            if job_id is not None and hasattr(self.database, "update_ingestion_job"):
                self.database.update_ingestion_job(job_id, "completed")
        except Exception as exc:
            logger.debug("Background VLM understanding skipped for %s: %s", path.name, exc)
            if job_id is not None and hasattr(self.database, "update_ingestion_job"):
                try:
                    self.database.update_ingestion_job(job_id, "failed", str(exc))
                except Exception:
                    pass
            try:
                self.database.upsert_index_job(self.folder_id, str(path), stage="understanding", status="failed", error=str(exc))
            except Exception:
                pass

    @staticmethod
    def _text_chunks(text: str, max_chars: int = 1200, overlap: int = 160) -> list[str]:
        clean = (text or "").strip()
        if not clean:
            return [""]
        chunks = []
        start = 0
        while start < len(clean):
            end = min(len(clean), start + max_chars)
            if end < len(clean):
                boundary = clean.rfind("\n", start + max_chars // 2, end)
                if boundary > start:
                    end = boundary
            chunk = clean[start:end].strip()
            if chunk:
                chunks.append(chunk)
            if end >= len(clean):
                break
            start = max(start + 1, end - overlap)
        return chunks or [clean]

    def _index_file_embeddings(
        self,
        file_id: int,
        path: Path,
        native_text: Optional[str] = None,
        ocr_text: Optional[str] = None,
    ) -> None:
        """Index file/chunk vectors without rerunning OCR or VLM during Tier 1 refresh."""
        provider = self._embedding_provider
        if provider is None or self._vector_store is None or not hasattr(provider, "embed_text"):
            return
        try:
            record = self.database.get_file_by_id(file_id) or {}
            if (native_text is None or ocr_text is None) and self._privacy_engine and str(record.get("privacy_state", "")).upper() in ("PROTECTED", "HIDDEN"):
                try:
                    record = self._privacy_engine.decrypt_file_record(record, is_authenticated=True)
                except Exception:
                    pass
            native = str(native_text if native_text is not None else record.get("extracted_text") or "")
            ocr = str(ocr_text if ocr_text is not None else record.get("ocr_text") or "")
            if native.startswith("enc:v1:"):
                native = ""
            if ocr.startswith("enc:v1:"):
                ocr = ""
            title = str(record.get("filename") or path.name)
            text = "\n".join(part for part in (title, native, ocr) if part)
            person_names = []
            if hasattr(self.database, "get_file_persons"):
                person_names = [str(person.get("name") or "") for person in self.database.get_file_persons(file_id)]
            descriptors = []
            sensitivity = str(record.get("sensitivity_class") or "").upper()
            descriptors_by_class = {
                "ID_DOCUMENT": "personal identity card, my id card, government issued photo ID proof",
                "BANKING_FINANCE": "bank statement, account statement, personal banking document",
                "CONFIDENTIAL": "confidential private document",
            }
            if sensitivity in descriptors_by_class:
                descriptors.append(descriptors_by_class[sensitivity])
            visual_attributes: list[str] = []
            if hasattr(self.database, "get_document_understanding"):
                understanding = self.database.get_document_understanding(file_id) or {}
                for key in ("objects", "visual_concepts", "colors", "activities", "relationships", "description"):
                    value = understanding.get(key)
                    if isinstance(value, str):
                        try:
                            parsed = json.loads(value)
                            value = parsed if isinstance(parsed, list) else [parsed]
                        except Exception:
                            value = [value]
                    if isinstance(value, list):
                        visual_attributes.extend(str(item) for item in value if item)

            mode = getattr(getattr(provider, "mode", None), "value", "LEGACY")
            is_gemma = mode in ("HYBRID_MAX_PRECISION", "GEMMA_PURE")
            chunks = self._text_chunks("\n\n".join(part for part in (native, ocr) if part))
            image = str(path) if path.suffix.lower() in IMAGE_EXTENSIONS else None
            video = str(path) if path.suffix.lower() in {".mp4", ".mkv", ".avi", ".mov", ".webm", ".m4v"} else None
            audio = str(path) if path.suffix.lower() in {".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg", ".wma"} else None
            vectors: list[np.ndarray] = []
            stored_chunks: list[dict] = []
            for chunk_index, chunk_text in enumerate(chunks):
                if mode == "HYBRID_MAX_PRECISION":
                    payload_text = provider.build_hybrid_payload(
                        text=f"{title}\n{chunk_text}".strip(),
                        person_names=person_names,
                        sensitivity_descriptors=descriptors,
                        visual_attributes=visual_attributes,
                    )
                    if hasattr(provider, "embed_interleaved"):
                        vector = provider.embed_interleaved(
                            text=payload_text,
                            image=image if chunk_index == 0 else None,
                            video=video if chunk_index == 0 else None,
                            audio=audio if chunk_index == 0 else None,
                        )
                    elif image:
                        vector = provider.embed_multimodal({"text": payload_text + " <|image|>", "image": [image]})
                    else:
                        vector = provider.embed_batch([payload_text])[0]
                    full_key = "gemma_hybrid_f32"
                    prefix_key = "gemma_hybrid_int8_256"
                    chunk_record = {
                        "chunk_index": chunk_index,
                        "page_number": 1,
                        "chunk_text": chunk_text or title,
                        full_key: np.asarray(vector, dtype=np.float32).tobytes(),
                        prefix_key: provider.quantize_matryoshka_prefix(vector, 256).tobytes(),
                    }
                elif mode == "GEMMA_PURE":
                    if (image or video or audio) and chunk_index == 0 and not chunk_text:
                        vector = provider.embed_multimodal(image or video or audio)
                    elif chunk_index == 0 and (image or video or audio) and hasattr(provider, "embed_interleaved"):
                        vector = provider.embed_interleaved(text=chunk_text, image=image, video=video, audio=audio)
                    else:
                        vector = provider.embed_batch([chunk_text or title])[0]
                    full_key = "gemma_pure_f32"
                    chunk_record = {
                        "chunk_index": chunk_index,
                        "page_number": 1,
                        "chunk_text": chunk_text or title,
                        full_key: np.asarray(vector, dtype=np.float32).tobytes(),
                    }
                else:
                    vector = provider.embed_batch([chunk_text or title])[0]
                    chunk_record = {"chunk_index": chunk_index, "page_number": 1, "chunk_text": chunk_text or title}
                vector = np.asarray(vector, dtype=np.float32).reshape(-1)
                norm = float(np.linalg.norm(vector))
                if norm > 1e-12:
                    vector = vector / norm
                    vectors.append(vector.astype(np.float32))
                stored_chunks.append(chunk_record)

            if not vectors:
                return
            file_vector = np.mean(np.vstack(vectors), axis=0)
            file_norm = float(np.linalg.norm(file_vector))
            if file_norm > 1e-12:
                file_vector = (file_vector / file_norm).astype(np.float32)
                try:
                    self._vector_store.add_vectors(
                        "file", [int(file_id)], file_vector.reshape(1, -1),
                        getattr(provider, "storage_model_name", provider.model_name), model_version=provider.model_version,
                    )
                except TypeError:
                    self._vector_store.add_vectors(
                        "file", [int(file_id)], file_vector.reshape(1, -1),
                        getattr(provider, "storage_model_name", provider.model_name),
                    )
            if is_gemma and hasattr(self.database, "upsert_file_chunks"):
                self.database.upsert_file_chunks(file_id, stored_chunks)
                if hasattr(self._vector_store, "invalidate_chunk_index"):
                    self._vector_store.invalidate_chunk_index("pure" if mode == "GEMMA_PURE" else "hybrid")
        except Exception:
            logger.warning("Vector indexing failed for %s", path.name, exc_info=True)

    def run(self) -> None:
        failures = 0
        try:
            paths = self.supported_paths()
            total = len(paths)
            if total == 0:
                self.database.mark_folder_scanned(self.folder_id)
                self.completed.emit(0, 0)
                return

            # Files that have no vector for the current engine yet (for example
            # after switching engines, or after an indexing failure).
            vectorized_ids: Optional[set[int]] = None
            provider = self._embedding_provider
            if provider is not None and self._vector_store is not None and hasattr(self._vector_store, "entity_ids_with_vectors"):
                try:
                    vectorized_ids = self._vector_store.entity_ids_with_vectors(
                        getattr(provider, "storage_model_name", provider.model_name)
                    )
                except Exception:
                    logger.warning("Could not read existing vectors", exc_info=True)

            pending_by_path: dict[str, list[dict]] = {}
            if hasattr(self.database, "get_pending_ingestion_jobs"):
                try:
                    for pending_job in self.database.get_pending_ingestion_jobs(limit=max(100, total * 3)):
                        pending_by_path.setdefault(str(pending_job.get("file_path") or ""), []).append(pending_job)
                except Exception:
                    logger.debug("Could not load pending ingestion jobs", exc_info=True)

            for number, path in enumerate(paths, start=1):
                ingestion_job_ids: list[int] = []
                tier2_job_id: Optional[int] = None
                tier2_payload: Optional[tuple[Path, int, str]] = None
                try:
                    # 1. Skip if file was deleted or unreadable
                    if not path.is_file():
                        continue

                    # 2. Query file stat & check fast-path
                    stat = path.stat()
                    ext = path.suffix.lower()
                    resolved = path.resolve()
                    resolved_str = str(resolved)

                    existing = self.database.get_file_by_path(resolved_str)
                    is_unmodified = (
                        existing is not None
                        and existing.get("indexing_status") == "indexed"
                        and abs(existing.get("modified_at", 0) - stat.st_mtime) < 1e-4
                        and existing.get("size_bytes", 0) == stat.st_size
                        and existing.get("sha256_hash") is not None
                    )

                    if is_unmodified:
                        pending = pending_by_path.get(resolved_str, [])
                        pending_tiers = {int(job.get("tier", -1)) for job in pending}
                        if self.enable_vlm and 2 in pending_tiers:
                            for pending_job in pending:
                                if int(pending_job.get("tier", -1)) == 2:
                                    _TIER2_EXECUTOR.submit(
                                        self._run_tier2_understanding,
                                        resolved,
                                        int(existing["id"]),
                                        str(existing.get("sha256_hash") or ""),
                                        int(pending_job["job_id"]),
                                    )
                        if not pending_tiers.intersection({0, 1}):
                            if vectorized_ids is not None and int(existing["id"]) not in vectorized_ids:
                                self._index_file_embeddings(int(existing["id"]), resolved)
                            continue

                    # 3. Checkpoint job start
                    self.database.upsert_index_job(self.folder_id, resolved_str, stage="discovered", status="in_progress")

                    # 4. Upsert discovered file record
                    item = DiscoveredFile(
                        path=resolved,
                        extension=ext,
                        size=stat.st_size,
                        created_at=stat.st_ctime,
                        modified_at=stat.st_mtime,
                    )
                    file_id = self.database.upsert_file(self.folder_id, item)
                    if file_id and hasattr(self.database, "enqueue_ingestion_job"):
                        ingestion_job_ids.append(self.database.enqueue_ingestion_job(resolved_str, 0, "in_progress"))
                        ingestion_job_ids.append(self.database.enqueue_ingestion_job(resolved_str, 1, "pending"))

                    # 5. Compute full streamed cryptographic SHA-256 and optional image pHash
                    sha_hash = compute_sha256(resolved)
                    img_phash = compute_phash(resolved) if ext in IMAGE_EXTENSIONS else None
                    if file_id and sha_hash:
                        self.database.update_file_hash(file_id, sha_hash, img_phash)

                    # 6. Extract Text & OCR if applicable
                    native_text = ""
                    ocr_text = ""
                    if ext in EXTRACTABLE_EXTENSIONS:
                        self.database.upsert_index_job(self.folder_id, resolved_str, stage="extracting", status="in_progress")
                        native_text, ocr_text = extract_file_content(resolved)
                        self.database.store_file_text(resolved, native_text or "", ocr_text or "")
                    else:
                        self.database.mark_file_indexed(resolved)

                    # 7. Document & Visual Understanding (V3)
                    if self.enable_vlm and sha_hash and file_id and (ext in IMAGE_EXTENSIONS or ext == ".pdf"):
                        try:
                            if hasattr(self.database, "enqueue_ingestion_job"):
                                tier2_job_id = self.database.enqueue_ingestion_job(resolved_str, 2, "pending")
                            tier2_payload = (resolved, file_id, sha_hash)
                        except Exception as queue_err:
                            logger.debug("Could not queue background understanding for %s: %s", resolved.name, queue_err)

                    # 8. V4 Metadata, Privacy, and Entity/Face Processing
                    if file_id:
                        try:
                            # 8a. Date extraction (EXIF capture date first, then file mtime)
                            capture_date = None
                            date_source = "filesystem"
                            if ext in IMAGE_EXTENSIONS:
                                try:
                                    from PIL import Image, ExifTags
                                    with Image.open(resolved) as img:
                                        exif = img.getexif()
                                        if exif:
                                            for tag_id, val in exif.items():
                                                tag_name = ExifTags.TAGS.get(tag_id, "")
                                                if tag_name in ("DateTimeOriginal", "DateTimeDigitized", "DateTime"):
                                                    raw_dt = str(val).strip()
                                                    if len(raw_dt) >= 10:
                                                        parts = raw_dt[:10].replace(":", "-").split("-")
                                                        if len(parts) == 3 and len(parts[0]) == 4:
                                                            capture_date = f"{parts[0]}-{parts[1]}-{parts[2]}"
                                                            date_source = "exif"
                                                            break
                                except Exception:
                                    pass

                            if not capture_date:
                                import datetime
                                mtime_dt = datetime.datetime.fromtimestamp(stat.st_mtime)
                                capture_date = mtime_dt.strftime("%Y-%m-%d")
                                date_source = "filesystem"

                            # 8b. Category & Document Type Classification & Sensitivity
                            if self._privacy_engine is None:
                                from .privacy_engine import PrivacyEngine
                                self._privacy_engine = PrivacyEngine(self.database)

                            extracted_n = native_text if ext in EXTRACTABLE_EXTENSIONS else ""
                            extracted_o = ocr_text if ext in EXTRACTABLE_EXTENSIONS else ""
                            comb_text = f"{resolved.name} {extracted_n or ''} {extracted_o or ''}".lower()
                            sensitivity_class, suggested_state, _ = self._privacy_engine.scan_sensitivity(
                                comb_text, filename=resolved.name
                            )

                            doc_type = None
                            cat_v4 = None
                            if sensitivity_class == "ID_DOCUMENT":
                                cat_v4 = "IDs & Documents"
                                if "aadhaar" in comb_text or "uidai" in comb_text:
                                    doc_type = "Aadhaar Card"
                                elif "pan" in comb_text or "income tax" in comb_text:
                                    doc_type = "PAN Card"
                                elif "passport" in comb_text:
                                    doc_type = "Passport"
                                elif "voter" in comb_text or "election" in comb_text:
                                    doc_type = "Voter ID"
                                elif "driving" in comb_text or "licence" in comb_text or "license" in comb_text:
                                    doc_type = "Driving License"
                                else:
                                    doc_type = "Identity Document"
                            elif sensitivity_class == "BANKING_FINANCE":
                                cat_v4 = "Banking & Finance"
                                if "statement" in comb_text:
                                    doc_type = "Bank Statement"
                                elif "salary" in comb_text or "payslip" in comb_text:
                                    doc_type = "Salary Slip"
                                elif "tax" in comb_text or "itr" in comb_text:
                                    doc_type = "Tax Return"
                                else:
                                    doc_type = "Financial Record"
                            elif ext in IMAGE_EXTENSIONS:
                                cat_v4 = "Personal Photos"
                                doc_type = "Photo"
                            elif any(k in comb_text for k in ["assignment", "syllabus", "lecture", "homework", "exam", "question paper", "da", "dsa", "dbms", "os", "cn"]):
                                cat_v4 = "Education"
                                doc_type = "Academic Document"
                            elif any(k in comb_text for k in ["resume", "cv", "project plan", "meeting notes", "contract", "offer letter", "agreement"]):
                                cat_v4 = "Work"
                                doc_type = "Work Document"
                            elif any(k in comb_text for k in ["ticket", "boarding pass", "flight", "hotel", "itinerary", "booking", "visa"]):
                                cat_v4 = "Travel"
                                doc_type = "Travel Document"
                            elif ext in (".pdf", ".docx", ".doc", ".txt", ".md"):
                                cat_v4 = "IDs & Documents"
                                doc_type = "Document"
                            else:
                                cat_v4 = "Other"
                                doc_type = ext.replace(".", "").upper()

                            # Update V4 metadata and privacy
                            current_priv = self.database.get_file_privacy(file_id)
                            privacy_to_set = current_priv["privacy_state"] if current_priv.get("manual_override") else suggested_state

                            self.database.update_file_v4_metadata(
                                file_id=file_id,
                                category_v4=cat_v4,
                                document_type=doc_type,
                                capture_date=capture_date,
                                date_source=date_source,
                                sensitivity_class=sensitivity_class,
                                privacy_state=privacy_to_set,
                            )
                            if not current_priv.get("manual_override"):
                                self.database.update_file_privacy(
                                    file_id=file_id,
                                    privacy_state=privacy_to_set,
                                    sensitivity_class=sensitivity_class,
                                    manual=False,
                                )
                            if hasattr(self.database, "update_ingestion_job") and ingestion_job_ids:
                                self.database.update_ingestion_job(ingestion_job_ids[0], "completed")
                                self.database.update_ingestion_job(ingestion_job_ids[1], "in_progress")
                            if privacy_to_set in ("PROTECTED", "HIDDEN"):
                                if self._privacy_engine.content_encryption_available:
                                    self._privacy_engine.encrypt_file_content(file_id)
                                else:
                                    # Never leave a newly classified sensitive text
                                    # payload in SQLite while the wrapping key is locked.
                                    self.database.mark_file_text_pending_encryption(file_id)

                            # 8c. Person & Face Indexing
                            if self._person_service is None:
                                from .person_service import PersonService
                                self._person_service = PersonService(self.database)
                            self._person_service.process_file_faces_and_entities(
                                file_id=file_id,
                                file_path=resolved,
                                ocr_text=extracted_o or "",
                                document_text=extracted_n or "",
                            )
                            self._index_file_embeddings(file_id, resolved, extracted_n or "", extracted_o or "")
                            if hasattr(self.database, "update_ingestion_job") and len(ingestion_job_ids) > 1:
                                self.database.update_ingestion_job(ingestion_job_ids[1], "completed")
                            if tier2_payload:
                                _TIER2_EXECUTOR.submit(
                                    self._run_tier2_understanding,
                                    tier2_payload[0], tier2_payload[1], tier2_payload[2], tier2_job_id,
                                )
                            elif hasattr(self.database, "enqueue_ingestion_job") and file_id:
                                self.database.enqueue_ingestion_job(resolved_str, 2, "completed")
                        except Exception as v4_err:
                            logger.debug("V4 enrichment skipped for %s: %s", resolved.name, v4_err)

                    self.database.upsert_index_job(self.folder_id, resolved_str, stage="complete", status="completed")


                except (OSError, PermissionError) as perm_err:
                    # File locked by Windows or access denied: skip gracefully
                    failures += 1
                    try:
                        self.database.record_error(self.folder_id, path, f"Access denied / locked: {perm_err}")
                    except Exception:
                        pass
                    for job_id in ingestion_job_ids:
                        try:
                            self.database.update_ingestion_job(job_id, "failed", str(perm_err))
                        except Exception:
                            pass
                except Exception as file_err:
                    # Corrupted file, unexpected encoding, or library parser exception:
                    # Log error and continue to next file without stopping the scan
                    failures += 1
                    try:
                        self.database.record_error(self.folder_id, path, str(file_err))
                    except Exception:
                        pass
                    for job_id in ingestion_job_ids:
                        try:
                            self.database.update_ingestion_job(job_id, "failed", str(file_err))
                        except Exception:
                            pass
                finally:
                    # Emit progress update for every file
                    try:
                        self.progress.emit(number, total, path.name)
                    except Exception:
                        pass

            # Mark folder scan complete
            try:
                self.database.mark_folder_scanned(self.folder_id)
            except Exception:
                pass
            self.completed.emit(total, failures)

        except Exception as scan_err:
            # Top-level guard in case directory itself became unreachable
            self.failed.emit(str(scan_err))
