"""Local embedding providers with runtime selection between Gemma and V4 models.

The legacy provider remains available as a compatibility wrapper. Gemma weights are
loaded lazily and strictly from the local Hugging Face cache, so selecting a mode
never triggers an implicit network download.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
import re
import threading
from enum import Enum
from typing import Callable, Iterable, List, Optional

import numpy as np

from .domain.interfaces import TextEmbeddingProvider

logger = logging.getLogger(__name__)

try:
    import torch
    from sentence_transformers import SentenceTransformer
    SBERT_AVAILABLE = True
except Exception:
    torch = None
    SentenceTransformer = None
    SBERT_AVAILABLE = False


class EngineMode(str, Enum):
    HYBRID_MAX_PRECISION = "HYBRID_MAX_PRECISION"
    GEMMA_PURE = "GEMMA_PURE"
    LEGACY = "LEGACY"


class DualModeEmbeddingProvider(TextEmbeddingProvider):
    """A hot-swappable local embedding provider.

    The provider returns a single dense vector through the existing V4 contract.
    ``embed_dual`` additionally returns the 256d quantized Matryoshka prefix used
    by the chunk vector funnel. In Hybrid mode contextual text is composed by
    ``build_hybrid_payload``; callers supply already extracted metadata and never
    need to include restricted document numbers.
    """

    GEMMA_MODEL = "google/embeddinggemma-2"
    LEGACY_MODEL = "all-MiniLM-L6-v2"
    LEGACY_CLIP_MODEL = "clip-ViT-B-32"
    _SENSITIVE_ID_PATTERNS = (
        re.compile(r"\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b"),
        re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b", re.IGNORECASE),
        re.compile(r"\b[A-Z]\d{7}\b", re.IGNORECASE),
        re.compile(r"\b\d{9,18}\b"),
    )

    def __init__(
        self,
        mode: EngineMode | str = EngineMode.HYBRID_MAX_PRECISION,
        matryoshka_dimension: int = 768,
        legacy_model_name: str = LEGACY_MODEL,
        gemma_model_name: str = GEMMA_MODEL,
        device: Optional[str] = None,
    ) -> None:
        self._mode = EngineMode(mode)
        self._matryoshka_dimension = self._validate_dimension(matryoshka_dimension)
        self._legacy_model_name = legacy_model_name
        self._gemma_model_name = gemma_model_name
        self._models: dict[tuple[str, int], object] = {}
        self._lock = threading.RLock()
        self._person_context_loader: Optional[Callable[[int], str]] = None
        self._person_vector_writer: Optional[Callable[[List[int], np.ndarray], None]] = None
        if device:
            self._device = device
        elif SBERT_AVAILABLE and torch is not None and torch.cuda.is_available():
            self._device = "cuda"
        else:
            self._device = "cpu"

    @staticmethod
    def _validate_dimension(dimension: int) -> int:
        value = int(dimension)
        if value not in (512, 768):
            raise ValueError("Gemma output dimension must be 512 or 768")
        return value

    @property
    def mode(self) -> EngineMode:
        return self._mode

    @property
    def matryoshka_dimension(self) -> int:
        return self._matryoshka_dimension

    def set_mode(self, mode: EngineMode | str) -> None:
        """Switch model selection immediately; model initialization remains lazy."""
        self._mode = EngineMode(mode)

    def model_name_for(self, mode: EngineMode | str) -> str:
        return self._legacy_model_name if EngineMode(mode) is EngineMode.LEGACY else self._gemma_model_name

    def is_mode_available(self, mode: EngineMode | str) -> bool:
        """True when the model this mode needs is already downloaded on this PC."""
        name = self.model_name_for(mode)
        if Path(name).exists():
            return True
        repo = name if "/" in name else f"sentence-transformers/{name}"
        try:
            from huggingface_hub import snapshot_download

            snapshot_download(repo, local_files_only=True)
            return True
        except Exception:
            return False

    def set_matryoshka_dimension(self, dimension: int) -> None:
        self._matryoshka_dimension = self._validate_dimension(dimension)

    @property
    def model_name(self) -> str:
        return self._legacy_model_name if self._mode is EngineMode.LEGACY else self._gemma_model_name

    @property
    def storage_model_name(self) -> str:
        """Separate persisted indexes by mode and dimension for live switching."""
        if self._mode is EngineMode.LEGACY:
            return self._legacy_model_name
        return f"{self._gemma_model_name}:{self._mode.value}:{self._matryoshka_dimension}d"

    @property
    def model_version(self) -> str:
        return "legacy-v4" if self._mode is EngineMode.LEGACY else f"gemma-{self._matryoshka_dimension}d-v1"

    @property
    def dimension(self) -> int:
        return 384 if self._mode is EngineMode.LEGACY else self._matryoshka_dimension

    @property
    def normalization_method(self) -> str:
        return "l2"

    @property
    def preprocessing_version(self) -> str:
        if self._mode is EngineMode.LEGACY:
            return "sbert-standard-v1"
        return f"{self._mode.value.lower()}-l2-v1"

    def _ensure_model(self):
        if not SBERT_AVAILABLE or SentenceTransformer is None:
            raise RuntimeError("sentence-transformers is not installed in this environment")

        mode = self._mode
        model_name = self._legacy_model_name if mode is EngineMode.LEGACY else self._gemma_model_name
        dimension = 384 if mode is EngineMode.LEGACY else self._matryoshka_dimension
        key = (model_name, dimension)
        cached = self._models.get(key)
        if cached is not None:
            return cached

        with self._lock:
            cached = self._models.get(key)
            if cached is not None:
                return cached
            os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
            try:
                if mode is EngineMode.LEGACY:
                    try:
                        model = SentenceTransformer(model_name, device=self._device, local_files_only=True)
                    except Exception:
                        # Retain the V4 provider's historical behavior for legacy users.
                        model = SentenceTransformer(model_name, device=self._device)
                else:
                    model = SentenceTransformer(
                        model_name,
                        device=self._device,
                        local_files_only=True,
                    )
            except TypeError:
                # Older sentence-transformers builds may not expose truncate_dim
                # on construction. The Matryoshka prefix is still truncated below.
                model = SentenceTransformer(model_name, device=self._device, local_files_only=True)
            except Exception as exc:
                if mode is EngineMode.LEGACY:
                    raise
                raise RuntimeError(
                    f"{model_name} is not available locally; download it before selecting {mode.value}"
                ) from exc
            self._models[key] = model
            return model

    def _encode(self, texts: List[str], batch_size: int = 32, query: bool = True) -> np.ndarray:
        if not texts:
            return np.empty((0, self.dimension), dtype=np.float32)
        model = self._ensure_model()
        if self._mode is EngineMode.LEGACY:
            model_inputs = texts
        else:
            model_inputs = [self._with_task_prefix(text, query=query) for text in texts]
        encode_options = {
            "batch_size": batch_size,
            "convert_to_numpy": True,
            "normalize_embeddings": True,
            "show_progress_bar": False,
        }
        if self._mode is not EngineMode.LEGACY:
            encode_options["truncate_dim"] = self.dimension
        try:
            vectors = model.encode(model_inputs, **encode_options)
        except TypeError:
            # Keep the legacy wrapper usable with older installs; Gemma itself
            # is declared against SentenceTransformers 6.1+ in requirements.
            encode_options.pop("truncate_dim", None)
            vectors = model.encode(model_inputs, **encode_options)
        vectors = np.asarray(vectors, dtype=np.float32)
        if vectors.ndim == 1:
            vectors = vectors.reshape(1, -1)
        vectors = vectors[:, : self.dimension]
        norms = np.linalg.norm(vectors, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        return (vectors / norms).astype(np.float32)

    def _with_task_prefix(self, text: str, query: bool = True) -> str:
        if self._mode is EngineMode.LEGACY:
            return text
        if query:
            task = "code retrieval" if re.search(r"(?:def\s+|class\s+|::|[{}();]|\bfunction\b)", text) else "search result"
            return f"task: {task} | query: {text}"
        return f"title: none | text: {text}"

    def embed_text(self, text: str) -> np.ndarray:
        cleaned = (text or "").strip()
        if not cleaned:
            return np.zeros(self.dimension, dtype=np.float32)
        return self._encode([cleaned])[0]

    def embed_batch(self, texts: List[str], batch_size: int = 32) -> np.ndarray:
        cleaned = [(text or "").strip() or " " for text in texts]
        return self._encode(cleaned, batch_size=batch_size, query=False)

    @staticmethod
    def quantize_matryoshka_prefix(vector: np.ndarray, dimensions: int = 256) -> np.ndarray:
        """Return a compact signed-int8 prefix from a normalized float vector."""
        vec = np.asarray(vector, dtype=np.float32).reshape(-1)[: int(dimensions)]
        if len(vec) != dimensions:
            raise ValueError(f"Expected at least {dimensions} vector dimensions")
        return np.clip(np.rint(vec * 127.0), -127, 127).astype(np.int8)

    def embed_dual(self, text: str) -> tuple[np.ndarray, np.ndarray]:
        full = self.embed_text(text)
        if len(full) < 256:
            raise ValueError("The selected embedding mode does not provide a 256d Matryoshka prefix")
        return full, self.quantize_matryoshka_prefix(full, 256)

    def embed_multimodal(self, value: object) -> np.ndarray:
        """Encode raw image, video, audio, or an interleaved model input."""
        if self._mode is EngineMode.LEGACY:
            raise RuntimeError("The legacy sentence-transformer provider supports text only")
        model = self._ensure_model()
        try:
            if isinstance(value, dict):
                payload = dict(value)
            elif isinstance(value, (str, os.PathLike)):
                path = os.fspath(value)
                suffix = os.path.splitext(path)[1].lower()
                if suffix in {".mp4", ".mkv", ".mov", ".avi", ".webm", ".m4v"}:
                    payload = {"text": "<|video|>", "video": path}
                elif suffix in {".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac"}:
                    payload = {"text": "<|audio|>", "audio": path}
                else:
                    payload = {"text": "<|image|>", "image": [path]}
            elif isinstance(value, np.ndarray):
                payload = {"text": "<|audio|>", "audio": value}
            else:
                payload = {"text": "<|image|>", "image": [value]}
            vector = model.encode(
                payload,
                convert_to_numpy=True,
                normalize_embeddings=True,
                show_progress_bar=False,
                truncate_dim=self.dimension,
            )
            arr = np.asarray(vector, dtype=np.float32).reshape(-1)[: self.dimension]
            norm = float(np.linalg.norm(arr))
            if norm == 0:
                raise ValueError("The selected model returned an empty embedding")
            return arr / norm
        except Exception as exc:
            raise RuntimeError("Gemma multimodal encoding failed; confirm the local model includes this modality encoder") from exc

    def embed_interleaved(
        self,
        text: str,
        image: object | None = None,
        video: object | None = None,
        audio: object | None = None,
    ) -> np.ndarray:
        """Embed text context and any supplied modalities in one shared vector."""
        parts = [text.strip()] if text and text.strip() else []
        payload: dict[str, object] = {}
        if image is not None:
            parts.append("<|image|>")
            payload["image"] = [image]
        if video is not None:
            parts.append("<|video|>")
            payload["video"] = video
        if audio is not None:
            parts.append("<|audio|>")
            payload["audio"] = audio
        if self._mode is EngineMode.LEGACY:
            raise RuntimeError("The legacy provider does not support multimodal interleaving")
        payload["text"] = "title: none | text: " + " ".join(parts)
        return self.embed_multimodal(payload)

    @classmethod
    def build_hybrid_payload(
        cls,
        text: str = "",
        person_names: Iterable[str] = (),
        sensitivity_descriptors: Iterable[str] = (),
        visual_attributes: Iterable[str] = (),
    ) -> str:
        """Build a privacy-aware text context without incorporating ID numbers."""
        clean_text = text or ""
        for pattern in cls._SENSITIVE_ID_PATTERNS:
            clean_text = pattern.sub("[restricted identifier]", clean_text)
        parts = [clean_text.strip()]
        for label, values in (("People", person_names), ("Document type", sensitivity_descriptors), ("Visual attributes", visual_attributes)):
            clean = [str(value).strip() for value in values if str(value).strip()]
            if clean:
                parts.append(f"{label}: {', '.join(clean)}")
        return "\n".join(part for part in parts if part)

    def set_person_identity_refresh(
        self,
        context_loader: Callable[[int], str | dict],
        vector_writer: Callable[[List[int], np.ndarray], None],
    ) -> None:
        self._person_context_loader = context_loader
        self._person_vector_writer = vector_writer

    def on_person_identity_updated(self, affected_file_ids: Iterable[int]) -> int:
        """Refresh cached hybrid vectors from stored text and person metadata only."""
        if self._mode is EngineMode.LEGACY or not self._person_context_loader or not self._person_vector_writer:
            return 0
        refreshed_ids: List[int] = []
        refreshed_vectors: List[np.ndarray] = []
        for file_id in dict.fromkeys(int(fid) for fid in affected_file_ids):
            try:
                context = self._person_context_loader(file_id)
                if context:
                    refreshed_ids.append(file_id)
                    if isinstance(context, dict):
                        text = str(context.get("text") or "")
                        image = context.get("image")
                        refreshed_vectors.append(self.embed_interleaved(text=text, image=image) if image is not None else self.embed_text(text))
                    else:
                        refreshed_vectors.append(self.embed_text(context))
            except Exception:
                logger.exception("Could not refresh person context embedding for file %s", file_id)
        if refreshed_ids:
            self._person_vector_writer(refreshed_ids, np.vstack(refreshed_vectors))
        return len(refreshed_ids)


class SentenceTransformerProvider(DualModeEmbeddingProvider):
    """Backward-compatible V4 MiniLM wrapper used by existing app entry points."""

    def __init__(
        self,
        model_name: str = "all-MiniLM-L6-v2",
        model_version: str = "2.0.0",
        device: Optional[str] = None,
    ):
        super().__init__(mode=EngineMode.LEGACY, legacy_model_name=model_name, device=device)
        self._legacy_version = model_version

    @property
    def model_version(self) -> str:
        return self._legacy_version
