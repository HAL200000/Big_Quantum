"""Phone-facing endpoints. Desktop administration stays on the local pywebview bridge."""
import base64
import hashlib
import io
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import threading
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import getproxies

import segno
import quantum as q


def initialize():
    with q.database() as con:
        con.execute("CREATE TABLE IF NOT EXISTS poll (id TEXT PRIMARY KEY, topic TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0)")
        con.execute("""CREATE TABLE IF NOT EXISTS poll_speech (
            poll TEXT NOT NULL, person INTEGER NOT NULL, owner TEXT NOT NULL, text TEXT NOT NULL,
            PRIMARY KEY(poll,person), UNIQUE(poll,owner))""")
        con.execute("CREATE UNIQUE INDEX IF NOT EXISTS open_poll ON poll(closed) WHERE closed=0")
        con.execute("""CREATE TABLE IF NOT EXISTS poll_analysis (
            poll TEXT NOT NULL, signature TEXT NOT NULL, PRIMARY KEY(poll, signature))""")


def latest():
    with q.database() as con:
        row = con.execute("SELECT id,topic,closed FROM poll ORDER BY rowid DESC LIMIT 1").fetchone()
        return {"id":row[0], "topic":row[1], "closed":bool(row[2])} if row else None


def meeting_list():
    with q.database() as con:
        return [dict(id=room, topic=topic, closed=bool(closed), number=number, count=count)
                for room, topic, closed, number, count in con.execute("""
                    SELECT p.id, p.topic, p.closed, p.rowid, COUNT(s.person)
                    FROM poll p LEFT JOIN poll_speech s ON s.poll=p.id
                    GROUP BY p.rowid ORDER BY p.rowid DESC""")]


def create(topic, replace_room=None, room=None):
    if not isinstance(topic,str) or not 1 <= len(topic.strip()) <= 160:
        raise ValueError("请输入 1 至 160 字的投票主题。")
    with q.database() as con:
        con.execute("BEGIN IMMEDIATE")
        active=con.execute("SELECT id FROM poll WHERE closed=0").fetchone()
        if active:
            if active[0] != replace_room:
                raise ValueError("当前会议仍在收集发言，请重新打开会议列表。")
            con.execute("UPDATE poll SET closed=1 WHERE id=?", (replace_room,))
        room = room or secrets.token_urlsafe(18)
        con.execute("INSERT INTO poll(id,topic) VALUES (?,?)", (room,topic.strip()))
    return {"id":room,"topic":topic.strip(),"closed":False}


def speeches(room):
    with q.database() as con:
        return dict(con.execute("SELECT person,text FROM poll_speech WHERE poll=? ORDER BY person",(room,)))


def delete(room):
    with q.database() as con:
        con.execute("BEGIN IMMEDIATE")
        record=con.execute("SELECT topic FROM poll WHERE id=?",(room,)).fetchone()
        if record is None:
            return
        topic=record[0]
        def signature_for(meeting):
            rows=dict(con.execute("SELECT person,text FROM poll_speech WHERE poll=?",(meeting,)))
            return q.signature(rows,topic)
        # Older meetings stored results only by content hash, which other rooms can share.
        signatures={signature_for(room)}
        signatures.update(s for s, in con.execute("SELECT signature FROM poll_analysis WHERE poll=?",(room,)))
        con.execute("DELETE FROM poll_analysis WHERE poll=?",(room,))
        con.execute("DELETE FROM poll_speech WHERE poll=?",(room,))
        con.execute("DELETE FROM poll WHERE id=?",(room,))
        other_rooms=con.execute("SELECT id FROM poll WHERE topic=?",(topic,)).fetchall()
        signatures.difference_update(signature_for(other) for other, in other_rooms)
        con.executemany("""DELETE FROM analysis WHERE signature=? AND NOT EXISTS
            (SELECT 1 FROM poll_analysis WHERE signature=analysis.signature)""",((s,) for s in signatures))


