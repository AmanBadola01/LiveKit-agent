"""Local embeddings (BGE-small). The model lazy-loads on first use so boots
and tests stay fast; tests inject fakes by monkeypatching embed_texts."""
_model = None


def embed_texts(texts: list[str], settings) -> list[list[float]]:
    global _model
    if _model is None:
        from sentence_transformers import SentenceTransformer  # lazy: heavy import

        _model = SentenceTransformer(settings.embedding_model)
    vectors = _model.encode(texts, batch_size=32, show_progress_bar=False, normalize_embeddings=True)
    return [list(map(float, row)) for row in vectors]


def reset_model() -> None:
    global _model
    _model = None
