"""Central settings, loaded once from environment / backend/.env."""
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Common .env mistakes when using Caddy on :8080 with login under /auth.
_LOGIN_URL_FIXUPS = {
    "http://localhost:3000": "http://localhost:8080/auth",
    "http://127.0.0.1:3000": "http://localhost:8080/auth",
    "http://localhost:8080": "http://localhost:8080/auth",
    "http://127.0.0.1:8080": "http://localhost:8080/auth",
}


class Settings(BaseSettings):
    # VOCARI_ prefix: never read bare env names, shared servers set their own.
    model_config = SettingsConfigDict(env_file=".env", env_prefix="VOCARI_", extra="ignore")

    app_name: str = "Vocari Chatbot"

    # Two databases on purpose: chatbot owns its tables, login DB is read-only
    # (session validation only -- the login app owns that schema).
    chatbot_database_url: str = "sqlite+aiosqlite:///./chatbot.db"
    login_database_url: str = "sqlite+aiosqlite:///./login_mirror.db"
    session_cookie_name: str = "session"

    # Public login app base, /auth included (browser links + server-side login proxy).
    login_app_url: str = "http://localhost:8080/auth"
    # Secure cookie flag: keep False on localhost, True behind HTTPS.
    cookie_secure: bool = False

    @field_validator("login_app_url", mode="before")
    @classmethod
    def normalize_login_app_url(cls, v):
        if not isinstance(v, str) or not v.strip():
            return "http://localhost:8080/auth"
        key = v.strip().rstrip("/")
        url = _LOGIN_URL_FIXUPS.get(key, key)
        while "/auth/auth" in url:
            url = url.replace("/auth/auth", "/auth")
        if url.endswith("/auth/login"):
            url = url[: -len("/login")]
        return url.rstrip("/")

    # LLM providers: Groq streams answers, Gemini is fallback + summarizer.
    groq_api_key: str = ""
    groq_base_url: str = "https://api.groq.com/openai/v1"
    groq_model: str = "llama-3.1-8b-instant"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.0-flash"

    # Conversation + safety knobs.
    max_input_chars: int = 4000
    max_output_tokens: int = 300
    llm_temperature: float = 0.7
    window_messages: int = 12
    summary_threshold: int = 16
    summary_every: int = 8
    rate_limit_per_min: int = 30

    # RAG: local BGE embeddings, per-chat FAISS index, one PDF per chat.
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    vector_dir: str = "./vectors"
    rag_top_k: int = 4
    # Cosine-distance ceiling for evidence (1 - similarity). Chunks scoring
    # worse never reach the answer. Tune from turn-log min_distance values.
    rag_max_distance: float = 0.7
    rag_chunk_target: int = 1000
    rag_chunk_overlap: int = 150
    max_pdf_mb: int = 25
    max_pdf_pages: int = 200
    rag_window_messages: int = 4
    max_context_chars: int = 6000

    persona_system_prompt: str = (
        "You are Vocari, a helpful assistant. "
        "Answer in 2-3 short sentences, plain spoken style, no filler."
    )

    # LiveKit voice (Inference-only: one Cloud keypair, no provider keys).
    livekit_url: str = ""
    livekit_api_key: str = ""
    livekit_api_secret: str = ""
    voice_agent_name: str = "vocari-voice"
    voice_room_prefix: str = "vocari-"
    voice_report_secret: str = ""

    chat_tts_model: str = "cartesia/sonic-2"
    chat_tts_voice: str = ""

    turn_log_dir: str = "./logs"
    frontend_dir: str = "frontend"


settings = Settings()