def submit(room, owner, old, new):
    if not isinstance(new,str) or not 1 <= len(new.strip()) <= 1000 or not isinstance(old,str):
        raise ValueError("请输入 1 至 1000 字的发言。")
    new = new.strip()
    with q.database() as con:
        con.execute("BEGIN IMMEDIATE")
        if not con.execute("SELECT 1 FROM poll WHERE id=? AND closed=0",(room,)).fetchone():
            raise ValueError("本场已结束。")
        record = con.execute("SELECT person,text FROM poll_speech WHERE poll=? AND owner=?",(room,owner)).fetchone()
        if record and record[1] == new:
            return False
        if (record[1] if record else "") != old:
            raise ValueError("原发言已经更新，请刷新后再修改。")
        if record:
            con.execute("UPDATE poll_speech SET text=? WHERE poll=? AND owner=?", (new,room,owner))
        else:
            con.execute("""INSERT INTO poll_speech(poll,person,owner,text)
               SELECT ?,COALESCE(MAX(person),0)+1,?,? FROM poll_speech WHERE poll=?""",(room,owner,new,room))
    return True


def receipt(room,owner):
    with q.database() as con:
        record=con.execute("SELECT topic,closed FROM poll WHERE id=?",(room,)).fetchone()
        if record is None:
            return {"closed":True,"topic":"会议已删除","person":None,"text":"","group":None}
        topic,closed=record
        member=con.execute("SELECT person,text FROM poll_speech WHERE poll=? AND owner=?",(room,owner)).fetchone()
    answer={"topic":topic,"closed":bool(closed),"text":"","person":None,"group":None}
    if member:
        answer.update(person=member[0],text=member[1])
        result=q.cached(speeches(room),topic)
        if result:
            key=next(m["key"] for m in result["members"] if m["id"]==member[0])
            group=next(g for g in result["groups"] if g["key"]==key)
            answer["group"]=group["kind"]+" · "+group["title"]
    return answer


def qr_data(url):
    buffer=io.BytesIO()
    segno.make_qr(url,error="m").save(buffer,kind="png",scale=6,border=4)
    return "data:image/png;base64,"+base64.b64encode(buffer.getvalue()).decode()


def participant_results(room, token, snapshot):
    state = snapshot()
    if not state["room"] or state["room"]["id"] != room:
        return None
    submitted = False
    if token:
        owner = hashlib.sha256(token.encode()).hexdigest()
        with q.database() as con:
            submitted = con.execute("SELECT 1 FROM poll_speech WHERE poll=? AND owner=?",
                                    (room, owner)).fetchone() is not None
    answer = {"topic": state["room"]["topic"], "closed": state["room"]["closed"], "submitted": submitted, "groups": [],
              "pending": bool(state["busy"]), "failed": bool(state["error"]), "hasSpeeches":bool(state["rows"])}
    result = state["result"]
    if result:
        answer["groups"]=choice_groups(state["shownRows"] or state["rows"],result,submitted)
    return answer


def choice_groups(rows, result, include_details):
    groups=[]
    for group in result["groups"]:
        if group["kind"] != "明确首选":
            continue
        people = sorted(m["id"] for m in result["members"] if m["key"] == group["key"])
        entry = {"title": group["title"], "share": len(people) / len(rows)}
        if include_details:
            entry.update(count=len(people), total=len(rows), needs=[],
                         members=[{"id": i, "text": rows[i]} for i in people])
            for need in result["needs"]:
                sources = [{"id": s["id"], "quote": s["quote"]} for s in need["sources"] if s["id"] in people]
                if sources:
                    entry["needs"].append({"title": need["title"], "sources": sources})
        groups.append(entry)
    return sorted(groups,key=lambda g:g["share"],reverse=True)


def lan_address():
    with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as sock:
        try:
            sock.connect(("1.1.1.1",80))
            return sock.getsockname()[0]
        except OSError:
            return socket.gethostbyname(socket.gethostname())


