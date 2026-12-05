from datetime import date, timedelta
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from app.database import get_db
from app.auth import get_current_user

router = APIRouter(prefix="/api/wellness", tags=["Wellness"])

class WaterAdd(BaseModel):
    amount_ml: int
    log_date: date = date.today()

class SleepUpdate(BaseModel):
    sleep_hours: float
    log_date: date = date.today()

class HabitCreate(BaseModel):
    title: str

class HabitToggle(BaseModel):
    completed: bool
    log_date: date = date.today()

@router.post("/water")
def add_water(data: WaterAdd, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    cursor = conn.cursor(dictionary=True)
    cursor.execute(
        """INSERT INTO health_logs (user_id, log_date, water_ml)
           VALUES (%s, %s, %s)
           ON DUPLICATE KEY UPDATE water_ml = GREATEST(0, water_ml + %s)""",
        (user_id, data.log_date, data.amount_ml, data.amount_ml),
    )
    cursor.execute(
        "SELECT water_ml FROM health_logs WHERE user_id=%s AND log_date=%s",
        (user_id, data.log_date),
    )
    row = cursor.fetchone()
    if row and row["water_ml"] >= 2500:
        cursor.execute(
            "INSERT IGNORE INTO user_badges (user_id, badge_code) VALUES (%s, %s)",
            (user_id, "HYDRATION_HERO"),
        )
    conn.commit()
    return {"water_ml": row["water_ml"] if row else 0}

@router.post("/sleep")
def log_sleep(data: SleepUpdate, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    cursor = conn.cursor()
    cursor.execute(
        """INSERT INTO health_logs (user_id, log_date, sleep_hours)
           VALUES (%s, %s, %s)
           ON DUPLICATE KEY UPDATE sleep_hours = %s""",
        (user_id, data.log_date, data.sleep_hours, data.sleep_hours),
    )
    conn.commit()
    return {"sleep_hours": data.sleep_hours}

@router.get("/habits")
def list_habits(user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    today = date.today()
    cursor = conn.cursor(dictionary=True)
    cursor.execute(
        """SELECT h.id, h.title, COALESCE(hl.completed, FALSE) AS completed
           FROM habits h
           LEFT JOIN habit_logs hl ON h.id = hl.habit_id AND hl.log_date = %s
           WHERE h.user_id = %s""",
        (today, user_id),
    )
    return {"habits": cursor.fetchall()}

@router.post("/habits")
def create_habit(data: HabitCreate, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    cursor = conn.cursor()
    cursor.execute("INSERT INTO habits (user_id, title) VALUES (%s, %s)", (user_id, data.title))
    conn.commit()
    return {"id": cursor.lastrowid, "title": data.title, "completed": False}

@router.post("/habits/{habit_id}/toggle")
def toggle_habit(habit_id: int, data: HabitToggle, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    cursor = conn.cursor()
    cursor.execute(
        """INSERT INTO habit_logs (habit_id, log_date, completed)
           VALUES (%s, %s, %s)
           ON DUPLICATE KEY UPDATE completed = %s""",
        (habit_id, data.log_date, data.completed, data.completed),
    )
    conn.commit()
    return {"habit_id": habit_id, "completed": data.completed}

@router.get("/summary")
def get_dashboard_and_history(days: int = 7, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    today = date.today()
    start_date = today - timedelta(days=days - 1)
    cursor = conn.cursor(dictionary=True)

    cursor.execute("SELECT water_ml, sleep_hours FROM health_logs WHERE user_id=%s AND log_date=%s", (user_id, today))
    today_health = cursor.fetchone() or {"water_ml": 0, "sleep_hours": 0}

    cursor.execute(
        "SELECT log_date, steps, calories_consumed, calories_burned FROM daily_activity WHERE user_id=%s AND log_date >= %s ORDER BY log_date",
        (user_id, start_date),
    )
    activity_history = cursor.fetchall()

    cursor.execute(
        "SELECT log_date, water_ml, sleep_hours FROM health_logs WHERE user_id=%s AND log_date >= %s ORDER BY log_date",
        (user_id, start_date),
    )
    health_history = cursor.fetchall()

    cursor.execute("SELECT badge_code, earned_at FROM user_badges WHERE user_id=%s", (user_id,))
    badges = cursor.fetchall()

    return {
        "today_health": today_health,
        "activity_history": activity_history,
        "health_history": health_history,
        "badges": badges,
    }