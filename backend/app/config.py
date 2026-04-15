from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    DATABASE_URL: str = "postgresql+asyncpg://emojink:emojink@localhost:5432/emojink"
    REDIS_URL: str = "redis://localhost:6379/0"
    SECRET_KEY: str = "dev-secret-key-change-in-production"
    PUBLIC_HOST: str = "localhost:8080"

    model_config = {"env_file": ".env"}


settings = Settings()