class PhoneServer:
    def __init__(self, room, changed, snapshot):
        self.room=room
        self.changed=changed
        self.snapshot=snapshot
        self.server=None
        self.process=None
        self.public=""
        self.verified=False
        self.message=""
        self.lock=threading.RLock()
        self.health=secrets.token_urlsafe(20)
        assets=q.ROOT/"ui"
        self.demo=(assets/"team-demo.json").read_bytes()
        page=(assets/"phone.html").read_text(encoding="utf-8")
        for marker, filename in [("APP_CSS","app.css"),("GLASS_JS","glass.js"),("BUBBLES_JS","bubbles.js")]:
            page=page.replace(f"/*{marker}*/", (assets/filename).read_text(encoding="utf-8"))
        self.page=page.encode()
        class Handler(PhoneHandler):
            host=self
        self.server=ThreadingHTTPServer(("0.0.0.0",0),Handler)
        self.port=self.server.server_port
        self.lan=f"http://{lan_address()}:{self.port}"
        threading.Thread(target=self.server.serve_forever,daemon=True).start()

    @property
    def path(self):
        return "/p/"+self.room

    def _verify_remote(self,proc,candidate):
        import requests
        delay=2
        while proc.poll() is None:
            try:
                resp=requests.get(candidate+self.path+"/health",timeout=(4,6),allow_redirects=False)
                ok=resp.status_code==200 and resp.text==self.health
                reason=f"返回 HTTP {resp.status_code}" if resp.status_code!=200 else "响应与本场不符"
            except requests.RequestException as exc:
                ok=False
                reason="请求超时" if isinstance(exc,requests.Timeout) else "网络连接失败"
            with self.lock:
                if self.process is not proc:
                    return
                if ok:
                    self.public=candidate
                    self.verified=True
                    self.message=""
                    return
                if self.public:
                    self.message=f"隧道已连接，本机公网回验{reason}。可用手机流量扫码测试，主机会继续重试。"
            try:
                proc.wait(timeout=delay)
            except subprocess.TimeoutExpired:
                delay=min(30,delay*2)

    def _remote_worker(self,proc):
        candidate=""
        stage="地址申请"
        detail=""
        for line in proc.stdout:
            with self.lock:
                if self.process is not proc:
                    break
                found=re.search(r"https://(?!api\.)[a-z0-9-]+\.trycloudflare\.com\b",line)
                if not candidate and found:
                    candidate=found.group()
                    stage="边缘节点连接"
                    self.message="已取得临时地址，正在连接 Cloudflare 节点…"
                    threading.Thread(target=self._verify_remote,args=(proc,candidate),daemon=True).start()
                if candidate and "Registered tunnel connection" in line:
                    self.public=candidate
                    stage="公网连接"
                    if not self.verified:
                        self.message="隧道已连接，正在验证公网地址…"
                if "ERR" in line or "failed" in line.lower():
                    lower=line.lower()
                    if "429" in lower:
                        detail="服务暂时限流，请稍后重试。"
                    elif "lookup " in lower or "no such host" in lower:
                        detail="域名解析失败。"
                    elif "timeout" in lower or "deadline exceeded" in lower:
                        detail="网络请求超时。"
                    elif "certificate" in lower:
                        detail="证书校验失败。"
                    if detail and not self.public:
                        self.message=f"{stage}遇到问题：{detail}"
        proc.wait()
        with self.lock:
            if self.process is proc:
                self.process=None
                self.public=""
                self.verified=False
                self.message=f"{stage}已中断。"+(detail or "请重新开启。")

    def enable_remote(self):
        with self.lock:
            if self.process:
                return
            exe=shutil.which("cloudflared") or str(Path(os.environ.get("LOCALAPPDATA",""))/"QuantumVote/bin/cloudflared.exe")
            if not Path(exe).is_file():
                raise ValueError("本机缺少 cloudflared，无法开启异地参与。")
            env=os.environ.copy()
            for scheme,proxy in getproxies().items():
                if scheme in ("http","https"):
                    env.setdefault(scheme.upper()+"_PROXY",proxy)
            env["NO_PROXY"]=",".join(filter(None,[env.get("NO_PROXY") or getproxies().get("no"),"localhost","127.0.0.1"]))
            proc=subprocess.Popen([exe,"tunnel","--no-autoupdate","--protocol","http2","--url",f"http://127.0.0.1:{self.port}"],env=env,
                stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,
                encoding="utf-8",errors="replace",creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
            self.process=proc
            self.verified=False
            self.message="正在向 Cloudflare 申请临时地址…"
            threading.Thread(target=self._remote_worker,args=(proc,),daemon=True).start()
            timer=threading.Timer(65,self._timeout,args=(proc,))
            timer.daemon=True
            timer.start()

    def _timeout(self,proc):
        with self.lock:
            if self.process is proc and not self.public:
                stage=self.message
                self.disable_remote()
                self.message="连接超时。"+stage.rstrip("…。")+"，请重试。"

    def disable_remote(self):
        with self.lock:
            proc,self.process=self.process,None
            self.public=self.message=""
            self.verified=False
            if proc and proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=5)

    def info(self):
        with self.lock:
            return {"lan":self.lan+self.path,"remote":self.public+self.path if self.public else "",
                    "verified":self.verified,"connecting":bool(self.process and not self.public),"message":self.message}

    def stop(self):
        self.disable_remote()
        self.server.shutdown()
        self.server.server_close()


