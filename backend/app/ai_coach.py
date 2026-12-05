import os
import json
from datetime import date
from fastapi import APIRouter, Depends, HTTPException
from google import genai
from google.genai import types
from dotenv import load_dotenv
from app.database import get_db
from app.auth import get_current_user

load_dotenv()
router = APIRouter(prefix="/api/ai", tags=["AI Coach"])

@router.post("/recommend")
def generate_daily_plan(user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key or api_key == "YOUR_GEMINI_API_KEY":
        raise HTTPException(status_code=500, detail="GEMINI_API_KEY is not configured in .env")

    cursor = conn.cursor(dictionary=True)
    cursor.execute("SELECT height_cm, weight_kg, fitness_goal, daily_step_target FROM users WHERE id=%s", (user_id,))
    user = cursor.fetchone()

    today = date.today()
    cursor.execute("SELECT steps FROM daily_activity WHERE user_id=%s AND log_date=%s", (user_id, today))
    act = cursor.fetchone() or {"steps": 0}

    cursor.execute("SELECT water_ml, sleep_hours FROM health_logs WHERE user_id=%s AND log_date=%s", (user_id, today))
    health = cursor.fetchone() or {"water_ml": 0, "sleep_hours": 0}

    height_m = user["height_cm"] / 100.0
    bmi = round(user["weight_kg"] / (height_m * height_m), 1)

    prompt = f"""
    Create a personalized daily fitness plan for a user with:
    - Goal: {user['fitness_goal']}
    - BMI: {bmi} ({user['weight_kg']} kg, {user['height_cm']} cm)
    - Today's steps so far: {act['steps']} / {user['daily_step_target']}
    - Today's water intake: {health['water_ml']} ml
    - Last night's sleep: {health['sleep_hours']} hours

    Return strictly valid JSON with keys:
    - "workout_title": string
    - "total_duration_mins": integer
    - "estimated_calories": integer
    - "exercises": list of 3-4 objects with {{"name": string, "sets_reps": string}}
    - "hydration_tip": string (1 short sentence)
    - "habit_focus": string (1 short sentence)
    """

    client = genai.Client(api_key=api_key)
    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=prompt,
        config=types.GenerateContentConfig(response_mime_type="application/json"),
    )
    return json.loads(response.text)