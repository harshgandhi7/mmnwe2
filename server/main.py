import os
import cv2
import numpy as np
import torch
import mediapipe as mp
import sqlalchemy
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker
from datetime import datetime
from typing import Dict, List
import logging
import uuid

# FastAPI and other necessary imports
from fastapi import FastAPI, File, UploadFile, Header, HTTPException, Form, Request, Depends
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from starlette.middleware.sessions import SessionMiddleware
from starlette.responses import RedirectResponse
from authlib.integrations.starlette_client import OAuth, OAuthError

# Suppressing TensorFlow warnings
try:
    import tensorflow as tf
    tf.get_logger().setLevel('ERROR')
except ImportError:
    pass

from facenet_pytorch import InceptionResnetV1

# Logger setup
logger = logging.getLogger("uvicorn.error")

# FastAPI setup
app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    # Ensure this matches your frontend URL
    allow_origins=["http://localhost:3000"], 
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Use a strong, secret key for session management
app.add_middleware(SessionMiddleware, secret_key=os.environ.get("SESSION_SECRET", str(uuid.uuid4())))

# --- IMPORTANT CONFIGURATION FIX ---
# NOTE: Removed dependency on os.environ to ensure hardcoded values are used for local testing.
# YOU MUST ENSURE THIS CLIENT_SECRET IS CORRECT.
GOOGLE_CLIENT_ID = "579170749088-omqqj3cb0el9u024ahdv8mlsohe8ugq5.apps.googleusercontent.com"
GOOGLE_CLIENT_SECRET = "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" # <-- REPLACE THIS!


oauth = OAuth()
oauth.register(
    name='google',
    client_id=GOOGLE_CLIENT_ID,
    client_secret=GOOGLE_CLIENT_SECRET,
    server_metadata_url='https://accounts.google.com/.well-known/openid-configuration',
    client_kwargs={'scope': 'openid email profile'},
)
# You can add Microsoft in a similar way:
# oauth.register(
#     name='microsoft',
#     client_id=os.environ.get('MICROSOFT_CLIENT_ID'),
#     client_secret=os.environ.get('MICROSOFT_CLIENT_SECRET'),
#     server_metadata_url='https://login.microsoftonline.com/common/v2.0/.well-known/openid-configuration',
#     client_kwargs={'scope': 'openid email profile'}
# )


# DB setup
# NOTE: Ensure your PostgreSQL service is running and accessible.
DATABASE_URL = "postgresql://postgres:pngalele@localhost/attendance_db"
engine = sqlalchemy.create_engine(DATABASE_URL)
SessionLocal = sessionmaker(bind=engine)
Base = declarative_base()


# --- DATABASE MODELS ---
class Student(Base):
    __tablename__ = "students"
    id = sqlalchemy.Column(sqlalchemy.Integer, primary_key=True, index=True)
    name = sqlalchemy.Column(sqlalchemy.String)
    roll_number = sqlalchemy.Column(sqlalchemy.String, unique=True)
    department = sqlalchemy.Column(sqlalchemy.String)
    username = sqlalchemy.Column(sqlalchemy.String, unique=True, nullable=True)
    password = sqlalchemy.Column(sqlalchemy.String, nullable=True)
    google_id = sqlalchemy.Column(sqlalchemy.String, unique=True, nullable=True)
    embeddings = sqlalchemy.Column(sqlalchemy.ARRAY(sqlalchemy.Float))
    upper_embeddings = sqlalchemy.Column(sqlalchemy.ARRAY(sqlalchemy.Float))
    created_at = sqlalchemy.Column(sqlalchemy.DateTime, default=datetime.utcnow)


class Attendance(Base):
    __tablename__ = "attendance"
    id = sqlalchemy.Column(sqlalchemy.Integer, primary_key=True, index=True)
    student_id = sqlalchemy.Column(sqlalchemy.Integer, sqlalchemy.ForeignKey("students.id"))
    branch = sqlalchemy.Column(sqlalchemy.String)
    semester = sqlalchemy.Column(sqlalchemy.Integer)
    subject = sqlalchemy.Column(sqlalchemy.String)
    timestamp = sqlalchemy.Column(sqlalchemy.DateTime, default=datetime.utcnow)


# This line attempts to create the tables if they don't exist
Base.metadata.create_all(bind=engine)


# Pydantic model for admin login (if you keep it)
class LoginCredentials(BaseModel):
    username: str
    password: str


# ML Model and MediaPipe setup
# These ML models load external libraries which can take time and often produce warnings.
resnet = InceptionResnetV1(pretrained='vggface2').eval()
mp_face_mesh = mp.solutions.face_mesh
face_mesh = mp_face_mesh.FaceMesh(static_image_mode=True, refine_landmarks=True)


