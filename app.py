"""Local desktop window for the assembly. All analysis and storage stay in quantum.py."""
import base64
import secrets
from html import escape
import threading
import time
from tkinter import messagebox

import quantum as q
import poll_host as ph


DEMO_ID = "demo"


class Assembly:
    def __init__(self, demo_only=False):
        self._lock = threading.RLock()
        self._busy = False
        self._error = ""
        self._demo=None
        self._room=None
        if not demo_only:
            ph.initialize()
            self._room=ph.latest()
        self._host=None
        self._timer=None
        self._shutdown=False
        self._published=None
        if self._room and not self._room["closed"]:
            self._listen()

    def _listen(self):
        self._host=self._phone_server(self._room["id"])

    def _phone_server(self,room_id):
        return ph.PhoneServer(room_id,lambda: self._received(room_id),self.snapshot)

    def _received(self,room_id):
        with self._lock:
            if not self._room or self._room["id"] != room_id:
                return
            if not self._shutdown and not self._busy and not self._timer:
                self._timer=threading.Timer(4,self._batch,args=(room_id,))
                self._timer.daemon=True
                self._timer.start()

    def _batch(self,room_id):
        with self._lock:
            if not self._room or self._room["id"] != room_id:
                return
            self._timer=None
            if not self._shutdown:
                self._start()

    def _rows(self):
        return ph.speeches(self._room["id"]) if self._room else q.speeches()

    def _topic(self):
        return self._room["topic"] if self._room else None

    def snapshot(self):
        with self._lock:
            rows = self._rows()
            result=q.cached(rows,self._topic())
            shown=None
            if self._room:
                if result:
                    self._published=(rows,result)
                elif self._published:
                    shown,result=self._published
            return {"rows":rows,"shownRows":shown,"result":result,"busy":self._busy or bool(self._timer),
                    "error":self._error,"room":self._room,"hasInvite":self._host is not None,
                    "demo":not self._room,"topic":self._topic() or q.TOPIC}

    def meetings(self):
        return ph.meeting_list()+[{"id":DEMO_ID,"topic":"团建活动演示","demo":True,
                                   "closed":True,"count":len(q.speeches())}]

    def _demo_session(self):
        if self._room is None:
            return self
        if self._demo is None:
            self._demo=Assembly(demo_only=True)
        return self._demo

    def meeting_snapshot(self, room_id):
        with self._lock:
            if room_id == DEMO_ID:
                demo=self._demo_session()
                state=demo.snapshot()
                if not state["result"] and not state["busy"] and not state["error"]:
                    return demo.analyze()
                return state
            if self._room and room_id == self._room["id"]:
                return self.snapshot()
            with q.database() as con:
                record=con.execute("SELECT topic FROM poll WHERE id=? AND closed=1",(room_id,)).fetchone()
            if not record:
                return {"problem":"未找到这场会议，请重新打开会议列表。"}
            topic=record[0]
            rows=ph.speeches(room_id)
            result=q.cached(rows,topic)
            return {"room":{"id":room_id,"topic":topic,"closed":True}, "archive":True,
                    "rows":rows,"result":result,"busy":False,"shownRows":None,
                    "error":"本场未保存归纳结果，可在发言档案中查看原话。" if rows and not result else ""}

    def start_room(self,topic,replace_room=None):
        with self._lock:
            if self._busy or self._timer:
                return {"problem":"请等待本轮归纳结束。"}
            room_id=secrets.token_urlsafe(18)
            try:
                host=self._phone_server(room_id)
            except OSError as exc:
                return {"problem":"无法开启参与入口："+str(exc)}
            try:
                room=ph.create(topic,replace_room,room_id)
            except Exception as exc:
                host.stop()
                return {"problem":str(exc)}
            if self._host:
                self._host.stop()
            self._room=room
            self._published=None
            self._error=""
            self._host=host
            return self.snapshot()

    def end_room(self,room_id):
        with self._lock:
            if not self._room or self._room["id"] != room_id:
                return {"problem":"这场会议已不在进行中，请刷新会议列表。"}
            with q.database() as con:
                con.execute("UPDATE poll SET closed=1 WHERE id=?",(room_id,))
            self._room["closed"]=True
            return self.snapshot()

    def delete_room(self,room_id):
        with self._lock:
            if room_id == DEMO_ID:
                return {"problem":"团建活动演示是内置样本。"}
            ph.delete(room_id)
            if self._room and self._room["id"] == room_id:
                if self._timer:
                    self._timer.cancel()
                    self._timer=None
                if self._host:
                    self._host.stop()
                    self._host=None
                self._room=ph.latest()
                self._published=None
                self._error=""
                self._busy=False
                if self._room and not self._room["closed"]:
                    self._listen()
            return self.snapshot()

    def connection(self,action="status"):
        with self._lock:
            if not self._host:
                return {}
            if action=="remote" and not self._room["closed"]:
                try:
                    self._host.enable_remote()
                except (ValueError,OSError) as exc:
                    return {"problem":str(exc)}
            elif action=="local":
                self._host.disable_remote()
            return self._host.info()

    def qr(self,url):
        info=self.connection()
        if url and url in (info.get("lan"),info.get("remote")):
            return ph.qr_data(url)

    def _stop(self):
        with self._lock:
            self._shutdown=True
            if self._timer:
                self._timer.cancel()
            host=self._host
            if self._demo:
                self._demo._stop()
        if host:
            host.stop()

    def _start(self):
        if self._busy or not self._rows():
            return
        self._busy = True
        self._error = ""
        threading.Thread(target=self._work, args=(self._room,), daemon=True).start()

    def _work(self,room):
        while True:
            with self._lock:
                if self._room is not room:
                    return
                rows = self._rows()
                topic=self._topic()
            error = ""
            try:
                result=q.analyze(rows,topic,room["id"] if room else None)
            except Exception as exc:
                error = str(exc)
            with self._lock:
                if self._room is not room:
                    return
                if topic and not error:
                    self._published=(rows,result)
                latest = self._rows()
                again=not self._shutdown and latest!=rows and q.cached(latest,topic) is None
                if not again:
                    self._busy=False
                    self._error=error if latest==rows else ""
                    return
            time.sleep(2)

    def analyze(self,room_id=None):
        with self._lock:
            if room_id == DEMO_ID and self._room:
                return self._demo_session().analyze()
            self._start()
            return self.snapshot()

    def revise(self, person, old, new, room_id=None):
        with self._lock:
            if room_id == DEMO_ID and self._room:
                return self._demo_session().revise(person,old,new)
            if self._room:
                return {"problem":"真实发言由成员在自己的手机上修改。"}
            try:
                q.revise(int(person), old, new)
            except (TypeError, ValueError) as exc:
                return {"problem": str(exc)}
            if q.cached(q.speeches()) is None:
                self._start()
            return self.snapshot()


