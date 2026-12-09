import os
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded
from dotenv import load_dotenv

load_dotenv()

IS_PROD = os.getenv("ENVIRONMENT", "production").lower() == "production"

limiter = Limiter(key_func=get_remote_address, default_limits=["120/minute"])

# Disable /docs, /redoc, and /openapi.json in production so attackers cannot enumerate endpoints
app = FastAPI(
    title="GetFitFind API",
    docs_url=None if IS_PROD else "/docs",
    redoc_url=None if IS_PROD else "/redoc",
    openapi_url=None if IS_PROD else "/openapi.json",
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

# Strict CORS: allow only your Vercel frontend and local dev origins
ALLOWED_ORIGINS = [
    "https://getfitfind-frontend.vercel.app",
    "http://127.0.0.1:5500",
    "http://localhost:5500",
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

# Security Headers Middleware
@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
    response.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains; preload"
    return response

# Generic 500 handler so stack traces / SQL errors never leak to clients
@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    return JSONResponse(status_code=500, content={"detail": "Internal server error"})

from app.routes import users, activity, wellness
from app import ai_coach

app.include_router(users.router)
app.include_router(activity.router)
app.include_router(wellness.router)
app.include_router(ai_coach.router)

@app.get("/health")
def health_check():
    return {"status": "ok"}