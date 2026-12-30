# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["openvino>=2026.5,<2027", "openvino-genai>=2026.5,<2027", "openvino-tokenizers>=2026.5,<2027", "huggingface_hub>=1.0", "pillow>=12", "numpy>=2"]
# ///
"""Paints the rooms of a building on this computer, for the imagined look of the walk. No graphics card is needed, and nothing is sent anywhere.

    uv run tools/paint_here.py              # the first time it fetches the model: 4.4 GB, into ~/.cache/huggingface
    LOOK_URL=http://127.0.0.1:4117 npm start     # in another window, or put LOOK_URL into .env.local

The model is FLUX.2 [klein] 4B by Black Forest Labs, Apache 2.0, in the smaller form that Intel publishes for OpenVINO. It wants about 9 GB of
free memory. A picture takes three quarters of a minute on four cores of a 2023 server.

It speaks the part of the OpenAI images API that the app uses, so another program that does the same can stand in for it: POST /v1/images/edits
with the form fields image, prompt, size and seed. It answers one request after another, and only to this computer.
"""

import base64, io, json, os, re, sys, threading, time  # noqa: E401
from email.parser import BytesParser
from email.policy import HTTP
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# OpenVINO counts its uses and tells Google Analytics, unless it is asked not to. Here nothing leaves the computer.
os.environ["OPENVINO_TELEMETRY_OPTOUT"] = os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"

MODEL, REVISION = "OpenVINO/FLUX.2-klein-4B-int4-ov", "bbe14e71af1b35e23613fc50cefe669ba90bdb81"
PORT = int(sys.argv[sys.argv.index("--port") + 1]) if "--port" in sys.argv else 4117
STEPS = 4  # what this model was made for
HOLD = 60  # seconds of silence at most, while a picture is painted
one = threading.Lock()  # one picture at a time: two would each take more than twice as long
pipe = None


def load():
    global pipe
    import openvino_genai as genai
    from huggingface_hub import snapshot_download

    if "--model" in sys.argv:
        folder = sys.argv[sys.argv.index("--model") + 1]
    else:
        try:
            folder = snapshot_download(MODEL, revision=REVISION, local_files_only=True)
        except Exception:
            print("Fetching the model, 4.4 GB, once.", flush=True)
            folder = snapshot_download(MODEL, revision=REVISION)
    t = time.time()
    pipe = genai.Image2ImagePipeline(folder, "CPU")
    print(f"The model is ready ({time.time() - t:.0f} s).", flush=True)


def paint(picture: bytes, prompt: str, size: int, seed: int) -> bytes:
    import numpy as np
    import openvino as ov
    from PIL import Image

    given = Image.open(io.BytesIO(picture)).convert("RGB").resize((size, size), Image.LANCZOS)
    out = pipe.generate(prompt, ov.Tensor(np.asarray(given)[None].copy()), width=size, height=size, num_inference_steps=STEPS, guidance_scale=1.0, rng_seed=seed)
    buf = io.BytesIO()
    Image.fromarray(np.array(out.data)[0]).save(buf, "PNG")
    return buf.getvalue()


def form(kind: str, body: bytes) -> dict[str, bytes]:
    m = BytesParser(policy=HTTP).parsebytes(b"Content-Type: " + kind.encode() + b"\r\n\r\n" + body)
    return {p.get_param("name", header="content-disposition"): p.get_payload(decode=True) for p in m.iter_parts()} if m.is_multipart() else {}


class Painter(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    begun = False

    def answer(self, status: int, what: dict):
        body = json.dumps(what).encode()
        if self.begun:  # the line is held open: what is left to send is the answer itself, an error too
            self.wfile.write(body)
            return
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def hold(self, done: threading.Event):
        """Sends a space now and then while a picture takes long: who asks may give up when nothing comes for five minutes, and JSON may begin with spaces."""
        while not done.wait(HOLD):
            try:
                if not self.begun:
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Connection", "close")
                    self.end_headers()
                    self.begun = True
                self.wfile.write(b" ")
            except OSError:
                return  # whoever asked has gone

    def do_GET(self):  # noqa: N802
        self.answer(200, {"data": [{"id": "flux-2-klein-4b", "object": "model"}], "ready": pipe is not None})

    def do_POST(self):  # noqa: N802
        size = int(self.headers.get("Content-Length") or 0)
        if self.headers.get("Origin") or not re.match(r"^(127\.0\.0\.1|localhost)(:\d+)?$", self.headers.get("Host", "")):
            self.close_connection = True
            return self.answer(403, {"error": {"message": "Only a program on this computer may ask, and no web page."}})
        if self.path != "/v1/images/edits" or not 0 < size < 40_000_000:
            self.close_connection = True
            return self.answer(404, {"error": {"message": "Only POST /v1/images/edits, with a picture, is known here."}})
        f = form(self.headers.get("Content-Type", ""), self.rfile.read(size))
        picture = f.get("image") or f.get("image[]")
        if not picture or not f.get("prompt"):
            return self.answer(400, {"error": {"message": "It needs an image and a prompt."}})
        if pipe is None:
            return self.answer(503, {"error": {"message": "The model is still being loaded. Try again in a moment."}})
        done = threading.Event()
        waiting = threading.Thread(target=self.hold, args=(done,), daemon=True)
        waiting.start()

        def tell(status: int, what: dict):
            done.set()
            waiting.join()
            self.answer(status, what)

        try:
            across = max(256, min(1024, int(f.get("size", b"512x512").split(b"x")[0]) // 16 * 16))
            with one:
                t = time.time()
                made = paint(picture, f["prompt"].decode(), across, int(f.get("seed", b"7")))
            print(f"A picture of {across} x {across} in {time.time() - t:.0f} s", flush=True)
            tell(200, {"created": int(time.time()), "output_format": "png", "data": [{"b64_json": base64.b64encode(made).decode()}]})
        except BrokenPipeError:
            pass  # whoever asked has gone
        except Exception as e:  # noqa: BLE001
            tell(500, {"error": {"message": f"{type(e).__name__}: {e}"[:300]}})

    def log_message(self, *_):
        pass


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Painter)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print(f"Painting at http://127.0.0.1:{PORT}. Stop it with Ctrl+C.", flush=True)
    load()
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        pass
