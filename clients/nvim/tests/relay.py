"""A stand-in chat relay: /stream sends what it is told, /send records and answers. Port is argv[1]."""
import json, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

lock, frames, start = threading.Condition(), [], 100
streams = []      # one for each /stream that has said where it is: /streams says how many


class Relay(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def do_GET(self):
        if self.path == "/streams":
            self.send_response(200)
            self.end_headers()
            self.wfile.write(str(len(streams)).encode())
            return
        after = int(self.path.partition("after=")[2] or start + len(frames))
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        self.wfile.write(f": connected\n\nid: {after}\nevent: at\ndata: {after}\n\n".encode())
        streams.append(after)
        while True:
            with lock:
                lock.wait_for(lambda: start + len(frames) > after, timeout=5)
                new = frames[after - start:]
            for text in new:
                after += 1
                self.wfile.write(f"id: {after}\ndata: {json.dumps({'text': text, 'ts': ''})}\n\n".encode())
            self.wfile.write(b": ka\n\n")
            self.wfile.flush()

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        with lock:
            frames.append("heard: " + body["text"] + ("|" + body["quote"] if body.get("quote") else ""))
            lock.notify_all()
        self.send_response(204)
        self.end_headers()


ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Relay).serve_forever()
