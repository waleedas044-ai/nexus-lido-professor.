import os
from datetime import datetime, timezone
from uuid import uuid4
import httpx
from fastapi import FastAPI, Depends, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import String, DateTime, Text, ForeignKey, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

DATABASE_URL=os.getenv("DATABASE_URL","postgresql+asyncpg://lido:lido_dev_only@localhost:5432/lido")
engine=create_async_engine(DATABASE_URL,pool_pre_ping=True)
Session=async_sessionmaker(engine,expire_on_commit=False)
class Base(DeclarativeBase): pass
class Conversation(Base):
    __tablename__="conversations"
    id:Mapped[str]=mapped_column(String(36),primary_key=True,default=lambda:str(uuid4()))
    owner_id:Mapped[str]=mapped_column(String(100),index=True)
    title:Mapped[str]=mapped_column(String(180),default="محادثة جديدة")
    created_at:Mapped[datetime]=mapped_column(DateTime(timezone=True),default=lambda:datetime.now(timezone.utc))
    messages:Mapped[list["Message"]]=relationship(back_populates="conversation",cascade="all, delete-orphan",order_by="Message.created_at",lazy="selectin")
class Message(Base):
    __tablename__="messages"
    id:Mapped[str]=mapped_column(String(36),primary_key=True,default=lambda:str(uuid4()))
    conversation_id:Mapped[str]=mapped_column(ForeignKey("conversations.id",ondelete="CASCADE"),index=True)
    role:Mapped[str]=mapped_column(String(20))
    content:Mapped[str]=mapped_column(Text)
    created_at:Mapped[datetime]=mapped_column(DateTime(timezone=True),default=lambda:datetime.now(timezone.utc))
    conversation:Mapped[Conversation]=relationship(back_populates="messages")
class ChatIn(BaseModel):
    message:str=Field(min_length=1,max_length=12000)
    conversation_id:str|None=None
class ProjectIn(BaseModel):
    name:str=Field(min_length=1,max_length=160)
    description:str=Field(default="",max_length=4000)
class Project(Base):
    __tablename__="projects"
    id:Mapped[str]=mapped_column(String(36),primary_key=True,default=lambda:str(uuid4()))
    owner_id:Mapped[str]=mapped_column(String(100),index=True)
    name:Mapped[str]=mapped_column(String(160))
    description:Mapped[str]=mapped_column(Text,default="")
    created_at:Mapped[datetime]=mapped_column(DateTime(timezone=True),default=lambda:datetime.now(timezone.utc))
app=FastAPI(title="Professor Lido API",version="3.0.0")
app.add_middleware(CORSMiddleware,allow_origins=os.getenv("WEB_ORIGIN","http://localhost:3000").split(","),allow_credentials=True,allow_methods=["GET","POST","DELETE"],allow_headers=["*"])
async def db():
    async with Session() as s: yield s
@app.on_event("startup")
async def startup():
    async with engine.begin() as conn: await conn.run_sync(Base.metadata.create_all)
@app.get("/health")
async def health(): return {"status":"ok","service":"professor-lido-api","version":"3.0.0"}
@app.get("/api/conversations")
async def conversations(x_workspace_user:str=Header(default="local-founder"),s:AsyncSession=Depends(db)):
    rows=await s.scalars(select(Conversation).where(Conversation.owner_id==x_workspace_user).order_by(Conversation.created_at.desc()).limit(100))
    return [{"id":c.id,"title":c.title,"created_at":c.created_at} for c in rows]
@app.get("/api/conversations/{cid}")
async def get_conversation(cid:str,x_workspace_user:str=Header(default="local-founder"),s:AsyncSession=Depends(db)):
    c=await s.scalar(select(Conversation).where(Conversation.id==cid,Conversation.owner_id==x_workspace_user))
    if not c: raise HTTPException(404,"Conversation not found")
    return {"id":c.id,"title":c.title,"messages":[{"id":m.id,"role":m.role,"content":m.content,"created_at":m.created_at} for m in c.messages]}
@app.post("/api/chat")
async def chat(payload:ChatIn,x_workspace_user:str=Header(default="local-founder"),s:AsyncSession=Depends(db)):
    key=os.getenv("GEMINI_API_KEY")
    if not key: raise HTTPException(503,"AI provider is not configured on the server.")
    if payload.conversation_id:
        c=await s.scalar(select(Conversation).where(Conversation.id==payload.conversation_id,Conversation.owner_id==x_workspace_user))
        if not c: raise HTTPException(404,"Conversation not found")
    else:
        c=Conversation(owner_id=x_workspace_user,title=payload.message[:70])
        s.add(c); await s.flush()
    history=list(c.messages)[-20:]
    await s.flush()
    contents=[{"role":"user" if m.role=="user" else "model","parts":[{"text":m.content}]} for m in history]
    contents.append({"role":"user","parts":[{"text":payload.message}]})
    model=os.getenv("GEMINI_MODEL","gemini-2.5-flash")
    url=f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            res=await client.post(url,headers={"x-goog-api-key":key},json={"system_instruction":{"parts":[{"text":"أنت المساعد الذكي في منصة البروفيسور ليدو. تحدث بالعربية المصرية بطلاقة ووضوح ما لم يطلب المستخدم لغة أخرى. كن ودوداً، مفهوماً، دقيقاً، ولا تدّع تنفيذ شيء لم تنفذه."}]},"contents":contents,"generationConfig":{"temperature":0.7,"maxOutputTokens":1800}})
        if res.status_code>=400:
            detail=res.json().get("error",{}).get("message","Provider request failed")
            raise HTTPException(502,detail[:350])
        data=res.json()
        answer="".join(p.get("text","") for p in data.get("candidates",[{}])[0].get("content",{}).get("parts",[])).strip()
        if not answer: raise HTTPException(502,"The AI provider returned an empty response.")
    except httpx.TimeoutException: raise HTTPException(504,"AI response timed out. Try again.")
    except httpx.HTTPError: raise HTTPException(502,"Could not reach the AI provider.")
    s.add(Message(conversation_id=c.id,role="user",content=payload.message))
    s.add(Message(conversation_id=c.id,role="assistant",content=answer))
    await s.commit()
    return {"conversation_id":c.id,"reply":answer}
@app.get("/api/projects")
async def projects(x_workspace_user:str=Header(default="local-founder"),s:AsyncSession=Depends(db)):
    rows=await s.scalars(select(Project).where(Project.owner_id==x_workspace_user).order_by(Project.created_at.desc()))
    return [{"id":p.id,"name":p.name,"description":p.description,"created_at":p.created_at} for p in rows]
@app.post("/api/projects",status_code=201)
async def create_project(payload:ProjectIn,x_workspace_user:str=Header(default="local-founder"),s:AsyncSession=Depends(db)):
    p=Project(owner_id=x_workspace_user,name=payload.name,description=payload.description);s.add(p);await s.commit();await s.refresh(p)
    return {"id":p.id,"name":p.name,"description":p.description,"created_at":p.created_at}
# SECURITY NOTE: x-workspace-user is a local-development placeholder, NOT authentication.
# Never expose this API publicly until verified login/JWT authorization replaces this header.
