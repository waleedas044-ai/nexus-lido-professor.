import os
from datetime import datetime, timedelta, timezone
from jose import jwt, JWTError
from pwdlib import PasswordHash
from fastapi import Depends, HTTPException
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from .main import User, db
password_hash = PasswordHash.recommended()
bearer = HTTPBearer(auto_error=False)
ALGORITHM = "HS256"
def hash_password(password: str) -> str: return password_hash.hash(password)
def verify_password(password: str, hashed: str) -> bool: return password_hash.verify(password, hashed)
def create_access_token(user_id: str, role: str) -> str:
    secret=os.getenv("JWT_SECRET")
    if not secret or len(secret)<32: raise RuntimeError("JWT_SECRET must be configured with at least 32 characters")
    now=datetime.now(timezone.utc)
    return jwt.encode({"sub":user_id,"role":role,"iat":now,"exp":now+timedelta(hours=12)},secret,algorithm=ALGORITHM)
async def current_user(credentials: HTTPAuthorizationCredentials=Depends(bearer), s: AsyncSession=Depends(db)):
    secret=os.getenv("JWT_SECRET")
    if not secret or not credentials: raise HTTPException(401,"Please sign in.")
    try: payload=jwt.decode(credentials.credentials,secret,algorithms=[ALGORITHM]); user_id=payload.get("sub")
    except JWTError: raise HTTPException(401,"Session expired. Please sign in again.")
    user=await s.scalar(select(User).where(User.id==user_id,User.is_active==True))
    if not user: raise HTTPException(401,"Account unavailable.")
    return user
async def admin_user(user=Depends(current_user)):
    if user.role!="admin": raise HTTPException(403,"Administrator access required.")
    return user