class PhoneHandler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(8)

    def log_message(self,*args):
        pass

    def reply(self,status,body,mime="application/json; charset=utf-8",cookie=None):
        if not isinstance(body,bytes):
            body=json.dumps(body,ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type",mime)
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","no-store")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("X-Frame-Options","DENY")
        if cookie:
            secure="; Secure" if self.headers.get("X-Forwarded-Proto")=="https" else ""
            self.send_header("Set-Cookie",f"qmember={cookie}; Path={self.host.path}; HttpOnly; SameSite=Strict; Max-Age=2592000{secure}")
        self.end_headers()
        self.wfile.write(body)

    def token(self):
        jar=SimpleCookie()
        try:
            jar.load(self.headers.get("Cookie",""))
            token=jar["qmember"].value
            return token if re.fullmatch(r"[A-Za-z0-9_-]{43}",token) else None
        except (KeyError,ValueError):
            return None

    def do_GET(self):
        path=urlsplit(self.path).path
        if path==self.host.path:
            self.reply(200,self.host.page,"text/html; charset=utf-8",None if self.token() else secrets.token_urlsafe(32))
        elif path==self.host.path+"/health":
            self.reply(200,self.host.health.encode(),"text/plain")
        elif path==self.host.path+"/mine" and (token:=self.token()):
            self.reply(200,receipt(self.host.room,hashlib.sha256(token.encode()).hexdigest()))
        elif path==self.host.path+"/demo":
            self.reply(200,self.host.demo)
        elif path==self.host.path+"/results":
            results=participant_results(self.host.room,self.token(),self.host.snapshot)
            if results is None:
                self.reply(404,{})
            else:
                self.reply(200,results)
        else:
            self.reply(404,{"error":"未找到此入口。"})

    def do_POST(self):
        if self.path!=self.host.path+"/mine":
            self.reply(404,{});return
        token=self.token()
        if not token or self.headers.get_content_type()!="application/json":
            self.reply(403,{"error":"请重新扫码并允许浏览器保存本场身份。"});return
        try:
            length=int(self.headers.get("Content-Length","0"))
            if not 0<length<=16000:
                raise ValueError("提交内容过长或为空。")
            data=json.loads(self.rfile.read(length))
            if not isinstance(data,dict):
                raise ValueError("提交格式错误。")
            owner=hashlib.sha256(token.encode()).hexdigest()
            if submit(self.host.room,owner,data.get("old"),data.get("text")):
                self.host.changed()
            self.reply(200,receipt(self.host.room,owner))
        except (ValueError,UnicodeError) as exc:
            self.reply(400,{"error":str(exc)})
