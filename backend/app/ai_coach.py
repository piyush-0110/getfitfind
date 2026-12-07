import os
import json
import re
from datetime import date
from fastapi import APIRouter, Depends, HTTPException
from google import genai
from google.genai import types
from dotenv import load_dotenv
from app.database import get_db
from app.auth import get_current_user

load_dotenv()
router = APIRouter(prefix="/api/ai", tags=["AI Coach"])

GOAL_LABELS = {
    "weight_loss": "Fat & Weight Loss (high calorie burn, HIIT & cardio)",
    "muscle_gain": "Muscle Hypertrophy & Strength (progressive resistance training)",
    "endurance": "Cardiovascular Stamina & Endurance (sustained aerobic conditioning)",
    "general_fitness": "Balanced General Fitness & Daily Energy",
    "flexibility_mobility": "Flexibility, Mobility & Joint Health (yoga & dynamic stretching)",
    "athletic_performance": "Athletic Speed, Agility & Explosive Power",
    "stress_relief": "Mindful Movement, Low-Impact Recovery & Stress Relief",
    "posture_core": "Core Stability & Desk-Posture Correction",
}

@router.post("/recommend")
def generate_daily_plan(user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key or api_key == "YOUR_GEMINI_API_KEY":
        raise HTTPException(status_code=500, detail="GEMINI_API_KEY is missing in Render Environment Variables")

    cursor = conn.cursor(dictionary=True)
    cursor.execute("SELECT height_cm, weight_kg, fitness_goal, daily_step_target FROM users WHERE id=%s", (user_id,))
    user = cursor.fetchone()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    today = date.today()
    cursor.execute("SELECT steps FROM daily_activity WHERE user_id=%s AND log_date=%s", (user_id, today))
    act = cursor.fetchone() or {"steps": 0}

    cursor.execute("SELECT water_ml, sleep_hours FROM health_logs WHERE user_id=%s AND log_date=%s", (user_id, today))
    health = cursor.fetchone() or {"water_ml": 0, "sleep_hours": 0}

    height_m = user["height_cm"] / 100.0
    bmi = round(user["weight_kg"] / (height_m * height_m), 1) if height_m > 0 else 22.0
    goal_desc = GOAL_LABELS.get(user["fitness_goal"], user["fitness_goal"])

    prompt = f"""
    You are an expert certified personal trainer. Create a customized today's workout plan specifically tailored to the user's primary goal:
    - Primary Goal: {goal_desc}
    - BMI: {bmi} ({user['weight_kg']} kg, {user['height_cm']} cm)
    - Steps completed today: {act['steps']} / {user['daily_step_target']}
    - Water intake today: {health['water_ml']} ml
    - Sleep logged: {health['sleep_hours']} hours

    Return ONLY raw valid JSON (no markdown fences) with these exact keys:
    {{
      "workout_title": "string tailored to {goal_desc}",
      "total_duration_mins": 30,
      "estimated_calories": 250,
      "exercises": [
        {{"name": "Exercise 1", "sets_reps": "3 sets x 12 reps"}},
        {{"name": "Exercise 2", "sets_reps": "3 sets x 15 reps"}},
        {{"name": "Exercise 3", "sets_reps": "3 sets x 30 sec"}},
        {{"name": "Exercise 4", "sets_reps": "2 sets x 12 reps"}}
      ],
      "hydration_tip": "1 actionable sentence",
      "habit_focus": "1 actionable sentence aligned with {goal_desc}"
    }}
    """

    try:
        client = genai.Client(api_key=api_key)
        response = client.models.generate_content(
            model="gemini-2.5-flash",
            contents=prompt,
            config=types.GenerateContentConfig(response_mime_type="application/json"),
        )
        raw = response.text.strip()
        raw = re.sub(r"^```json\s*|\s*```$", "", raw)
        return json.loads(raw)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"AI Coach error: {str(e)}")