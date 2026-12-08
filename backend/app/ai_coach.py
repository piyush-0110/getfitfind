import os
import json
import re
from datetime import date, datetime
from fastapi import APIRouter, Depends, HTTPException
from google import genai
from google.genai import types
from dotenv import load_dotenv
from app.database import get_db
from app.auth import get_current_user

load_dotenv()
router = APIRouter(prefix="/api/ai", tags=["AI Coach"])

# Curated animated exercise demonstration GIFs mapped by exercise keyword
EXERCISE_GIFS = {
    "jumping jack": "https://media.giphy.com/media/3o7TKtnuHOHHUjR38Y/giphy.gif",
    "squat": "https://media.giphy.com/media/1qfKN8Dt0CRdCRxz9q/giphy.gif",
    "push": "https://media.giphy.com/media/5t9IcXiBCyw60XPpGu/giphy.gif",
    "plank": "https://media.giphy.com/media/xT8qBff8cRRFf7k2u4/giphy.gif",
    "lunge": "https://media.giphy.com/media/l3q2Q3sUEkEyDvfPO/giphy.gif",
    "mountain": "https://media.giphy.com/media/3o6Zt6ML6BklcajjsA/giphy.gif",
    "burpee": "https://media.giphy.com/media/23hPPMRgPxbNBlPQe3/giphy.gif",
    "yoga": "https://media.giphy.com/media/l0HlPtbGpcnqa0fja/giphy.gif",
    "stretch": "https://media.giphy.com/media/l0HlPtbGpcnqa0fja/giphy.gif",
    "crunch": "https://media.giphy.com/media/3o7TKMt1VVNkHV2PaE/giphy.gif",
    "default": "https://media.giphy.com/media/3o7TKtnuHOHHUjR38Y/giphy.gif",
}

def attach_exercise_gifs(plan: dict) -> dict:
    for ex in plan.get("exercises", []):
        if not ex.get("gif_url"):
            name_lower = ex.get("name", "").lower()
            matched = EXERCISE_GIFS["default"]
            for key, url in EXERCISE_GIFS.items():
                if key in name_lower:
                    matched = url
                    break
            ex["gif_url"] = matched
    return plan

DAY_SPLITS = {
    "Monday": "Upper Body & Core Activation",
    "Tuesday": "Lower Body Power & Stamina",
    "Wednesday": "Cardio Conditioning & Fat Burn",
    "Thursday": "Mobility, Flexibility & Posture",
    "Friday": "Full-Body Athletic Circuit",
    "Saturday": "Endurance & Core Sculpt",
    "Sunday": "Active Recovery & Mindful Stretch",
}