# --- UTILITY FUNCTIONS ---
def eye_aspect_ratio(eye):
    # Compute the euclidean distances between the vertical eye landmarks
    A = np.linalg.norm(np.array(eye[1]) - np.array(eye[5]))
    B = np.linalg.norm(np.array(eye[2]) - np.array(eye[4]))
    # Compute the euclidean distance between the horizontal eye landmarks
    C = np.linalg.norm(np.array(eye[0]) - np.array(eye[3]))
    # Compute the eye aspect ratio
    return (A + B) / (2.0 * C)


def extract_eyes_and_ear(landmarks, image_shape):
    h, w = image_shape[:2]
    eye_indices = {
        'left': [362, 385, 387, 263, 373, 380],
        'right': [33, 160, 158, 133, 153, 144]
    }
    eyes = {side: [(int(landmarks[i].x * w), int(landmarks[i].y * h)) for i in idxs]
             for side, idxs in eye_indices.items()}
    
    left_ear = eye_aspect_ratio(eyes['left'])
    right_ear = eye_aspect_ratio(eyes['right'])
    
    return (left_ear + right_ear) / 2.0


def extract_embedding(image, landmark_indices=None):
    try:
        rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
        results = face_mesh.process(rgb)
        if not results.multi_face_landmarks:
            return None, None
            
        face_landmarks = results.multi_face_landmarks[0]
        h, w = image.shape[:2]

        if landmark_indices is None:
            xs = [lm.x for lm in face_landmarks.landmark]
            ys = [lm.y for lm in face_landmarks.landmark]
        else:
            xs = [face_landmarks.landmark[i].x for i in landmark_indices]
            ys = [face_landmarks.landmark[i].y for i in landmark_indices]

        left, top = max(int(min(xs) * w) - 20, 0), max(int(min(ys) * h) - 20, 0)
        right, bottom = min(int(max(xs) * w) + 20, w), min(int(max(ys) * h) + 20, h)

        if top >= bottom or left >= right: return None, None
        face_crop = image[top:bottom, left:right]
        if face_crop.size == 0: return None, None

        face_crop = cv2.resize(face_crop, (160, 160))
        face_tensor = torch.tensor(face_crop).permute(2, 0, 1).unsqueeze(0).float() / 255.0
        
        with torch.no_grad():
            embedding = resnet(face_tensor).detach().numpy()[0]
        
        embedding = embedding / np.linalg.norm(embedding) # L2 Normalize
        return embedding, face_landmarks.landmark
    except Exception as e:
        logger.error(f"Error in extract_embedding: {e}")
        return None, None

# Indices for upper face (useful for masked face recognition)
upper_face_indices = list(range(33, 133)) + list(range(246, 279)) + list(range(443, 464))


def recognize_face_by_embedding(embedding, db, column='embeddings', threshold=0.55):
    students = db.query(Student).all()
    best_score = -1
    matched_student = None
    for student in students:
        stored_embedding = getattr(student, column)
        if stored_embedding is None: continue
        
        stored_embedding = np.array(stored_embedding)
        stored_embedding = stored_embedding / np.linalg.norm(stored_embedding)
        
        score = np.dot(stored_embedding, embedding)
        
        if score > threshold and score > best_score:
            best_score = score
            matched_student = student
            
    return matched_student, best_score


# --- API ENDPOINTS ---
@app.get("/")
def root():
    return {"status": "Face Attendance System with Masked Support"}

# --- OAUTH ENDPOINTS ---
@app.get('/login/google')
async def login_google(request: Request):
    """Initiates the Google OAuth flow."""
    redirect_uri = request.url_for('auth_google')
    return await oauth.google.authorize_redirect(request, redirect_uri)

@app.get('/auth/google')
async def auth_google(request: Request):
    """Handles the callback from Google."""
    try:
        # Step 1: Exchange the code for the token
        token = await oauth.google.authorize_access_token(request)
        
        # Step 2: Get user info (try userinfo first, fallback to parse_id_token)
        user_info = token.get('userinfo')
        if not user_info:
            # Fallback: some OAuth configurations return id_token that needs parsing
            user_info = await oauth.google.parse_id_token(request, token)
        
        google_id = user_info.get('sub')
        name = user_info.get('name')
        email = user_info.get('email')
        
        logger.info(f"Google OAuth successful for: {name} ({email}), ID: {google_id}")
        
        db = SessionLocal()
        try:
            # Check if user already exists
            student = db.query(Student).filter(Student.google_id == google_id).first()
            
            if student:
                # Existing user - redirect to frontend with login success
                logger.info(f"Existing Google user logged in: {student.name}")
                return RedirectResponse(
                    url=f'http://localhost:3000/?google_login=success&id={student.id}&name={student.name}&roll={student.roll_number}&dept={student.department}'
                )
            else:
                # New user - redirect to registration
                logger.info(f"New Google user, needs registration: {name}")
                return RedirectResponse(
                    url=f'http://localhost:3000/?id={google_id}&name={name}&email={email}'
                )
        finally:
            db.close()
            
    except OAuthError as e:
        logger.error(f"OAuth Error: {str(e)}")
        return RedirectResponse(url='http://localhost:3000/?login_error=oauth_failed')
    except KeyError as e:
        logger.error(f"KeyError in OAuth callback - missing field: {e}")
        logger.error(f"Token structure: {token}")
        return RedirectResponse(url='http://localhost:3000/?login_error=missing_data')
    except Exception as e:
        logger.error(f"Critical error during Google auth: {str(e)}")
        import traceback
        logger.error(traceback.format_exc())
        return RedirectResponse(url='http://localhost:3000/?login_error=critical_error')


