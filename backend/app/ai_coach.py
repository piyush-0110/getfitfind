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
    "weight_loss": "Fat & Weight Loss (HIIT & cardio)",
    "muscle_gain": "Muscle Hypertrophy & Strength",
    "endurance": "Cardiovascular Stamina & Endurance",
    "general_fitness": "Balanced General Fitness & Daily Energy",
    "flexibility_mobility": "Flexibility, Mobility & Joint Health",
    "athletic_performance": "Athletic Speed, Agility & Power",
    "stress_relief": "Mindful Movement & Stress Relief",
    "posture_core": "Core Stability & Posture Correction",
}

GOAL_FALLBACKS = {
    "weight_loss": {
        "workout_title": "High-Burn Metabolic HIIT Circuit",
        "total_duration_mins": 30,
        "estimated_calories": 320,
        "exercises": [
            {"name": "Jumping Jacks", "sets_reps": "4 sets x 45 sec"},
            {"name": "Mountain Climbers", "sets_reps": "4 sets x 30 sec"},
            {"name": "Bodyweight Squat Jumps", "sets_reps": "3 sets x 15 reps"},
            {"name": "High Knees Sprint", "sets_reps": "4 sets x 30 sec"},
        ],
        "hydration_tip": "Drink 500 ml of water 20 minutes before starting and sip after each circuit.",
        "habit_focus": "Avoid sugary drinks today and take a brisk 15-minute walk after dinner.",
    },
    "muscle_gain": {
        "workout_title": "Upper & Lower Hypertrophy Builder",
        "total_duration_mins": 40,
        "estimated_calories": 260,
        "exercises": [
            {"name": "Slow-Tempo Push-Ups", "sets_reps": "4 sets x 12 reps"},
            {"name": "Bulgarian Split Squats", "sets_reps": "3 sets x 10 reps/leg"},
            {"name": "Pike Shoulder Press", "sets_reps": "3 sets x 10 reps"},
            {"name": "Glute Bridges (3-sec hold)", "sets_reps": "4 sets x 15 reps"},
        ],
        "hydration_tip": "Aim for at least 3,000 ml of water today to support muscle protein synthesis.",
        "habit_focus": "Include 25–30g of lean protein within 60 minutes of finishing your session.",
    },
    "endurance": {
        "workout_title": "Aerobic Stamina & Tempo Conditioning",
        "total_duration_mins": 35,
        "estimated_calories": 310,
        "exercises": [
            {"name": "Brisk Jog / Pace March", "sets_reps": "15 mins steady pace"},
            {"name": "Step-Ups", "sets_reps": "3 sets x 20 reps/leg"},
            {"name": "Burpees (Controlled Pace)", "sets_reps": "3 sets x 10 reps"},
            {"name": "Shadow Boxing", "sets_reps": "3 sets x 2 mins"},
        ],
        "hydration_tip": "Add a pinch of electrolytes or lemon to your water bottle during longer cardio sessions.",
        "habit_focus": "Maintain steady nasal breathing during warm-up rounds to build aerobic efficiency.",
    },
    "flexibility_mobility": {
        "workout_title": "Full-Body Mobility & Yoga Flow",
        "total_duration_mins": 25,
        "estimated_calories": 130,
        "exercises": [
            {"name": "Cat-Cow Spine Mobilization", "sets_reps": "3 sets x 10 cycles"},
            {"name": "World's Greatest Stretch", "sets_reps": "3 sets x 6 reps/side"},
            {"name": "Downward Dog to Cobra Flow", "sets_reps": "4 sets x 5 cycles"},
            {"name": "Seated Hamstring & Hip Opener", "sets_reps": "2 sets x 45 sec/side"},
        ],
        "hydration_tip": "Hydrate steadily throughout the day to keep fascia and joints supple.",
        "habit_focus": "Take a 3-minute standing stretch break for every 60 minutes of sitting.",
    },
    "athletic_performance": {
        "workout_title": "Explosive Power & Agility Drills",
        "total_duration_mins": 35,
        "estimated_calories": 295,
        "exercises": [
            {"name": "Explosive Squat Jumps", "sets_reps": "4 sets x 10 reps"},
            {"name": "Lateral Skater Bounds", "sets_reps": "4 sets x 12 reps"},
            {"name": "Plyometric Clap / Fast Push-Ups", "sets_reps": "3 sets x 8 reps"},
            {"name": "Fast Feet Ladder Drills", "sets_reps": "4 sets x 25 sec"},
        ],
        "hydration_tip": "Drink 300 ml water before training to prevent even mild dehydration from slowing reaction time.",
        "habit_focus": "Prioritize 7.5–8 hours of sleep tonight for neuromuscular recovery.",
    },
    "posture_core": {
        "workout_title": "Deep Core Stability & Posture Reset",
        "total_duration_mins": 25,
        "estimated_calories": 160,
        "exercises": [
            {"name": "Forearm Plank", "sets_reps": "3 sets x 45 sec"},
            {"name": "Dead Bug Core Contractions", "sets_reps": "3 sets x 12 reps/side"},
            {"name": "Bird-Dog Balance Hold", "sets_reps": "3 sets x 10 reps/side"},
            {"name": "Prone Y-T-W Upper Back Raises", "sets_reps": "3 sets x 12 reps"},
        ],
        "hydration_tip": "Keep a full water bottle at your desk as a cue to sit tall and hydrate hourly.",
        "habit_focus": "Keep screens at eye level and retract your shoulder blades when seated.",
    },
    "stress_relief": {
        "workout_title": "Low-Impact Mindful Recovery Session",
        "total_duration_mins": 25,
        "estimated_calories": 140,
        "exercises": [
            {"name": "Box Breathing + Sun Salutations", "sets_reps": "5 slow rounds"},
            {"name": "Leisurely Brisk Walk", "sets_reps": "15 mins outdoors"},
            {"name": "Standing Side Bends & Neck Release", "sets_reps": "3 sets x 30 sec/side"},
            {"name": "Legs-Up-The-Wall Relaxation", "sets_reps": "3 minutes"},
        ],
        "hydration_tip": "Sip warm water or herbal tea in the evening to unwind without caffeine.",
        "habit_focus": "Disconnect from screens 30 minutes before bedtime for deeper sleep.",
    },
    "general_fitness": {
        "workout_title": "Balanced Full-Body Energy Routine",
        "total_duration_mins": 30,
        "estimated_calories": 230,
        "exercises": [
            {"name": "Bodyweight Squats", "sets_reps": "3 sets x 15 reps"},
            {"name": "Incline or Standard Push-Ups", "sets_reps": "3 sets x 12 reps"},
            {"name": "Alternating Reverse Lunges", "sets_reps": "3 sets x 10 reps/leg"},
            {"name": "Plank Shoulder Taps", "sets_reps": "3 sets x 20 taps"},
        ],
        "hydration_tip": "Drink one full glass of water right now and aim to hit your daily target before 8 PM.",
        "habit_focus": "Hit at least 80% of your daily step goal through short post-meal walks.",
    },
}

