from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.routes import users, activity, wellness
from app import ai_coach

app = FastAPI(title="GetFitFind API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(users.router)
app.include_router(activity.router)
app.include_router(wellness.router)
app.include_router(ai_coach.router)

@app.get("/")
def health_check():
    return {"status": "GetFitFind API running"}