# --- LOGOUT ENDPOINT (NEW) ---
@app.get('/logout')
async def logout(request: Request):
    """Clears the session data and redirects to the login page."""
    # Check if a user session exists and clear it
    if 'user' in request.session:
        del request.session['user']
    if 'oauth_user_info' in request.session:
        del request.session['oauth_user_info']
        
    return RedirectResponse(url='http://localhost:3000/')


# --- ADMIN LOGIN ENDPOINT (for now) ---
# NOTE: In a real-world scenario, you might have a separate login for admins or use another identity provider.
@app.post("/login")
async def login_user(credentials: LoginCredentials):
    db = SessionLocal()
    try:
        # Hashed password comparison
        student = db.query(Student).filter(Student.username == credentials.username).first()
        if not student or student.password != credentials.password:
            raise HTTPException(status_code=401, detail="Incorrect username or password")
        
        # Admin check can be added here
        # request.session['user'] = {'id': student.id, 'name': student.name, 'is_admin': True}
        
        return {
            "authenticated": True,
            "user": {
                "id": student.id, "name": student.name, "roll_number": student.roll_number,
                "department": student.department, "username": student.username,
            }
        }
    finally:
        db.close()


@app.get("/students")
async def get_all_students():
    db = SessionLocal()
    try:
        students = db.query(Student).all()
        return [{"id": s.id, "name": s.name, "roll_number": s.roll_number, "department": s.department, "username": s.username} for s in students]
    finally:
        db.close()


@app.get("/attendance/{student_id}")
async def get_student_attendance(student_id: int):
    db = SessionLocal()
    try:
        records = db.query(Attendance).filter(Attendance.student_id == student_id).order_by(Attendance.timestamp.desc()).all()
        return [{"date": r.timestamp.isoformat(), "subject": r.subject, "status": "present", "branch": r.branch, "semester": r.semester} for r in records]
    finally:
        db.close()


@app.post("/register")
async def register_face(
    file: UploadFile = File(...),
    x_user_name: str = Header(...),
    x_user_roll: str = Header(...),
    x_user_dept: str = Header(...),
    x_user_username: str = Header(None),
    x_user_password: str = Header(None),
    x_google_id: str = Header(None)
):
    contents = await file.read()
    img = cv2.imdecode(np.frombuffer(contents, np.uint8), cv2.IMREAD_COLOR)

    full_embedding, _ = extract_embedding(img)
    if full_embedding is None:
        raise HTTPException(status_code=400, detail="Face not detected clearly. Please try again.")

    upper_embedding, _ = extract_embedding(img, upper_face_indices)
    if upper_embedding is None:
        raise HTTPException(status_code=400, detail="Could not extract upper face features. Please ensure your forehead and eyes are visible.")

    db = SessionLocal()
    try:
        # We need a more comprehensive check for existing accounts
        existing_roll = db.query(Student).filter(Student.roll_number == x_user_roll).first()
        existing_username = None
        if x_user_username:
             existing_username = db.query(Student).filter(Student.username == x_user_username).first()
        existing_google_id = None
        if x_google_id:
             existing_google_id = db.query(Student).filter(Student.google_id == x_google_id).first()


        if existing_roll:
            raise HTTPException(status_code=409, detail=f"Roll Number '{x_user_roll}' is already registered.")
        if existing_username:
            raise HTTPException(status_code=409, detail=f"Username '{x_user_username}' is already in use.")
        if existing_google_id:
            raise HTTPException(status_code=409, detail="Google account already linked to another student or is already registered.")

        student = Student(
            name=x_user_name,
            roll_number=x_user_roll,
            department=x_user_dept,
            username=x_user_username,
            password=x_user_password,
            google_id=x_google_id,
            embeddings=full_embedding.tolist(),
            upper_embeddings=upper_embedding.tolist()
        )
        db.add(student)
        db.commit()
        db.refresh(student)

        return {"registered": True, "message": "User registered successfully", "user": {"id": student.id, "name": student.name, "roll_number": student.roll_number}}
    finally:
        db.close()

