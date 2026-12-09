import json
import os
import re
import random
import hmac
import requests
from datetime import datetime, timedelta, date
from typing import Optional
from pywebpush import webpush, WebPushException
from fastapi import APIRouter, Depends, HTTPException, Header, Request
from pydantic import BaseModel, Field
from app.database import get_db
from app.auth import hash_password, verify_password, create_access_token, get_current_user

router = APIRouter(prefix="/api/users", tags=["Users"])

COUNTRY_RULES = {
    "+91": (10, "India (+91) requires exactly 10 digits"),
    "+1": (10, "USA/Canada (+1) requires exactly 10 digits"),
    "+44": (10, "UK (+44) requires exactly 10 digits"),
    "+971": (9, "UAE (+971) requires exactly 9 digits"),
    "+61": (9, "Australia (+61) requires exactly 9 digits"),
}

ALLOWED_GOALS = {
    "general_fitness",
    "weight_loss",
    "muscle_gain",
    "endurance",
    "flexibility_mobility",
    "athletic_performance",
    "posture_core",
    "stress_relief",
}

ALLOWED_GENDERS = {"male", "female", "other", "prefer_not_to_say"}


def sanitize_text(value: str, max_len: int = 80) -> str:
    cleaned = re.sub(r"[<>]", "", (value or "").strip())
    return cleaned[:max_len]


def format_and_validate_phone(country_code: Optional[str], phone_number: Optional[str]) -> Optional[str]:
    if not phone_number or not phone_number.strip():
        return None
    digits = re.sub(r"\D", "", phone_number)
    code = (country_code or "+91").strip()
    if code not in COUNTRY_RULES:
        raise HTTPException(status_code=400, detail="Unsupported country code")
    req_len, err_msg = COUNTRY_RULES[code]
    if len(digits) != req_len:
        raise HTTPException(status_code=400, detail=err_msg)
    return f"{code}{digits}"


def clean_email(email: Optional[str]) -> Optional[str]:
    if not email or not email.strip():
        return None
    val = email.strip().lower()
    if len(val) > 120 or not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", val):
        raise HTTPException(status_code=400, detail="Please enter a valid email address")
    return val


def send_otp_via_brevo(to_email: str, otp: str) -> tuple[bool, str]:
    api_key = os.getenv("BREVO_API_KEY", "").strip()
    sender_email = os.getenv("BREVO_SENDER_EMAIL", "").strip()
    if not api_key or not sender_email:
        return False, "BREVO_API_KEY or BREVO_SENDER_EMAIL missing"
    try:
        resp = requests.post(
            "https://api.brevo.com/v3/smtp/email",
            headers={"accept": "application/json", "api-key": api_key, "content-type": "application/json"},
            json={
                "sender": {"name": "GetFitFind Security", "email": sender_email},
                "to": [{"email": to_email}],
                "subject": f"{otp} is your GetFitFind Password Reset OTP",
                "htmlContent": f"<h2>GetFitFind OTP: <strong>{otp}</strong></h2><p>Valid for 10 minutes.</p>",
            },
            timeout=10,
        )
        return (resp.status_code in (200, 201, 202)), resp.text
    except Exception as e:
        return False, str(e)


def update_user_streak(conn, user_id: int):
    cursor = conn.cursor(dictionary=True)
    cursor.execute("SELECT current_streak, last_active_date FROM users WHERE id = %s", (user_id,))
    row = cursor.fetchone()
    if not row:
        return
    today = date.today()
    last = row["last_active_date"]
    streak = row["current_streak"] or 0

    if last == today:
        return
    elif last == today - timedelta(days=1):
        streak += 1
    else:
        streak = 1

    cursor.execute(
        "UPDATE users SET current_streak = %s, last_active_date = %s WHERE id = %s",
        (streak, today, user_id),
    )
    conn.commit()


class RegisterRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=80)
    gender: str = "prefer_not_to_say"
    email: Optional[str] = None
    country_code: Optional[str] = "+91"
    phone: Optional[str] = None
    password: str = Field(..., min_length=6, max_length=128)
    height_cm: float = Field(170.0, ge=80.0, le=260.0)
    weight_kg: float = Field(70.0, ge=25.0, le=350.0)
    fitness_goal: str = "general_fitness"


class LoginRequest(BaseModel):
    identifier: str = Field(..., min_length=3, max_length=120)
    password: str = Field(..., min_length=1, max_length=128)


class SendOtpRequest(BaseModel):
    identifier: str = Field(..., min_length=3, max_length=120)