def main():
    import sys
    if sys.platform == "win32":
        from ctypes import c_void_p, windll
        set_dpi_context = getattr(windll.user32, "SetProcessDpiAwarenessContext", None)
        if set_dpi_context:
            set_dpi_context(c_void_p(-4))  # PER_MONITOR_AWARE_V2, before the first window.
    import webview

    q.initialize()
    api = Assembly()
    initial=api.snapshot()
    if initial["rows"] and not initial["result"]:
        api.analyze()
    assets = q.ROOT / "ui"
    html = (assets / "index.html").read_text(encoding="utf-8")
    logo = base64.b64encode((q.ROOT / "logo.png").read_bytes()).decode("ascii")
    html = html.replace("{{LOGO_PNG}}", "data:image/png;base64," + logo)
    html = html.replace("{{POLL_TOPIC}}", escape(q.TOPIC))
    html = html.replace("/*APP_CSS*/", (assets / "app.css").read_text(encoding="utf-8"))
    html = html.replace("/*GLASS_JS*/", (assets / "glass.js").read_text(encoding="utf-8"))
    html = html.replace("/*BUBBLES_JS*/", (assets / "bubbles.js").read_text(encoding="utf-8"))
    html = html.replace("/*APP_JS*/", (assets / "app.js").read_text(encoding="utf-8"))
    webview.create_window("大量子", html=html, js_api=api,
                          width=1280, height=850, min_size=(700, 530),
                          background_color="#fafbfc", text_select=True)
    try:
        webview.start(gui="edgechromium", icon=str(assets / "logo.ico"))
    finally:
        api._stop()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        messagebox.showerror("大量子启动失败", str(exc))