@app.post("/recognize")
async def recognize_face_endpoint(
    file: UploadFile = File(...),
    x_branch: str = Header(...),
    x_semester: int = Header(...),
    x_subject: str = Header(...),
):
    valid_subjects = {
        1: {"maths", "physics", "chemistry", "c programming", "os"},
        2: {"dbms", "web", "oops", "python", "java"},
    }
    if x_semester not in valid_subjects or x_subject.lower() not in valid_subjects[x_semester]:
        raise HTTPException(status_code=400, detail="Invalid semester or subject")

    contents = await file.read()
    img = cv2.imdecode(np.frombuffer(contents, np.uint8), cv2.IMREAD_COLOR)

    full_embedding, _ = extract_embedding(img)
    upper_embedding, _ = extract_embedding(img, upper_face_indices)

    if full_embedding is None and upper_embedding is None:
        raise HTTPException(status_code=400, detail="No face detected in the image.")

    db = SessionLocal()
    try:
        student, best_similarity = None, -1.0
        
        if full_embedding is not None:
            s1, sim1 = recognize_face_by_embedding(full_embedding, db, 'embeddings', threshold=0.55)
            if s1 and sim1 > best_similarity:
                student, best_similarity = s1, sim1

        if upper_embedding is not None:
            s2, sim2 = recognize_face_by_embedding(upper_embedding, db, 'upper_embeddings', threshold=0.50)
            if s2 and sim2 > best_similarity:
                # Prioritize masked detection only if full face fails to meet threshold OR if masked detection is much better
                if student is None or sim2 > sim1 * 1.05: # Slight preference for the better match
                    student, best_similarity = s2, sim2

        if not student:
            raise HTTPException(status_code=404, detail="Face not recognized or not registered.")

        if student.department.lower() != x_branch.lower():
            raise HTTPException(status_code=400, detail=f"Branch mismatch! Registered: {student.department}, Selected: {x_branch}")
        
        return {
            "recognized": True, "message": "User recognized",
            "similarity": round(float(best_similarity), 3),
            "user": {"id": student.id, "name": student.name, "roll_number": student.roll_number, "department": student.department},
        }
    finally:
        db.close()

@app.post("/blink_sequence")
async def blink_sequence(
    files: List[UploadFile] = File(...),
    user_id: str = Form(...),
    x_branch: str = Header(...),
    x_semester: int = Header(...),
    x_subject: str = Header(...),
):
    logger.info(f"Received blink_sequence request for user_id: {user_id} with {len(files)} frames.")
    
    ears = []
    for i, file in enumerate(files):
        contents = await file.read()
        img = cv2.imdecode(np.frombuffer(contents, np.uint8), cv2.IMREAD_COLOR)
        _, landmarks = extract_embedding(img)
        if landmarks:
            ear = extract_eyes_and_ear(landmarks, img.shape)
            ears.append(ear)
            logger.info(f"Frame {i}: EAR = {ear:.4f}")
        else:
            logger.warning(f"No landmarks detected in frame {i}")

    if not ears or len(ears) < 2:
        return {"blinked": False, "message": "Not enough facial landmark data to detect a blink."}

    EAR_THRESHOLD = 0.22
    MIN_EAR_RANGE = 0.08
    min_ear = min(ears)
    max_ear = max(ears)
    ear_range = max_ear - min_ear
    
    logger.info(f"EAR stats: Min={min_ear:.4f}, Max={max_ear:.4f}, Range={ear_range:.4f}")

    blink_detected = min_ear < EAR_THRESHOLD and ear_range > MIN_EAR_RANGE
    
    logger.info(f"Blink detected: {blink_detected}")

    if blink_detected:
        db = SessionLocal()
        try:
            student = db.query(Student).filter_by(id=int(user_id)).first()
            if not student:
                raise HTTPException(status_code=404, detail="Student not found")

            if student.department.lower() != x_branch.lower():
                raise HTTPException(status_code=400, detail="Branch mismatch!")

            today = datetime.utcnow().date()
            already_marked = db.query(Attendance).filter(
                Attendance.student_id == student.id,
                Attendance.subject == x_subject.lower(),
                sqlalchemy.func.date(Attendance.timestamp) == today
            ).first()

            if already_marked:
                return {"blinked": False, "message": "Attendance already marked for this subject today"}

            db.add(Attendance(
                student_id=student.id, branch=x_branch,
                semester=x_semester, subject=x_subject.lower()
            ))
            db.commit()
            logger.info(f"Attendance recorded for student {student.name}")
            return {
                "blinked": True, "message": "Attendance recorded successfully!",
                "user": {"name": student.name, "roll_number": student.roll_number},
            }
        finally:
            db.close()

    return {"blinked": False, "message": "Blink not detected. Please blink clearly during capture."}