class ResetPasswordRequest(BaseModel):
    identifier: str = Field(..., min_length=3, max_length=120)
    otp_code: str = Field(..., min_length=6, max_length=6)
    new_password: str = Field(..., min_length=6, max_length=128)


class UpdateGoalsRequest(BaseModel):
    height_cm: float = Field(..., ge=80.0, le=260.0)
    weight_kg: float = Field(..., ge=25.0, le=350.0)
    gender: Optional[str] = "prefer_not_to_say"
    fitness_goal: str = "general_fitness"
    daily_step_target: int = Field(..., ge=1000, le=100000)
    daily_water_target_ml: int = Field(..., ge=500, le=10000)
    daily_calorie_target: int = Field(..., ge=800, le=10000)
    bedtime_goal: Optional[str] = "22:30"
    wake_time_goal: Optional[str] = "06:30"


class PushSubscriptionIn(BaseModel):
    endpoint: str = Field(..., max_length=1000)
    keys: dict


@router.post("/register")
def register(data: RegisterRequest, conn=Depends(get_db)):
    safe_name = sanitize_text(data.full_name, 80)
    if len(safe_name) < 2:
        raise HTTPException(status_code=400, detail="Please enter a valid full name")

    gender_val = data.gender if data.gender in ALLOWED_GENDERS else "prefer_not_to_say"
    goal_val = data.fitness_goal if data.fitness_goal in ALLOWED_GOALS else "general_fitness"

    email_val = clean_email(data.email)
    phone_val = format_and_validate_phone(data.country_code, data.phone)
    if not email_val and not phone_val:
        raise HTTPException(status_code=400, detail="Provide an email address, a mobile number, or both")

    cursor = conn.cursor(dictionary=True)
    if email_val:
        cursor.execute("SELECT id FROM users WHERE email = %s", (email_val,))
        if cursor.fetchone():
            raise HTTPException(status_code=400, detail="Email is already registered")
    if phone_val:
        cursor.execute("SELECT id FROM users WHERE phone = %s", (phone_val,))
        if cursor.fetchone():
            raise HTTPException(status_code=400, detail="Mobile number is already registered")

    hashed = hash_password(data.password)
    cursor.execute(
        """INSERT INTO users (full_name, gender, email, phone, password_hash, height_cm, weight_kg, fitness_goal, current_streak, last_active_date)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 1, %s)""",
        (safe_name, gender_val, email_val, phone_val, hashed, data.height_cm, data.weight_kg, goal_val, date.today()),
    )
    conn.commit()
    user_id = cursor.lastrowid
    token = create_access_token(user_id, email_val or phone_val)
    return {"access_token": token, "user_id": user_id, "full_name": safe_name}


