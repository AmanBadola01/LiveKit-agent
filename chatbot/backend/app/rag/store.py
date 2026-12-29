"""Per-chat FAISS vector store: one index plus metadata file per chat.

Layout under settings.vector_dir:
  {chat_id}.faiss      FAISS IndexFlatIP over L2-normalized vectors, so inner
                       product equals cosine similarity and distance = 1 - score
                       keeps the old cosine-distance semantics (lower = better).
  {chat_id}.meta.json  chunk id -> {"document": text, "metadata": {...}}; FAISS
                       row j holds the vector for the j-th key, so the index is
                       always rebuilt in meta-key order. Embeddings live only in
                       FAISS; prior rows are recovered with reconstruct() when an
                       upsert merges with existing chunks.
Writes are atomic (tmp file + os.replace) and guarded by a lock; safe for
threads, single server process. The legacy single-file vectors.json is never
read or written here; chats indexed before this change need one re-upload.
"""
import json
import os
import tempfile
import threading

import faiss
import numpy as np

FAISS_SUFFIX = ".faiss"
META_SUFFIX = ".meta.json"

_lock = threading.Lock()


class Collection:
    """A vector directory holding one FAISS index per chat."""

    def __init__(self, path: str) -> None:
        self.path = path


def get_collection(settings):
    # Point callers at the directory; per-chat files resolve inside it.
    os.makedirs(settings.vector_dir, exist_ok=True)
    return Collection(settings.vector_dir)


def _paths(collection, chat_id: str) -> tuple:
    # Keep chat ids inside the directory even if one ever holds separators.
    safe = str(chat_id).replace("/", "_").replace("\\", "_")
    return (
        os.path.join(collection.path, safe + FAISS_SUFFIX),
        os.path.join(collection.path, safe + META_SUFFIX),
    )


def _load_meta(path: str) -> dict:
    # Missing or garbled metadata reads as empty, like the old JSON store.
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def _save_meta(path: str, records: dict) -> None:
    # Atomic replace so readers never see a half-written file.
    fd, tmp_path = tempfile.mkstemp(dir=os.path.dirname(path), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(records, f)
        os.replace(tmp_path, path)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise


def _load_index(path: str):
    # Unreadable indexes read as missing so the next upsert rebuilds them.
    try:
        return faiss.read_index(path)
    except Exception:
        return None


def _save_index(path: str, index) -> None:
    # Same tmp + replace pattern as metadata for crash-safe writes.
    fd, tmp_path = tempfile.mkstemp(dir=os.path.dirname(path), suffix=".tmp")
    os.close(fd)
    try:
        faiss.write_index(index, tmp_path)
        os.replace(tmp_path, path)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise


def _normalize(mat):
    # Unit rows make inner product equal cosine similarity; zero rows stay zero.
    norms = np.linalg.norm(mat, axis=1, keepdims=True)
    norms[norms == 0.0] = 1.0
    return (mat / norms).astype(np.float32, copy=False)


def _empty_result() -> dict:
    # Fixed shape keeps retrieve_evidence untouched on every miss path.
    return {"documents": [[]], "metadatas": [[]], "distances": [[]]}


def _old_vectors(old_index, old_records: dict):
    # Recover prior rows in meta-key order; None means rebuild from new only.
    keys = list(old_records.keys())
    if old_index is None or old_index.ntotal != len(keys):
        return None
    try:
        return keys, [old_index.reconstruct(j) for j in range(old_index.ntotal)]
    except Exception:
        return None


def upsert_chunks(collection, ids, embeddings, documents, metadatas) -> None:
    # Group by chat so one call can still carry several chats at once.
    groups: dict = {}
    for i, vec, doc, meta in zip(ids, embeddings, documents, metadatas):
        meta = dict(meta or {})
        chat_id = meta.get("chat_id")
        if not chat_id:
            continue
        groups.setdefault(str(chat_id), []).append((i, vec, doc, meta))
    with _lock:
        for chat_id, items in groups.items():
            _upsert_chat(collection, chat_id, items)


def _upsert_chat(collection, chat_id: str, items: list) -> None:
    # Merge by chunk id, then rebuild that chat's index from the merged set.
    index_path, meta_path = _paths(collection, chat_id)
    old_records = _load_meta(meta_path)
    old_index = _load_index(index_path)
    dim = len(items[0][1])
    fresh = [(i, v, d, m) for i, v, d, m in items if len(v) == dim]
    recovered = _old_vectors(old_index, old_records)
    if recovered is not None and old_index.d == dim:
        old_keys, old_vecs = recovered
        by_id = dict(zip(old_keys, old_vecs))
        for i, v, _d, _m in fresh:
            by_id[i] = np.asarray(v, dtype=np.float32)
        merged = dict(old_records)
        for i, _v, doc, meta in fresh:
            merged[i] = {"document": doc, "metadata": meta}
        order = list(merged.keys())
        mat = np.stack([by_id[k] for k in order])
    else:
        merged = {}
        for i, _v, doc, meta in fresh:
            merged[i] = {"document": doc, "metadata": meta}
        order = list(merged.keys())
        mat = np.stack([np.asarray(v, dtype=np.float32) for _i, v, _d, _m in fresh])
    index = faiss.IndexFlatIP(dim)
    index.add(_normalize(mat))
    _save_index(index_path, index)
    _save_meta(meta_path, merged)


def query_chat(collection, embedding, chat_id: str, user_id: str, top_k: int) -> dict:
    # Load both files under the lock so a concurrent upsert can't split them.
    if top_k <= 0:
        return _empty_result()
    with _lock:
        index_path, meta_path = _paths(collection, chat_id)
        index = _load_index(index_path)
        records = _load_meta(meta_path)
    if index is None or index.ntotal == 0:
        return _empty_result()
    keys = list(records.keys())
    if len(keys) != index.ntotal or len(embedding) != index.d:
        return _empty_result()
    query = _normalize(np.asarray(embedding, dtype=np.float32).reshape(1, -1))
    k = min(top_k, index.ntotal)
    scores, rows = index.search(query, k)
    docs, metas, dists = [], [], []
    for score, row in zip(scores[0], rows[0]):
        if row < 0:
            continue
        rec = records[keys[int(row)]]
        meta = rec.get("metadata") or {}
        if meta.get("chat_id") != chat_id or meta.get("user_id") != user_id:
            continue
        docs.append(rec.get("document"))
        metas.append(meta)
        dists.append(float(1.0 - score))
    return {"documents": [docs], "metadatas": [metas], "distances": [dists]}


def delete_chat_chunks(collection, chat_id: str, user_id: str) -> None:
    # Refuse when metadata positively shows another owner's chunks in the file.
    with _lock:
        index_path, meta_path = _paths(collection, chat_id)
        records = _load_meta(meta_path)
        for rec in records.values():
            meta = (rec.get("metadata") if isinstance(rec, dict) else None) or {}
            if meta.get("chat_id") != chat_id or meta.get("user_id") != user_id:
                return
        for path in (index_path, meta_path):
            try:
                os.remove(path)
            except FileNotFoundError:
                pass


def reset_client() -> None:
    """No cached clients exist; kept so callers/tests need no changes."""