@router.post("/recommend")
def generate_daily_plan(user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    cursor = conn.cursor(dictionary=True)
    cursor.execute(
        "SELECT height_cm, weight_kg, gender, fitness_goal, daily_step_target, daily_calorie_target FROM users WHERE id=%s",
        (user_id,),
    )
    user = cursor.fetchone()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    today = date.today()
    day_name = datetime.now().strftime("%A")
    day_focus = DAY_SPLITS.get(day_name, "Full-Body Conditioning")

    cursor.execute("SELECT steps FROM daily_activity WHERE user_id=%s AND log_date=%s", (user_id, today))
    act = cursor.fetchone() or {"steps": 0}
    cursor.execute("SELECT water_ml, sleep_hours FROM health_logs WHERE user_id=%s AND log_date=%s", (user_id, today))
    health = cursor.fetchone() or {"water_ml": 0, "sleep_hours": 0}

    goal_key = user["fitness_goal"] or "general_fitness"
    height_m = user["height_cm"] / 100.0
    bmi = round(user["weight_kg"] / (height_m * height_m), 1) if height_m > 0 else 22.0

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if api_key and api_key != "YOUR_GEMINI_API_KEY":
        prompt = f"""
        Create a {day_name} ({day_focus}) fitness, diet, and habit plan for:
        - Primary Goal: {goal_key}
        - Gender: {user['gender']}, BMI: {bmi} ({user['weight_kg']} kg, {user['height_cm']} cm)
        - Daily Calorie Target: {user['daily_calorie_target']} kcal
        - Current Steps: {act['steps']}, Water: {health['water_ml']} ml, Sleep: {health['sleep_hours']} hrs

        Return ONLY raw valid JSON:
        {{
          "day_name": "{day_name}",
          "workout_title": "{day_name}: string",
          "total_duration_mins": 30,
          "estimated_calories": 260,
          "exercises": [
            {{"name": "Jumping Jacks", "sets_reps": "3 sets x 45 sec", "duration_mins": 5}},
            {{"name": "Bodyweight Squats", "sets_reps": "3 sets x 15 reps", "duration_mins": 8}},
            {{"name": "Push-Ups", "sets_reps": "3 sets x 12 reps", "duration_mins": 8}},
            {{"name": "Forearm Plank", "sets_reps": "3 sets x 40 sec", "duration_mins": 5}}
          ],
          "diet_plan": {{
            "total_calories": {user['daily_calorie_target']},
            "meals": [
              {{"meal": "Breakfast", "items": "Oats with nuts, berries & protein", "calories": 450}},
              {{"meal": "Lunch", "items": "Grilled paneer/chicken, brown rice & salad", "calories": 650}},
              {{"meal": "Evening Snack", "items": "Roasted makhana / Greek yogurt & fruit", "calories": 250}},
              {{"meal": "Dinner", "items": "Lentil soup, sautéed vegetables & roti", "calories": 550}}
            ]
          }},
          "suggested_habits": [
            "Drink 500ml water immediately after waking up",
            "Walk 10 minutes after lunch and dinner",
            "Avoid refined sugar for the entire day"
          ],
          "hydration_tip": "1 actionable hydration sentence",
          "habit_focus": "1 actionable daily habit sentence"
        }}
        """
        client = genai.Client(api_key=api_key)
        for model_name in ("gemini-2.5-flash", "gemini-2.0-flash"):
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config=types.GenerateContentConfig(response_mime_type="application/json"),
                )
                raw = re.sub(r"^```json\s*|\s*```$", "", response.text.strip())
                return attach_exercise_gifs(json.loads(raw))
            except Exception:
                continue

    # Goal- and Day-Aware Smart Fallback
    cal_target = user["daily_calorie_target"] or 2000
    if goal_key == "weight_loss":
        cal_target = max(1400, cal_target - 300)
    elif goal_key == "muscle_gain":
        cal_target = cal_target + 300

    fallback = {
        "day_name": day_name,
        "workout_title": f"{day_name} — {day_focus}",
        "total_duration_mins": 30,
        "estimated_calories": 280 if goal_key in ("weight_loss", "endurance") else 220,
        "exercises": [
            {"name": "Jumping Jacks Warm-Up", "sets_reps": "3 sets x 45 sec", "duration_mins": 5},
            {"name": "Bodyweight Squats", "sets_reps": "4 sets x 15 reps", "duration_mins": 8},
            {"name": "Incline or Standard Push-Ups", "sets_reps": "3 sets x 12 reps", "duration_mins": 8},
            {"name": "Mountain Climbers & Plank", "sets_reps": "3 sets x 40 sec", "duration_mins": 9},
        ],
        "diet_plan": {
            "total_calories": cal_target,
            "meals": [
                {"meal": "Breakfast", "items": "Vegetable oats / 3 egg whites + whole-grain toast", "calories": round(cal_target * 0.25)},
                {"meal": "Lunch", "items": "2 multigrain rotis / brown rice, dal/grilled protein & cucumber salad", "calories": round(cal_target * 0.35)},
                {"meal": "Evening Snack", "items": "Handful of almonds, green tea & 1 seasonal fruit", "calories": round(cal_target * 0.15)},
                {"meal": "Dinner", "items": "Stir-fried tofu/paneer or lean protein with steamed veggies", "calories": round(cal_target * 0.25)},
            ],
        },
        "suggested_habits": [
            f"Complete {day_name}'s {day_focus} routine",
            "Drink 250ml water every 2 hours from 6 AM to 10 PM",
            "No screen time 30 minutes before scheduled bedtime",
        ],
        "hydration_tip": "Sip 250–400 ml of water every 2 hours between 6:00 AM and 10:00 PM.",
        "habit_focus": f"Stay consistent with {day_focus} today to extend your active streak!",
    }
    return attach_exercise_gifs(fallback)