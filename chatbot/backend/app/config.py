"""Central settings, loaded once from environment / backend/.env."""
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # VOCARI_ prefix: never read bare env names, shared servers set their own.
    model_config = SettingsConfigDict(env_file=".env", env_prefix="VOCARI_", extra="ignore")

    app_name: str = "Vocari Chatbot"

    # Two databases on purpose: chatbot owns its tables, login DB is read-only
    # (session validation only -- the login app owns that schema).
    chatbot_database_url: str = "sqlite+aiosqlite:///./chatbot.db"
    login_database_url: str = "sqlite+aiosqlite:///./login_mirror.db"
    session_cookie_name: str = "session"

    # Login app base URL (login/logout are proxied there server-side).
    login_app_url: str = "http://localhost:3000"
    # Secure cookie flag: keep False on localhost, True behind HTTPS.
    cookie_secure: bool = False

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

    persona_system_prompt: str = (
        "You are Vocari, a helpful assistant. "
        "Answer in 2-3 short sentences, plain spoken style, no filler."
    )

    turn_log_dir: str = "./logs"
    frontend_dir: str = "frontend"


settings = Settings()
