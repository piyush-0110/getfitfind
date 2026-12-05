from datetime import date
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from app.database import get_db
from app.auth import get_current_user

router = APIRouter(prefix="/api/activity", tags=["Activity"])

class StepUpdate(BaseModel):
    steps: int
    log_date: date = date.today()

class CalorieUpdate(BaseModel):
    calories_consumed: int
    log_date: date = date.today()

class WorkoutCreate(BaseModel):
    workout_name: str
    duration_mins: int
    calories_burned: int
    workout_date: date = date.today()

def award_badge_if_eligible(cursor, user_id: int, badge_code: str):
    cursor.execute(
        "INSERT IGNORE INTO user_badges (user_id, badge_code) VALUES (%s, %s)",
        (user_id, badge_code),
    )

@router.post("/steps")
def log_steps(data: StepUpdate, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    cursor = conn.cursor(dictionary=True)
    cursor.execute(
        """INSERT INTO daily_activity (user_id, log_date, steps)
           VALUES (%s, %s, %s)
           ON DUPLICATE KEY UPDATE steps = %s""",
        (user_id, data.log_date, data.steps, data.steps),
    )
    if data.steps >= 10000:
        award_badge_if_eligible(cursor, user_id, "10K_STEP_CLUB")
    conn.commit()
    return {"message": "Steps saved", "steps": data.steps}

@router.post("/calories")
def log_calories(data: CalorieUpdate, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    cursor = conn.cursor()
    cursor.execute(
        """INSERT INTO daily_activity (user_id, log_date, calories_consumed)
           VALUES (%s, %s, %s)
           ON DUPLICATE KEY UPDATE calories_consumed = %s""",
        (user_id, data.log_date, data.calories_consumed, data.calories_consumed),
    )
    conn.commit()
    return {"message": "Calories updated", "calories_consumed": data.calories_consumed}

@router.post("/workouts")
def add_workout(data: WorkoutCreate, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    cursor = conn.cursor()
    cursor.execute(
        """INSERT INTO workouts (user_id, workout_name, duration_mins, calories_burned, workout_date)
           VALUES (%s, %s, %s, %s, %s)""",
        (user_id, data.workout_name, data.duration_mins, data.calories_burned, data.workout_date),
    )
    cursor.execute(
        """INSERT INTO daily_activity (user_id, log_date, calories_burned)
           VALUES (%s, %s, %s)
           ON DUPLICATE KEY UPDATE calories_burned = calories_burned + %s""",
        (user_id, data.workout_date, data.calories_burned, data.calories_burned),
    )
    award_badge_if_eligible(cursor, user_id, "FIRST_WORKOUT")
    conn.commit()
    return {"message": "Workout logged"}

@router.get("/today")
def get_today_activity(user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    today = date.today()
    cursor = conn.cursor(dictionary=True)
    cursor.execute(
        "SELECT steps, calories_consumed, calories_burned FROM daily_activity WHERE user_id=%s AND log_date=%s",
        (user_id, today),
    )
    activity = cursor.fetchone() or {"steps": 0, "calories_consumed": 0, "calories_burned": 0}

    cursor.execute(
        "SELECT id, workout_name, duration_mins, calories_burned FROM workouts WHERE user_id=%s AND workout_date=%s",
        (user_id, today),
    )
    workouts = cursor.fetchall()
    return {"activity": activity, "workouts": workouts}