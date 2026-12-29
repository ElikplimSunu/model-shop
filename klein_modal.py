"""FLUX.2 [klein] 4B on Modal: paints the rooms of a building for the imagined look of the walk, behind the same API key as the 3D models.

Black Forest Labs' small image editing model, Apache 2.0 (open for commercial use), 4 steps. The same model as tools/paint_here.py runs on
an ordinary computer in three quarters of a minute a picture; here it takes a few seconds, and the pictures are twice as wide. It speaks the
images part of OpenAI's API, as that one does, so the app does not know the difference.

One-off setup (CPU only, cheap):
    modal run klein_modal.py::check_imports    # builds the image and looks whether everything loads
    modal run klein_modal.py::download         # caches the weights (about 16 GB) in the klein-weights volume
Test on the GPU (one picture):
    modal run klein_modal.py --picture room.png --prompt "Turn this plain 3D render into a realistic photograph of the same room."
Deploy the endpoint, then put its address into .env.local as LOOK_URL and the API key as LOOK_KEY:
    modal deploy klein_modal.py

Credit guards: one GPU container at most, it shuts down after 30 s idle, every picture is capped at 3 min, and a CPU function checks the
API key and the request before the GPU is ever started.
"""

from __future__ import annotations

import os

import modal

VOL = "/vol"
MODEL_DIR = f"{VOL}/FLUX.2-klein-4B"

app = modal.App("klein")
vol = modal.Volume.from_name("klein-weights", create_if_missing=True)
secret = modal.Secret.from_name("trellis-3d")  # API_KEY, shared with the 3D endpoints

# Flux2KleinPipeline is in diffusers from 0.37; 0.42.1 is what zimage_modal.py runs on.
image = modal.Image.debian_slim(python_version="3.11").pip_install(
    "torch==2.6.0", "diffusers==0.42.1", "transformers==5.21.1", "accelerate==1.12.0",
    "safetensors", "pillow==12.0.0", "huggingface_hub",
).env({"HF_HUB_DISABLE_PROGRESS_BARS": "1", "HF_HUB_DISABLE_TELEMETRY": "1"})


@app.function(image=image, timeout=600)
def check_imports():
    from diffusers import Flux2KleinPipeline

    print("loads:", Flux2KleinPipeline.__name__)


@app.function(image=image, volumes={VOL: vol}, timeout=3600)
def download():
    from huggingface_hub import snapshot_download

    try:  # ungated; the same weights in one file, and the sample pictures, are not needed
        snapshot_download("black-forest-labs/FLUX.2-klein-4B", revision="e7b7dc27f91deacad38e78976d1f2b499d76a294", local_dir=MODEL_DIR, ignore_patterns=["*.jpg", "*.png", "flux-2-klein*.safetensors"])
        print("weights cached")
    finally:
        vol.commit()


@app.cls(image=image, gpu="A10", volumes={VOL: vol}, timeout=180, scaledown_window=30, max_containers=1)
class Klein:
    @modal.enter()
    def load(self):
        import time
        import torch
        from diffusers import Flux2KleinPipeline

        t = time.time()
        self.pipe = Flux2KleinPipeline.from_pretrained(MODEL_DIR, torch_dtype=torch.bfloat16).to("cuda")
        print(f"model loaded in {time.time() - t:.0f}s")

    @modal.method()
    def paint(self, picture: bytes, prompt: str, size: int, seed: int) -> bytes:
        import io, time  # noqa: E401
        import torch
        from PIL import Image

        t = time.time()
        given = Image.open(io.BytesIO(picture)).convert("RGB").resize((size, size), Image.LANCZOS)
        # Settings from the model card: 4 steps, no guidance.
        made = self.pipe(image=given, prompt=prompt, height=size, width=size, num_inference_steps=4, guidance_scale=1.0,
                         generator=torch.Generator("cuda").manual_seed(seed)).images[0]
        buf = io.BytesIO()
        made.save(buf, "PNG")
        print(f"picture in {time.time() - t:.1f}s, peak VRAM {torch.cuda.max_memory_allocated() / 2**30:.1f} GiB")
        return buf.getvalue()


web_image = modal.Image.debian_slim().pip_install("fastapi[standard]", "pillow==12.0.0")
with web_image.imports():
    from fastapi import FastAPI, Request
    from fastapi.responses import JSONResponse
    from PIL import Image


def asked(form: dict) -> tuple[str, int, int] | str:
    """The prompt, how many points across and the seed of a request, or what is wrong with it."""
    prompt = str(form.get("prompt") or "").strip()
    if not prompt or len(prompt) > 3000:
        return "Send a prompt of 1 to 3000 characters."
    try:
        across, seed = int(str(form.get("size") or "1024x1024").split("x")[0]), int(str(form.get("seed") or "7"))
    except ValueError:
        return "size is written like 1024x1024, and seed is a whole number."
    return prompt, max(256, min(1024, across // 16 * 16)), seed % 2**31


def api_of(paint, key: str):
    """The web side of it: who may ask, and for what. `paint` starts the GPU."""
    import base64, hmac, io, time  # noqa: E401

    api = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    def no(status: int, why: str):
        return JSONResponse({"error": {"message": why}}, status)

    @api.post("/v1/images/edits")
    async def edits(request: Request):
        sent = request.headers.get("authorization", "")
        if not hmac.compare_digest(sent.encode(), f"Bearer {key}".encode()):
            return no(401, "Invalid API key")  # checked on CPU, so a bad request never starts the GPU
        if int(request.headers.get("content-length") or 0) > 20_000_000:
            return no(413, "The picture is too large.")
        form = await request.form()
        what, picture = asked(form), form.get("image")
        if isinstance(what, str):
            return no(400, what)
        try:
            data = await picture.read()
            Image.open(io.BytesIO(data)).verify()
        except Exception:  # noqa: BLE001
            return no(400, "Send the picture as image, a PNG, JPEG or WebP.")
        made = await paint(data, *what)
        return {"created": int(time.time()), "output_format": "png", "data": [{"b64_json": base64.b64encode(made).decode()}]}

    return api


@app.function(image=web_image, secrets=[secret], timeout=300)
@modal.asgi_app()
def web():
    """POST /v1/images/edits with the form fields image, prompt, size and seed, and `Authorization: Bearer <API_KEY>`."""
    return api_of(Klein().paint.remote.aio, os.environ["API_KEY"])


@app.local_entrypoint()
def main(picture: str, prompt: str, out: str = "demo/pictures/klein.png", seed: int = 7, size: int = 1024):
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    with open(picture, "rb") as f:
        made = Klein().paint.remote(f.read(), prompt, size, seed)
    with open(out, "wb") as f:
        f.write(made)
    print(f"saved {out} ({len(made) / 1024:.0f} KB)")
