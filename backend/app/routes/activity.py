import re
from datetime import date
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from app.database import get_db
from app.auth import get_current_user
from app.routes.users import update_user_streak

router = APIRouter(prefix="/api/activity", tags=["Activity"])


class StepUpdate(BaseModel):
    steps: int = Field(..., ge=0, le=200000)


class CalorieUpdate(BaseModel):
    calories_consumed: int = Field(..., ge=0, le=20000)
    add_mode: bool = False  # True = add meal calories to existing total; False = set total


class WorkoutCreate(BaseModel):
    workout_name: str = Field(..., min_length=1, max_length=120)
    duration_mins: int = Field(..., ge=1, le=600)
    calories_burned: int = Field(..., ge=0, le=10000)


def recalculate_total_burned(conn, user_id: int, today: date):
    cursor = conn.cursor(dictionary=True)
    cursor.execute("SELECT steps FROM daily_activity WHERE user_id=%s AND log_date=%s", (user_id, today))
    act = cursor.fetchone()
    steps = act["steps"] if act else 0

    cursor.execute(
        "SELECT COALESCE(SUM(calories_burned), 0) AS w_cal FROM workouts WHERE user_id=%s AND workout_date=%s",
        (user_id, today),
    )
    w_cal = int(cursor.fetchone()["w_cal"] or 0)
    step_cal = round(steps * 0.04)  # ~40 kcal burned per 1,000 steps
    total_burned = w_cal + step_cal

    cursor.execute(
        """INSERT INTO daily_activity (user_id, log_date, steps, calories_burned)
           VALUES (%s, %s, %s, %s)
           ON DUPLICATE KEY UPDATE calories_burned = %s""",
        (user_id, today, steps, total_burned, total_burned),
    )
    conn.commit()
    return total_burned


@router.post("/steps")
def log_steps(data: StepUpdate, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    today = date.today()
    cursor = conn.cursor(dictionary=True)
    cursor.execute("SELECT steps FROM daily_activity WHERE user_id=%s AND log_date=%s", (user_id, today))
    existing = cursor.fetchone()
    # Preserve previously saved steps on reload/login
    final_steps = max(data.steps, existing["steps"] if existing else 0)

    cursor.execute(
        """INSERT INTO daily_activity (user_id, log_date, steps)
           VALUES (%s, %s, %s)
           ON DUPLICATE KEY UPDATE steps = %s""",
        (user_id, today, final_steps, final_steps),
    )
    conn.commit()
    total_burned = recalculate_total_burned(conn, user_id, today)

    if final_steps >= 10000:
        cursor.execute(
            "INSERT IGNORE INTO user_badges (user_id, badge_code) VALUES (%s, '10K_STEPS')",
            (user_id,),
        )
        conn.commit()
    return {"steps": final_steps, "calories_burned": total_burned}


@router.post("/calories")
def log_calories(data: CalorieUpdate, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    today = date.today()
    cursor = conn.cursor()
    if data.add_mode:
        cursor.execute(
            """INSERT INTO daily_activity (user_id, log_date, calories_consumed)
               VALUES (%s, %s, %s)
               ON DUPLICATE KEY UPDATE calories_consumed = calories_consumed + %s""",
            (user_id, today, data.calories_consumed, data.calories_consumed),
        )
    else:
        cursor.execute(
            """INSERT INTO daily_activity (user_id, log_date, calories_consumed)
               VALUES (%s, %s, %s)
               ON DUPLICATE KEY UPDATE calories_consumed = %s""",
            (user_id, today, data.calories_consumed, data.calories_consumed),
        )
    conn.commit()
    return {"message": "Calories updated"}


@router.post("/workouts")
def add_workout(data: WorkoutCreate, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    clean_name = re.sub(r"[<>]", "", data.workout_name.strip())[:120]
    if not clean_name:
        raise HTTPException(status_code=400, detail="Workout name cannot be empty")

    today = date.today()
    cursor = conn.cursor()
    cursor.execute(
        """INSERT INTO workouts (user_id, workout_name, duration_mins, calories_burned, workout_date)
           VALUES (%s, %s, %s, %s, %s)""",
        (user_id, clean_name, data.duration_mins, data.calories_burned, today),
    )
    conn.commit()
    total_burned = recalculate_total_burned(conn, user_id, today)
    update_user_streak(conn, user_id)
    return {"message": "Workout logged", "calories_burned": total_burned}


@router.delete("/workouts/{workout_id}")
def delete_workout(workout_id: int, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    cursor = conn.cursor(dictionary=True)
    cursor.execute(
        "SELECT id, workout_date FROM workouts WHERE id = %s AND user_id = %s",
        (workout_id, user_id),
    )
    row = cursor.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Workout not found")

    cursor.execute("DELETE FROM workouts WHERE id = %s AND user_id = %s", (workout_id, user_id))
    conn.commit()
    total_burned = recalculate_total_burned(conn, user_id, row["workout_date"])
    return {"message": "Workout removed", "calories_burned": total_burned}


@router.get("/today")
def get_today_activity(user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    today = date.today()
    recalculate_total_burned(conn, user_id, today)
    cursor = conn.cursor(dictionary=True)
    cursor.execute("SELECT * FROM daily_activity WHERE user_id=%s AND log_date=%s", (user_id, today))
    today_row = cursor.fetchone() or {"steps": 0, "calories_consumed": 0, "calories_burned": 0}

    cursor.execute("SELECT * FROM workouts WHERE user_id=%s AND workout_date=%s ORDER BY id DESC", (user_id, today))
    workouts = cursor.fetchall()
    return {"today": today_row, "workouts": workouts}