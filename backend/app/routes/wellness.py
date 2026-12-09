from datetime import date, timedelta
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from app.database import get_db
from app.auth import get_current_user

router = APIRouter(prefix="/api/wellness", tags=["Wellness"])

class WaterAdd(BaseModel):
    water_ml: Optional[int] = None
    amount_ml: Optional[int] = None

class SleepUpdate(BaseModel):
    sleep_hours: float

class HabitCreate(BaseModel):
    title: str

@router.post("/water")
def add_water(data: WaterAdd, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    added = data.water_ml if data.water_ml is not None else (data.amount_ml or 0)
    if added <= 0:
        raise HTTPException(status_code=400, detail="Water amount must be greater than 0 ml")

    today = date.today()
    cursor = conn.cursor(dictionary=True)
    cursor.execute(
        """INSERT INTO health_logs (user_id, log_date, water_ml)
           VALUES (%s, %s, %s)
           ON DUPLICATE KEY UPDATE water_ml = COALESCE(water_ml, 0) + %s""",
        (user_id, today, added, added),
    )
    conn.commit()

    cursor.execute("SELECT water_ml FROM health_logs WHERE user_id=%s AND log_date=%s", (user_id, today))
    row = cursor.fetchone()
    total_water = int(row["water_ml"] or 0) if row else added

    if total_water >= 2500:
        cursor.execute(
            "INSERT IGNORE INTO user_badges (user_id, badge_code) VALUES (%s, 'HYDRATION_HERO')",
            (user_id,),
        )
        conn.commit()

    return {"water_ml": total_water, "added_ml": added}

@router.post("/sleep")
def log_sleep(data: SleepUpdate, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    today = date.today()
    cursor = conn.cursor()
    cursor.execute(
        """INSERT INTO health_logs (user_id, log_date, sleep_hours)
           VALUES (%s, %s, %s)
           ON DUPLICATE KEY UPDATE sleep_hours = %s""",
        (user_id, today, data.sleep_hours, data.sleep_hours),
    )
    conn.commit()
    return {"sleep_hours": data.sleep_hours}

@router.get("/habits")
def list_habits(user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    today = date.today()
    cursor = conn.cursor(dictionary=True)
    cursor.execute(
        """
        SELECT h.id, h.title,
               CASE WHEN hl.id IS NOT NULL THEN TRUE ELSE FALSE END AS completed
        FROM habits h
        LEFT JOIN habit_logs hl ON h.id = hl.habit_id AND hl.log_date = %s
        WHERE h.user_id = %s
        ORDER BY h.id DESC
        """,
        (today, user_id),
    )
    return cursor.fetchall()

@router.post("/habits")
def create_habit(data: HabitCreate, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    cursor = conn.cursor()
    cursor.execute("INSERT INTO habits (user_id, title) VALUES (%s, %s)", (user_id, data.title.strip()))
    conn.commit()
    return {"id": cursor.lastrowid, "title": data.title.strip()}

@router.post("/habits/{habit_id}/toggle")
def toggle_habit(habit_id: int, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    today = date.today()
    cursor = conn.cursor(dictionary=True)
    cursor.execute("SELECT id FROM habit_logs WHERE habit_id=%s AND log_date=%s", (habit_id, today))
    existing = cursor.fetchone()
    if existing:
        cursor.execute("DELETE FROM habit_logs WHERE id=%s", (existing["id"],))
        completed = False
    else:
        cursor.execute("INSERT INTO habit_logs (habit_id, log_date) VALUES (%s, %s)", (habit_id, today))
        completed = True
    conn.commit()
    return {"completed": completed}

@router.get("/summary")
def get_dashboard_and_history(days: int = 7, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    today = date.today()
    start_date = today - timedelta(days=days - 1)
    cursor = conn.cursor(dictionary=True)

    cursor.execute("SELECT water_ml, sleep_hours FROM health_logs WHERE user_id=%s AND log_date=%s", (user_id, today))
    today_health = cursor.fetchone() or {"water_ml": 0, "sleep_hours": 0}

    cursor.execute(
        """SELECT log_date, steps, calories_consumed, calories_burned
           FROM daily_activity WHERE user_id=%s AND log_date >= %s ORDER BY log_date ASC""",
        (user_id, start_date),
    )
    activity_history = cursor.fetchall()

    cursor.execute(
        """SELECT log_date, water_ml, sleep_hours
           FROM health_logs WHERE user_id=%s AND log_date >= %s ORDER BY log_date ASC""",
        (user_id, start_date),
    )
    health_history = cursor.fetchall()

    cursor.execute("SELECT badge_code, earned_at FROM user_badges WHERE user_id=%s", (user_id,))
    badges = cursor.fetchall()

    return {
        "today": {
            "water_ml": int(today_health["water_ml"] or 0),
            "sleep_hours": float(today_health["sleep_hours"] or 0),
        },
        "activity_history": activity_history,
        "health_history": health_history,
        "badges": badges,
    }
@router.delete("/habits/{habit_id}")
def delete_habit(habit_id: int, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    cursor = conn.cursor(dictionary=True)
    cursor.execute("SELECT id FROM habits WHERE id = %s AND user_id = %s", (habit_id, user_id))
    if not cursor.fetchone():
        raise HTTPException(status_code=404, detail="Habit not found")

    cursor.execute("DELETE FROM habit_logs WHERE habit_id = %s", (habit_id,))
    cursor.execute("DELETE FROM habits WHERE id = %s AND user_id = %s", (habit_id, user_id))
    conn.commit()
    return {"message": "Habit removed"}