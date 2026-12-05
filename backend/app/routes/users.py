from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr
from app.database import get_db
from app.auth import hash_password, verify_password, create_access_token, get_current_user

router = APIRouter(prefix="/api/users", tags=["Users"])

class RegisterRequest(BaseModel):
    full_name: str
    email: EmailStr
    password: str
    height_cm: float = 170.0
    weight_kg: float = 70.0
    fitness_goal: str = "general_fitness"

class LoginRequest(BaseModel):
    email: EmailStr
    password: str

class UpdateGoalsRequest(BaseModel):
    height_cm: float
    weight_kg: float
    fitness_goal: str
    daily_step_target: int
    daily_water_target_ml: int
    daily_calorie_target: int

@router.post("/register")
def register(data: RegisterRequest, conn=Depends(get_db)):
    cursor = conn.cursor(dictionary=True)
    cursor.execute("SELECT id FROM users WHERE email = %s", (data.email,))
    if cursor.fetchone():
        raise HTTPException(status_code=400, detail="Email already registered")

    hashed = hash_password(data.password)
    cursor.execute(
        """INSERT INTO users (full_name, email, password_hash, height_cm, weight_kg, fitness_goal)
           VALUES (%s, %s, %s, %s, %s, %s)""",
        (data.full_name, data.email, hashed, data.height_cm, data.weight_kg, data.fitness_goal),
    )
    conn.commit()
    user_id = cursor.lastrowid
    token = create_access_token(user_id, data.email)
    return {"access_token": token, "user_id": user_id, "full_name": data.full_name}

@router.post("/login")
def login(data: LoginRequest, conn=Depends(get_db)):
    cursor = conn.cursor(dictionary=True)
    cursor.execute("SELECT * FROM users WHERE email = %s", (data.email,))
    user = cursor.fetchone()
    if not user or not verify_password(data.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    token = create_access_token(user["id"], user["email"])
    return {"access_token": token, "user_id": user["id"], "full_name": user["full_name"]}

@router.get("/me")
def get_profile(user_id: int = Depends(get_current_user), conn=Depends(get_db)):
    cursor = conn.cursor(dictionary=True)
    cursor.execute(
        """SELECT id, full_name, email, height_cm, weight_kg, fitness_goal,
                  daily_step_target, daily_water_target_ml, daily_calorie_target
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
    cursor = conn.cursor()
    cursor.execute(
        """UPDATE users
           SET height_cm=%s, weight_kg=%s, fitness_goal=%s,
               daily_step_target=%s, daily_water_target_ml=%s, daily_calorie_target=%s
           WHERE id=%s""",
        (
            data.height_cm, data.weight_kg, data.fitness_goal,
            data.daily_step_target, data.daily_water_target_ml, data.daily_calorie_target,
            user_id,
        ),
    )
    conn.commit()
    return {"message": "Profile and goals updated"}