@router.post("/recommend")
def generate_daily_plan(user_id: int = Depends(get_current_user), conn=Depends(get_db)):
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

    goal_key = user["fitness_goal"] or "general_fitness"
    goal_desc = GOAL_LABELS.get(goal_key, goal_key)
    height_m = user["height_cm"] / 100.0
    bmi = round(user["weight_kg"] / (height_m * height_m), 1) if height_m > 0 else 22.0

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if api_key and api_key != "YOUR_GEMINI_API_KEY":
        prompt = f"""
        You are an expert certified personal trainer. Create a customized today's workout plan tailored to:
        - Primary Goal: {goal_desc}
        - BMI: {bmi} ({user['weight_kg']} kg, {user['height_cm']} cm)
        - Steps completed today: {act['steps']} / {user['daily_step_target']}
        - Water intake today: {health['water_ml']} ml
        - Sleep logged: {health['sleep_hours']} hours

        Return ONLY raw valid JSON with these exact keys:
        {{
          "workout_title": "string",
          "total_duration_mins": 30,
          "estimated_calories": 250,
          "exercises": [
            {{"name": "Exercise 1", "sets_reps": "3 sets x 12 reps"}},
            {{"name": "Exercise 2", "sets_reps": "3 sets x 15 reps"}},
            {{"name": "Exercise 3", "sets_reps": "3 sets x 30 sec"}},
            {{"name": "Exercise 4", "sets_reps": "2 sets x 12 reps"}}
          ],
          "hydration_tip": "1 actionable sentence",
          "habit_focus": "1 actionable sentence"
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
                return json.loads(raw)
            except Exception:
                continue

    # Goal-tailored fallback if Gemini API billing/quota blocks the project
    fallback = dict(GOAL_FALLBACKS.get(goal_key, GOAL_FALLBACKS["general_fitness"]))
    remaining_steps = max(0, user["daily_step_target"] - act["steps"])
    if remaining_steps > 0:
        fallback["habit_focus"] += f" ({remaining_steps:,} steps left to reach today's target!)"
    return fallback