@router.post("/login")
def login(data: LoginRequest, conn=Depends(get_db)):
    ident = data.identifier.strip().lower()
    cursor = conn.cursor(dictionary=True)
    cursor.execute("SELECT * FROM users WHERE email = %s OR phone = %s", (ident, ident))
    user = cursor.fetchone()
    if not user or not verify_password(data.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email/mobile or password")
    token = create_access_token(user["id"], user["email"] or user["phone"])
    return {"access_token": token, "user_id": user["id"], "full_name": user["full_name"] or f"Athlete #{user['id']}"}


@router.post("/send-otp")
def send_reset_otp(data: SendOtpRequest, conn=Depends(get_db)):
    ident = data.identifier.strip().lower()
    cursor = conn.cursor(dictionary=True)
    cursor.execute("SELECT id, email FROM users WHERE email = %s OR phone = %s", (ident, ident))
    user = cursor.fetchone()
    if not user:
        raise HTTPException(status_code=404, detail="No account found with that email or mobile number")

    otp = f"{random.SystemRandom().randint(100000, 999999)}"
    expires = datetime.utcnow() + timedelta(minutes=10)
    cursor.execute("UPDATE password_otps SET used = TRUE WHERE identifier = %s", (ident,))
    cursor.execute("INSERT INTO password_otps (identifier, otp_code, expires_at) VALUES (%s, %s, %s)", (ident, otp, expires))
    conn.commit()

    if user.get("email"):
        sent, _ = send_otp_via_brevo(user["email"], otp)
        if sent:
            return {"message": f"6-digit OTP sent to {user['email']}!", "demo_otp": None}
    return {"message": "OTP generated for verification.", "demo_otp": otp}


@router.post("/reset-password")
def reset_password(data: ResetPasswordRequest, conn=Depends(get_db)):
    ident = data.identifier.strip().lower()
    cursor = conn.cursor(dictionary=True)
    cursor.execute(
        "SELECT id, expires_at FROM password_otps WHERE identifier = %s AND otp_code = %s AND used = FALSE ORDER BY id DESC LIMIT 1",
        (ident, data.otp_code.strip()),
    )
    record = cursor.fetchone()
    if not record or record["expires_at"] < datetime.utcnow():
        raise HTTPException(status_code=400, detail="Invalid or expired OTP code")

    cursor.execute("SELECT id FROM users WHERE email = %s OR phone = %s", (ident, ident))
    user = cursor.fetchone()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    cursor.execute("UPDATE users SET password_hash = %s WHERE id = %s", (hash_password(data.new_password), user["id"]))
    cursor.execute("UPDATE password_otps SET used = TRUE WHERE id = %s", (record["id"],))
    conn.commit()
    return {"message": "OTP verified! Password updated successfully."}


@router.get("/me")
def get_profile(user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    cursor = conn.cursor(dictionary=True)
    cursor.execute(
        """SELECT id, COALESCE(NULLIF(TRIM(full_name), ''), CONCAT('Athlete #', id)) AS full_name,
                  gender, email, phone, height_cm, weight_kg, fitness_goal,
                  daily_step_target, daily_water_target_ml, daily_calorie_target,
                  current_streak, bedtime_goal, wake_time_goal
           FROM users WHERE id = %s""",
        (user_id,),
    )
    user = cursor.fetchone()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    height_m = user["height_cm"] / 100.0
    user["bmi"] = round(user["weight_kg"] / (height_m * height_m), 1) if height_m > 0 else 0
    return user


@router.put("/me")
def update_profile(data: UpdateGoalsRequest, user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    gender_val = data.gender if data.gender in ALLOWED_GENDERS else "prefer_not_to_say"
    goal_val = data.fitness_goal if data.fitness_goal in ALLOWED_GOALS else "general_fitness"
    bed_val = data.bedtime_goal if re.match(r"^\d{2}:\d{2}$", data.bedtime_goal or "") else "22:30"
    wake_val = data.wake_time_goal if re.match(r"^\d{2}:\d{2}$", data.wake_time_goal or "") else "06:30"

    cursor = conn.cursor()
    cursor.execute(
        """UPDATE users
           SET height_cm=%s, weight_kg=%s, gender=%s, fitness_goal=%s,
               daily_step_target=%s, daily_water_target_ml=%s, daily_calorie_target=%s,
               bedtime_goal=%s, wake_time_goal=%s
           WHERE id=%s""",
        (
            data.height_cm, data.weight_kg, gender_val, goal_val,
            data.daily_step_target, data.daily_water_target_ml, data.daily_calorie_target,
            bed_val, wake_val, user_id,
        ),
    )
    conn.commit()
    return {"message": "Profile, schedule, and goals updated"}


@router.delete("/me")
def delete_my_account(user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    """Permanently delete the authenticated user and all associated records."""
    cursor = conn.cursor()
    try:
        for table in (
            "push_subscriptions",
            "daily_ai_plans",
            "habit_logs",
            "habits",
            "health_logs",
            "workouts",
            "daily_activity",
        ):
            cursor.execute(f"DELETE FROM {table} WHERE user_id = %s", (user_id,))
        cursor.execute("DELETE FROM users WHERE id = %s", (user_id,))
        conn.commit()
    except Exception:
        conn.rollback()
        raise HTTPException(status_code=500, detail="Could not delete account")
    return {"message": "Account permanently deleted"}


@router.get("/leaderboard")
def get_leaderboard(user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    today = date.today()
    cursor = conn.cursor(dictionary=True)
    cursor.execute(
        """
        SELECT
            u.id,
            COALESCE(NULLIF(TRIM(u.full_name), ''), CONCAT('Athlete #', u.id)) AS full_name,
            u.fitness_goal,
            COALESCE(u.current_streak, 0) AS streak,
            COALESCE(da.steps, 0) AS today_steps,
            COALESCE(da.calories_burned, 0) AS today_burned,
            COALESCE(hl.water_ml, 0) AS today_water,
            (
                COALESCE(da.steps, 0) / 10
                + COALESCE(da.calories_burned, 0) * 2
                + COALESCE(hl.water_ml, 0) / 25
                + COALESCE(u.current_streak, 0) * 100
            ) AS score
        FROM users u
        LEFT JOIN daily_activity da ON u.id = da.user_id AND da.log_date = %s
        LEFT JOIN health_logs hl ON u.id = hl.user_id AND hl.log_date = %s
        ORDER BY score DESC, today_steps DESC
        LIMIT 25
        """,
        (today, today),
    )
    rows = cursor.fetchall()
    ranked = []
    my_rank = None
    for idx, r in enumerate(rows, start=1):
        entry = {
            "rank": idx,
            "full_name": r["full_name"],
            "fitness_goal": r["fitness_goal"],
            "streak": int(r["streak"]),
            "today_steps": int(r["today_steps"]),
            "today_burned": int(r["today_burned"]),
            "today_water": int(r["today_water"]),
            "score": round(float(r["score"])),
            "is_me": r["id"] == user_id,
        }
        if r["id"] == user_id:
            my_rank = entry
        ranked.append(entry)

    return {"my_rank": my_rank, "total_users": len(ranked), "leaderboard": ranked}


@router.post("/push-subscribe")
def save_push_subscription(
    sub: PushSubscriptionIn,
    user_id: int = Depends(get_current_user),
    conn=Depends(get_db),
):
    if not sub.endpoint.startswith("https://"):
        raise HTTPException(status_code=400, detail="Invalid push endpoint URL")
    cursor = conn.cursor()
    cursor.execute(
        """INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
           VALUES (%s, %s, %s, %s)
           ON DUPLICATE KEY UPDATE p256dh=%s, auth=%s""",
        (
            user_id,
            sub.endpoint,
            str(sub.keys.get("p256dh", ""))[:255],
            str(sub.keys.get("auth", ""))[:255],
            str(sub.keys.get("p256dh", ""))[:255],
            str(sub.keys.get("auth", ""))[:255],
        ),
    )
    conn.commit()
    return {"message": "Lock-screen push notifications enabled"}


@router.get("/bootstrap")
def get_bootstrap_data(user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    """Single fast endpoint returning profile, today's metrics, habits, rank, and saved AI plan."""
    today = date.today()
    cursor = conn.cursor(dictionary=True)

    # 1. Profile
    cursor.execute(
        """SELECT id, COALESCE(NULLIF(TRIM(full_name), ''), CONCAT('Athlete #', id)) AS full_name,
                  gender, email, phone, height_cm, weight_kg, fitness_goal,
                  daily_step_target, daily_water_target_ml, daily_calorie_target,
                  current_streak, bedtime_goal, wake_time_goal
           FROM users WHERE id = %s""",
        (user_id,),
    )
    user = cursor.fetchone()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    h_m = user["height_cm"] / 100.0
    user["bmi"] = round(user["weight_kg"] / (h_m * h_m), 1) if h_m > 0 else 0

    # 2. Today's Activity & Workouts
    cursor.execute("SELECT steps, calories_consumed, calories_burned FROM daily_activity WHERE user_id=%s AND log_date=%s", (user_id, today))
    act = cursor.fetchone() or {"steps": 0, "calories_consumed": 0, "calories_burned": 0}

    cursor.execute("SELECT id, workout_name, duration_mins, calories_burned FROM workouts WHERE user_id=%s AND workout_date=%s ORDER BY id DESC", (user_id, today))
    workouts = cursor.fetchall()

    # 3. Today's Health
    cursor.execute("SELECT water_ml, sleep_hours FROM health_logs WHERE user_id=%s AND log_date=%s", (user_id, today))
    health = cursor.fetchone() or {"water_ml": 0, "sleep_hours": 0}

    # 4. Habits
    cursor.execute(
        """SELECT h.id, h.title, CASE WHEN hl.id IS NOT NULL THEN TRUE ELSE FALSE END AS completed
           FROM habits h LEFT JOIN habit_logs hl ON h.id = hl.habit_id AND hl.log_date = %s
           WHERE h.user_id = %s ORDER BY h.id DESC""",
        (today, user_id),
    )
    habits = cursor.fetchall()

    # 5. Leaderboard (always populates full_name cleanly)
    cursor.execute(
        """SELECT u.id,
                  COALESCE(NULLIF(TRIM(u.full_name), ''), CONCAT('Athlete #', u.id)) AS full_name,
                  COALESCE(u.current_streak, 0) AS streak,
                  COALESCE(da.steps, 0) AS today_steps,
                  COALESCE(da.calories_burned, 0) AS today_burned,
                  (COALESCE(da.steps, 0)/10 + COALESCE(da.calories_burned, 0)*2 + COALESCE(hl.water_ml, 0)/25 + COALESCE(u.current_streak, 0)*100) AS score
           FROM users u
           LEFT JOIN daily_activity da ON u.id = da.user_id AND da.log_date = %s
           LEFT JOIN health_logs hl ON u.id = hl.user_id AND hl.log_date = %s
           ORDER BY score DESC, today_steps DESC LIMIT 25""",
        (today, today),
    )
    board_rows = cursor.fetchall()
    leaderboard = []
    my_rank = None
    for idx, r in enumerate(board_rows, start=1):
        item = {
            "rank": idx,
            "full_name": r["full_name"],
            "streak": int(r["streak"]),
            "today_steps": int(r["today_steps"]),
            "today_burned": int(r["today_burned"]),
            "score": round(float(r["score"])),
            "is_me": r["id"] == user_id,
        }
        if r["id"] == user_id:
            my_rank = item
        leaderboard.append(item)

    # 6. Saved Today AI Plan
    cursor.execute("SELECT plan_json FROM daily_ai_plans WHERE user_id=%s AND plan_date=%s", (user_id, today))
    plan_row = cursor.fetchone()
    saved_plan = json.loads(plan_row["plan_json"]) if plan_row else None

    return {
        "profile": user,
        "today_activity": act,
        "workouts": workouts,
        "today_health": {"water_ml": int(health["water_ml"] or 0), "sleep_hours": float(health["sleep_hours"] or 0)},
        "habits": habits,
        "my_rank": my_rank,
        "leaderboard": leaderboard,
        "saved_ai_plan": saved_plan,
    }


@router.post("/dispatch-reminders")
def dispatch_scheduled_push_reminders(
    x_cron_secret: str = Header(default=""),
    conn=Depends(get_db),
):
    """Protected cron endpoint called every 15 mins to deliver lock-screen notifications."""
    expected_secret = os.getenv("CRON_SECRET", "").strip()
    if expected_secret and not hmac.compare_digest(x_cron_secret.strip(), expected_secret):
        raise HTTPException(status_code=403, detail="Unauthorized cron trigger")

    vapid_private = os.getenv("VAPID_PRIVATE_KEY", "").strip()
    vapid_email = os.getenv("VAPID_EMAIL", "mailto:admin@getfitfind.app").strip()
    if not vapid_private:
        return {"sent": 0, "reason": "VAPID_PRIVATE_KEY not configured on Render"}

    ist_now = datetime.utcnow() + timedelta(hours=5, minutes=30)
    hour = ist_now.hour
    minute = ist_now.minute
    hhmm = f"{hour:02d}:{minute:02d}"

    cursor = conn.cursor(dictionary=True)
    cursor.execute(
        """SELECT ps.*, COALESCE(NULLIF(TRIM(u.full_name), ''), 'Athlete') AS full_name,
                  u.bedtime_goal, u.wake_time_goal
           FROM push_subscriptions ps JOIN users u ON ps.user_id = u.id"""
    )
    subs = cursor.fetchall()
    sent_count = 0

    for s in subs:
        payload = None
        if 6 <= hour <= 22 and hour % 2 == 0 and minute < 15:
            payload = {
                "title": "💧 Hydration Check — GetFitFind",
                "body": f"Hi {s['full_name']}, time for water! Tap to log +250, +400, or +500 ml.",
                "tag": f"water-{ist_now.date()}-{hour}",
                "type": "water",
            }
        elif s.get("bedtime_goal") and abs((hour * 60 + minute) - (int(s["bedtime_goal"][:2]) * 60 + int(s["bedtime_goal"][3:5]))) < 15:
            payload = {
                "title": "🌙 Bedtime Reminder — GetFitFind",
                "body": f"It's {s['bedtime_goal']}. Time to wind down for optimal recovery!",
                "tag": f"bed-{ist_now.date()}",
                "type": "sleep",
            }
        elif s.get("wake_time_goal") and abs((hour * 60 + minute) - (int(s["wake_time_goal"][:2]) * 60 + int(s["wake_time_goal"][3:5]))) < 15:
            payload = {
                "title": "☀️ Wake-Up & Hydrate — GetFitFind",
                "body": f"Good morning {s['full_name']}! Start your day with 250ml water.",
                "tag": f"wake-{ist_now.date()}",
                "type": "wake",
            }

        if payload:
            try:
                webpush(
                    subscription_info={"endpoint": s["endpoint"], "keys": {"p256dh": s["p256dh"], "auth": s["auth"]}},
                    data=json.dumps(payload),
                    vapid_private_key=vapid_private,
                    vapid_claims={"sub": vapid_email},
                )
                sent_count += 1
            except WebPushException:
                pass

    return {"sent": sent_count, "ist_time": hhmm}