#!/usr/bin/env python3
"""
ClipForge AI Animation Studio Engine.
Prompt / Reference Image / Multi-Scene Storyboard -> Stylized animated MP4
with 10 animation styles, 9 directed camera moves, neural & offline voiceover
narrators (with real word timestamps & audio-driven lip-sync), procedural native
soundtrack with sidechain ducking, burned-in animated captions, up to 4K upscale
and 60fps boost, plus optional BYOK cloud AI video/keyframe backends.
"""
import asyncio
import base64
import concurrent.futures
import hashlib
import json
import math
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import wave

import clipforge_engine as eng

_NO_WINDOW = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0

# --------------------------------------------------------------------------- #
# Catalogs: Animation Styles, Engines, Aspect Ratios, Cameras, Voices, Audio
# --------------------------------------------------------------------------- #
ANIMATION_STYLES = [
    {
        "id": "3d",
        "name": "3D CGI Cinema",
        "badge": "Pixar-like",
        "accent": "#f59e0b",
        "grad": "linear-gradient(135deg,#1e1b4b,#7c2d12,#f59e0b)",
        "desc": "Warm volumetric lighting, soft depth-of-field bokeh, smooth CGI shading.",
        "default_fps": 30,
    },
    {
        "id": "anime",
        "name": "Anime Studio",
        "badge": "Sakuga",
        "accent": "#ec4899",
        "grad": "linear-gradient(135deg,#1e1b4b,#be185d,#38bdf8)",
        "desc": "Bold ink linework, vibrant cel shading, dramatic speed lines & bloom.",
        "default_fps": 24,
    },
    {
        "id": "2d",
        "name": "2D Hand-Drawn",
        "badge": "Classic",
        "accent": "#10b981",
        "grad": "linear-gradient(135deg,#064e3b,#0f766e,#34d399)",
        "desc": "Traditional cel-shaded contours, warm storybook paper texture & parallax.",
        "default_fps": 24,
    },
    {
        "id": "cartoon",
        "name": "Classic Cartoon",
        "badge": "Playful",
        "accent": "#facc15",
        "grad": "linear-gradient(135deg,#1d4ed8,#0284c7,#facc15)",
        "desc": "Squash-and-stretch bounce, thick playful outlines, bright comic colors.",
        "default_fps": 24,
    },
    {
        "id": "claymation",
        "name": "Claymation",
        "badge": "Stop-Mo",
        "accent": "#fb923c",
        "grad": "linear-gradient(135deg,#431407,#9a3412,#fdba74)",
        "desc": "Tactile handcrafted clay texture with authentic 12 fps stop-motion feel.",
        "default_fps": 12,
    },
    {
        "id": "motion",
        "name": "Motion Graphics",
        "badge": "Brand / Ad",
        "accent": "#38bdf8",
        "grad": "linear-gradient(135deg,#0f172a,#0369a1,#22d3ee)",
        "desc": "Sleek geometric layers, animated kinetic bars & bold explainer titles.",
        "default_fps": 30,
    },
    {
        "id": "pixel",
        "name": "Pixel Art Retro",
        "badge": "16-Bit",
        "accent": "#a855f7",
        "grad": "linear-gradient(135deg,#2e1065,#6d28d9,#e879f9)",
        "desc": "Crisp nearest-neighbor arcade pixel grid, quantized palette & subtle CRT.",
        "default_fps": 24,
    },
    {
        "id": "cyberpunk",
        "name": "Neon Cyberpunk",
        "badge": "Sci-Fi",
        "accent": "#22d3ee",
        "grad": "linear-gradient(135deg,#090d16,#701a75,#06b6d4)",
        "desc": "Synthwave perspective grid, neon magenta/cyan bloom & glowing rain.",
        "default_fps": 30,
    },
    {
        "id": "watercolor",
        "name": "Watercolor Book",
        "badge": "Dreamy",
        "accent": "#f472b6",
        "grad": "linear-gradient(135deg,#312e81,#831843,#fbcfe8)",
        "desc": "Soft layered washes, drifting fireflies & petals on textured canvas.",
        "default_fps": 24,
    },
    {
        "id": "logo",
        "name": "Logo Ident / Sting",
        "badge": "Intro",
        "accent": "#34d399",
        "grad": "linear-gradient(135deg,#09090b,#065f46,#10b981)",
        "desc": "Animates your uploaded logo or Brand Kit mark with glow sweep & impact.",
        "default_fps": 30,
    },
]
ANIMATION_STYLE_IDS = {s["id"] for s in ANIMATION_STYLES}

ANIMATION_MODELS = [
    {
        "id": "forge-ultra",
        "name": "ClipForge Ultra (Local Instant)",
        "provider": "local",
        "profile": "ultra",
        "badge": "FREE | NO KEY | OFFLINE",
        "desc": "Fastest built-in procedural & image-to-animation engine. 100% offline, zero API key, unlimited renders.",
        "requires_key": None,
        "max_sec": 60,
    },
    {
        "id": "ai-keyframe-free",
        "name": "AI Cinema Keyframe (Free Public)",
        "provider": "pollinations",
        "profile": "cinema",
        "badge": "FREE | NO KEY",
        "desc": "Generates real AI artwork frames via free keyless public endpoint, then animates camera, parallax, particles & voiceover locally. Auto-falls back offline.",
        "requires_key": None,
        "max_sec": 60,
    },
    {
        "id": "forge-cinema",
        "name": "Cinema Director 2.5D (Local Parallax)",
        "provider": "local",
        "profile": "cinema",
        "badge": "FREE | NO KEY | OFFLINE",
        "desc": "Multi-plane 2.5D depth parallax, warm volumetric bloom, anamorphic light flare & foreground bokeh. Zero API key.",
        "requires_key": None,
        "max_sec": 60,
    },
    {
        "id": "forge-sakuga",
        "name": "Anime Sakuga Pro (Local Cel)",
        "provider": "local",
        "profile": "sakuga",
        "badge": "FREE | NO KEY | OFFLINE",
        "desc": "High-contrast anime cel shading, bold ink contours, dynamic speed lines & dramatic sky glow. Zero API key.",
        "requires_key": None,
        "max_sec": 60,
    },
    {
        "id": "forge-cartoon",
        "name": "Cartoon Bounce (Local Expressive)",
        "provider": "local",
        "profile": "cartoon",
        "badge": "FREE | NO KEY | OFFLINE",
        "desc": "Playful exaggerated squash-and-stretch timing, bold comic outlines & vibrant saturated colors. Zero API key.",
        "requires_key": None,
        "max_sec": 60,
    },
    {
        "id": "forge-stopmo",
        "name": "Stop-Mo Craft (Local Claymation)",
        "provider": "local",
        "profile": "stopmo",
        "badge": "FREE | NO KEY | OFFLINE",
        "desc": "Authentic stepped stop-motion cadence with cached handcrafted clay grain & warm studio rim light. Zero API key.",
        "requires_key": None,
        "max_sec": 60,
    },
    {
        "id": "forge-kinetic",
        "name": "Kinetic Studio (Local Brand / Ad)",
        "provider": "local",
        "profile": "kinetic",
        "badge": "FREE | NO KEY | OFFLINE",
        "desc": "Sleek editorial motion graphics, audio-reactive equalizer rings & bold animated headlines. Zero API key.",
        "requires_key": None,
        "max_sec": 60,
    },
    {
        "id": "local-sd",
        "name": "Local Stable Diffusion WebUI",
        "provider": "local-sd",
        "profile": "cinema",
        "badge": "FREE | LOCAL GPU",
        "desc": "Uses your own local Automatic1111/Forge WebUI (127.0.0.1:7860) if running - zero API key. Auto-falls back to Cinema Director if off.",
        "requires_key": None,
        "max_sec": 60,
    },
]
ANIMATION_MODEL_MAP = {m["id"]: m for m in ANIMATION_MODELS}

# Backward-compatible optional cloud IDs: used only if the user explicitly saved a key,
# otherwise automatically routed to free keyless engines with zero blocking errors.
_OPTIONAL_CLOUD_MODELS = {
    "openai-cinema": {"id": "openai-cinema", "name": "OpenAI Keyframe + Cinema", "provider": "openai", "requires_key": "openai"},
    "fal-kling": {"id": "fal-kling", "name": "Kling 3.0", "provider": "fal", "requires_key": "fal",
                  "fal_endpoint": "fal-ai/kling-video/v2.1/standard/text-to-video",
                  "fal_i2v_endpoint": "fal-ai/kling-video/v2.1/standard/image-to-video"},
    "fal-seedance": {"id": "fal-seedance", "name": "Seedance 2.5", "provider": "fal", "requires_key": "fal",
                     "fal_endpoint": "fal-ai/bytedance/seedance/v1/pro/text-to-video",
                     "fal_i2v_endpoint": "fal-ai/bytedance/seedance/v1/pro/image-to-video"},
    "fal-veo": {"id": "fal-veo", "name": "Veo 3.1", "provider": "fal", "requires_key": "fal",
                "fal_endpoint": "fal-ai/veo3",
                "fal_i2v_endpoint": "fal-ai/veo3/image-to-video"},
    "fal-wan": {"id": "fal-wan", "name": "Wan 2.7", "provider": "fal", "requires_key": "fal",
                "fal_endpoint": "fal-ai/wan-25-preview/text-to-video",
                "fal_i2v_endpoint": "fal-ai/wan-25-preview/image-to-video"},
    "fal-minimax": {"id": "fal-minimax", "name": "Minimax Hailuo", "provider": "fal", "requires_key": "fal",
                    "fal_endpoint": "fal-ai/minimax/hailuo-02/standard/text-to-video",
                    "fal_i2v_endpoint": "fal-ai/minimax/hailuo-02/standard/image-to-video"},
}

ANIM_ASPECTS = {
    "9:16": {"label": "9:16 Vertical", "ratio": (9, 16)},
    "16:9": {"label": "16:9 Widescreen", "ratio": (16, 9)},
    "3:4":  {"label": "3:4 Portrait", "ratio": (3, 4)},
    "4:3":  {"label": "4:3 Classic", "ratio": (4, 3)},
    "1:1":  {"label": "1:1 Square", "ratio": (1, 1)},
    "21:9": {"label": "21:9 Cinema", "ratio": (21, 9)},
}

ANIM_RESOLUTIONS = {
    "720p":  {"label": "720p Fast", "short": 720, "max_long": 1280},
    "1080p": {"label": "1080p Full HD", "short": 1080, "max_long": 1920},
    "2k":    {"label": "2K QHD Upscale", "short": 1440, "max_long": 2560},
    "4k":    {"label": "4K Ultra HD Upscale", "short": 2160, "max_long": 3840},
}

CAMERA_MOTIONS = [
    ("auto", "Auto (Smart)"),
    ("push-in", "Dolly Push-In"),
    ("pull-out", "Dolly Pull-Out"),
    ("pan-right", "Pan Left -> Right"),
    ("pan-left", "Pan Right -> Left"),
    ("orbit", "Dynamic Float / Orbit"),
    ("tilt-up", "Hero Tilt Up"),
    ("zoom-punch", "Whip Zoom Punch"),
    ("handheld", "Organic Handheld"),
    ("static", "Locked Tripod"),
]
CAMERA_MOTION_IDS = {k for k, _ in CAMERA_MOTIONS}

SCENE_TRANSITIONS = [
    ("crossfade", "Smooth Crossfade"),
    ("flash", "Bright Flash Cut"),
    ("zoom", "Whip Zoom"),
    ("wipe", "Cinema Wipe"),
    ("cut", "Hard Cut"),
]
SCENE_TRANSITION_IDS = {k for k, _ in SCENE_TRANSITIONS}

SOUNDTRACK_MODES = [
    ("cozy", "Cozy Warm Pad"),
    ("cinematic", "Cinematic Drone"),
    ("lofi", "Lo-Fi Chill Beat"),
    ("upbeat", "Upbeat Synth Pulse"),
    ("cyber", "Cyberpunk Sub Bass"),
    ("nature", "Soft Ambient Breeze"),
    ("none", "No Background Music"),
]
SOUNDTRACK_IDS = {k for k, _ in SOUNDTRACK_MODES}

# Expressive neural voiceover narrators (edge-tts free voices + SAPI gender hint for offline fallback)
NARRATOR_VOICES = [
    {"id": "none", "name": "No Voiceover (Silent / Music)", "lang": "none", "gender": "neutral", "tag": "Off", "edge": ""},
    {"id": "en-US-AriaNeural", "name": "Aria - Warm Storyteller", "lang": "en-US", "gender": "female", "tag": "Story | US", "edge": "en-US-AriaNeural"},
    {"id": "en-US-GuyNeural", "name": "Guy - Energetic Creator", "lang": "en-US", "gender": "male", "tag": "Viral | US", "edge": "en-US-GuyNeural"},
    {"id": "en-US-ChristopherNeural", "name": "Christopher - Deep Trailer", "lang": "en-US", "gender": "male", "tag": "Cinema | US", "edge": "en-US-ChristopherNeural"},
    {"id": "en-US-JennyNeural", "name": "Jenny - Friendly Explainer", "lang": "en-US", "gender": "female", "tag": "Ad / Edu | US", "edge": "en-US-JennyNeural"},
    {"id": "en-US-AndrewNeural", "name": "Andrew - Podcast Authority", "lang": "en-US", "gender": "male", "tag": "Smooth | US", "edge": "en-US-AndrewNeural"},
    {"id": "en-US-EmmaNeural", "name": "Emma - Bright & Conversational", "lang": "en-US", "gender": "female", "tag": "Social | US", "edge": "en-US-EmmaNeural"},
    {"id": "en-US-BrianNeural", "name": "Brian - Documentary Calm", "lang": "en-US", "gender": "male", "tag": "Docu | US", "edge": "en-US-BrianNeural"},
    {"id": "en-US-SteffanNeural", "name": "Steffan - Crisp Tech Host", "lang": "en-US", "gender": "male", "tag": "Tech | US", "edge": "en-US-SteffanNeural"},
    {"id": "en-GB-SoniaNeural", "name": "Sonia - British Elegance", "lang": "en-GB", "gender": "female", "tag": "Story | UK", "edge": "en-GB-SoniaNeural"},
    {"id": "en-GB-RyanNeural", "name": "Ryan - British Documentary", "lang": "en-GB", "gender": "male", "tag": "Docu | UK", "edge": "en-GB-RyanNeural"},
    {"id": "en-AU-NatashaNeural", "name": "Natasha - Upbeat Aussie", "lang": "en-AU", "gender": "female", "tag": "Bright | AU", "edge": "en-AU-NatashaNeural"},
    {"id": "es-MX-DaliaNeural", "name": "Dalia - Spanish Narrator", "lang": "es-MX", "gender": "female", "tag": "ES", "edge": "es-MX-DaliaNeural"},
    {"id": "fr-FR-DeniseNeural", "name": "Denise - French Narrator", "lang": "fr-FR", "gender": "female", "tag": "FR", "edge": "fr-FR-DeniseNeural"},
    {"id": "de-DE-KatjaNeural", "name": "Katja - German Narrator", "lang": "de-DE", "gender": "female", "tag": "DE", "edge": "de-DE-KatjaNeural"},
    {"id": "ja-JP-NanamiNeural", "name": "Nanami - Japanese Anime", "lang": "ja-JP", "gender": "female", "tag": "JA", "edge": "ja-JP-NanamiNeural"},
    {"id": "ko-KR-SunHiNeural", "name": "SunHi - Korean Narrator", "lang": "ko-KR", "gender": "female", "tag": "KO", "edge": "ko-KR-SunHiNeural"},
    {"id": "pt-BR-FranciscaNeural", "name": "Francisca - Portuguese", "lang": "pt-BR", "gender": "female", "tag": "PT", "edge": "pt-BR-FranciscaNeural"},
    {"id": "hi-IN-SwaraNeural", "name": "Swara - Hindi Narrator", "lang": "hi-IN", "gender": "female", "tag": "HI", "edge": "hi-IN-SwaraNeural"},
]
NARRATOR_MAP = {v["id"]: v for v in NARRATOR_VOICES}

COMMUNITY_PRESETS = [
    {
        "id": "hedgehog-garden",
        "title": "Hedgehog in Sunny Garden",
        "style": "3d",
        "aspect": "3:4",
        "duration": 8,
        "camera": "push-in",
        "soundtrack": "cozy",
        "voice": "en-US-AriaNeural",
        "grad": "linear-gradient(135deg,#065f46,#eab308,#f472b6)",
        "prompt": "A cute 3D animated hedgehog in a straw hat watering a big pink flower bud in a sunny garden. Sparkly pollen floats through warm golden sun rays as the flower blooms bright pink.",
        "narration": "Every big bloom starts with one tiny act of patience. Even when the garden surprises you with a puff of magic pollen.",
    },
    {
        "id": "cozy-robot",
        "title": "Tiny Robot & Glowing Flower",
        "style": "3d",
        "aspect": "3:4",
        "duration": 8,
        "camera": "orbit",
        "soundtrack": "cinematic",
        "voice": "en-US-ChristopherNeural",
        "grad": "linear-gradient(135deg,#0f172a,#334155,#f43f5e)",
        "prompt": "A tiny round robot finds a wilted flower in a dusty twilight ruin and gently warms it with its glowing chest light. The flower blooms bright pink as warm embers rise.",
        "narration": "In the quietest corners of a forgotten world, a single spark of warmth is enough to bring life back.",
    },
    {
        "id": "octopus-painter",
        "title": "Underwater Octopus Painter",
        "style": "cartoon",
        "aspect": "9:16",
        "duration": 8,
        "camera": "pan-right",
        "soundtrack": "upbeat",
        "voice": "en-US-JennyNeural",
        "grad": "linear-gradient(135deg,#0c4a6e,#06b6d4,#f472b6)",
        "prompt": "A cute baby octopus painting a glowing rainbow on coral underwater, surrounded by rising bubbles and sunbeams shining down through a colorful ocean reef.",
        "narration": "Who said you need a studio to make a masterpiece? Down beneath the waves, imagination has eight arms!",
    },
    {
        "id": "anime-rooftop",
        "title": "Sakuga Sunset Rooftop",
        "style": "anime",
        "aspect": "16:9",
        "duration": 8,
        "camera": "zoom-punch",
        "soundtrack": "cinematic",
        "voice": "en-US-GuyNeural",
        "grad": "linear-gradient(135deg,#1e1b4b,#be185d,#fb923c)",
        "prompt": "An anime hero standing high above a glowing twilight city skyline at sunset, energy sparks and wind streaks swirling with dramatic clouds and speed lines.",
        "narration": "Everyone laughed when he started from zero. Tonight, the entire city looks up to watch the comeback.",
    },
    {
        "id": "cyber-rain",
        "title": "Cyberpunk Neon Skyline",
        "style": "cyberpunk",
        "aspect": "9:16",
        "duration": 10,
        "camera": "tilt-up",
        "soundtrack": "cyber",
        "voice": "en-US-SteffanNeural",
        "grad": "linear-gradient(135deg,#090d16,#701a75,#22d3ee)",
        "prompt": "Neon cyberpunk city night with glowing magenta and cyan skyscrapers, synthwave horizon grid, falling glowing rain streaks and floating holographic spheres.",
        "narration": "In twenty twenty six, one creator with a laptop can animate an entire studio film right from their desk.",
    },
    {
        "id": "brand-explainer",
        "title": "Kinetic Growth Explainer",
        "style": "motion",
        "aspect": "9:16",
        "duration": 8,
        "camera": "push-in",
        "soundtrack": "lofi",
        "voice": "en-US-AndrewNeural",
        "grad": "linear-gradient(135deg,#09090b,#065f46,#38bdf8)",
        "prompt": "Sleek minimalist dark motion graphics with emerald and cyan geometric rings, rocket launch energy, crisp animated bars and modern tech showcase glow.",
        "narration": "Stop waiting hours to render. Three steps turn one rough idea into a viral animated short in under a minute.",
    },
]

# --------------------------------------------------------------------------- #
# Optional BYOK Cloud Key Persistence (stored locally, never logged or leaked)
# --------------------------------------------------------------------------- #
_KEY_PROVIDERS = ("fal", "openai")


def _keys_path():
    return os.path.join(eng.get_config_dir(), "ai_keys.json")


def load_ai_keys(masked=False):
    raw = {p: "" for p in _KEY_PROVIDERS}
    path = _keys_path()
    try:
        if os.path.isfile(path):
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                for p in _KEY_PROVIDERS:
                    raw[p] = str(data.get(p) or "").strip()
    except Exception:
        pass
    if not masked:
        return raw
    out = {}
    for p, val in raw.items():
        if val:
            tail = val[-4:] if len(val) >= 4 else ""
            out[p] = {"configured": True, "hint": f"...{tail}"}
        else:
            out[p] = {"configured": False, "hint": ""}
    return out


def save_ai_keys(updates):
    cur = load_ai_keys(masked=False)
    for p in _KEY_PROVIDERS:
        if p in updates:
            val = updates[p]
            if val is None or val == "":
                cur[p] = ""
            else:
                s = str(val).strip()
                if not s.startswith("..."):
                    cur[p] = s
    path = _keys_path()
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cur, f, indent=2)
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, path)
    return load_ai_keys(masked=True)


# --------------------------------------------------------------------------- #
# Sizing, Prompt Enhancer & Auto-Script Writer
# --------------------------------------------------------------------------- #
def get_anim_size(aspect="9:16", resolution="1080p"):
    """Compute even (width, height) dimensions for any aspect ratio and quality tier."""
    ar_info = ANIM_ASPECTS.get(aspect, ANIM_ASPECTS["9:16"])
    res_info = ANIM_RESOLUTIONS.get(str(resolution or "1080p").lower(), ANIM_RESOLUTIONS["1080p"])
    rw, rh = ar_info["ratio"]
    short_px = res_info["short"]
    max_long = res_info["max_long"]
    if rw <= rh:
        w = short_px
        h = int(round(short_px * (rh / float(rw))))
        if h > max_long:
            h = max_long
            w = int(round(h * (rw / float(rh))))
    else:
        h = short_px
        w = int(round(short_px * (rw / float(rh))))
        if w > max_long:
            w = max_long
            h = int(round(w * (rh / float(rw))))
    w = max(64, (w // 2) * 2)
    h = max(64, (h // 2) * 2)
    return w, h


def enhance_animation_prompt(prompt, style="3d", camera="auto"):
    """Expand a brief user idea into a rich, director-grade animation prompt."""
    base = re.sub(r"\s+", " ", str(prompt or "").strip())
    if not base:
        base = "A curious little robot discovering a glowing flower in a magical twilight garden"
    style_cues = {
        "3d": "warm cinematic 3D CGI animation, soft volumetric sun rays, subsurface scattering, gentle bokeh depth of field",
        "anime": "high-budget studio anime style, bold clean ink lines, vivid cel shading, expressive eyes, dramatic sky bloom",
        "2d": "hand-drawn traditional 2D animation, storybook ink contours, rich layered parallax, warm paper grain",
        "cartoon": "playful expressive cartoon animation, lively squash-and-stretch timing, vibrant saturated colors, crisp outlines",
        "claymation": "handcrafted stop-motion claymation, tactile sculpted miniature lighting, soft studio rim light, cozy depth",
        "motion": "sleek modern motion graphics, crisp vector geometry, smooth eased kinetic choreography, editorial polish",
        "pixel": "detailed 16-bit retro pixel art animation, rich arcade color palette, atmospheric parallax, sparkling sprites",
        "cyberpunk": "neon cyberpunk twilight aesthetic, glowing cyan and magenta reflections, atmospheric rain streaks, synthwave glow",
        "watercolor": "dreamy watercolor storybook illustration in motion, soft pigment washes, floating golden fireflies",
        "logo": "cinematic studio logo ident, metallic sheen sweep, glowing energy shockwave, clean dark stage",
    }
    cam_cues = {
        "push-in": "slow smooth dolly push-in",
        "pull-out": "cinematic pull-out reveal",
        "pan-right": "sweeping horizontal pan right",
        "pan-left": "sweeping horizontal pan left",
        "orbit": "floating orbital camera drift",
        "tilt-up": "dramatic hero tilt upward",
        "zoom-punch": "energetic whip-zoom emphasis",
        "handheld": "organic subtle handheld feel",
    }
    st_txt = style_cues.get(style, style_cues["3d"])
    cam_txt = cam_cues.get(camera, "smooth cinematic framing")
    tail = f"{st_txt}, {cam_txt}, smooth seamless motion, ultra sharp details."
    if base.lower().endswith((".", "!", "?")):
        return f"{base} {tail[0].upper() + tail[1:]}"
    return f"{base}. {tail[0].upper() + tail[1:]}"


def auto_write_narration_script(prompt, style="3d", duration=8):
    """Generate a punchy voiceover narration script matched to the prompt and target duration."""
    clean = re.sub(r"\s+", " ", str(prompt or "").strip())
    if not clean:
        return "Watch how one spark of imagination transforms a blank screen into a living story."
    first_sent = re.split(r"(?<=[.!?])\s+", clean)[0].strip().rstrip(".")
    low = clean.lower()
    dur = max(4.0, float(duration or 8.0))
    if any(k in low for k in ("robot", "ai", "future", "cyber", "neon", "space", "rocket")):
        opener = "What happens when the future finally wakes up?"
        closer = "One spark is all it takes to light the entire skyline."
    elif any(k in low for k in ("hedgehog", "cat", "dog", "octopus", "creature", "flower", "garden", "cute")):
        opener = "Sometimes the smallest heroes create the biggest magic."
        closer = "Watch closely as a tiny moment bursts into full color."
    elif any(k in low for k in ("brand", "logo", "launch", "growth", "product", "saas", "business")):
        opener = "Built to stand out from the very first second."
        closer = "Turn bold ideas into motion people actually remember."
    elif style == "anime":
        opener = "This is the moment everything changes."
        closer = "When the sky turns gold, there is no looking back."
    else:
        short_subj = first_sent[:82].rstrip(",;:- ")
        opener = f"{short_subj}."
        closer = "Every frame tells a story worth watching till the end."
    if dur <= 6.5:
        return opener
    if dur >= 14.0:
        mid = first_sent[:95].rstrip(",;:- ") + "."
        if mid.lower() == opener.lower():
            mid = "Every color, shadow, and motion comes alive right before your eyes."
        return f"{opener} {mid} {closer}"
    return f"{opener} {closer}"


# --------------------------------------------------------------------------- #
# Voiceover Synthesis (edge-tts neural free + offline Windows SAPI fallback)
# --------------------------------------------------------------------------- #
def check_tts_capabilities():
    edge_ok = False
    try:
        __import__("edge_tts")
        edge_ok = True
    except Exception:
        pass
    return {
        "edge_tts": edge_ok,
        "offline_sapi": sys.platform == "win32",
    }


def _estimate_word_timings(text, total_dur, offset=0.0):
    tokens = [w for w in re.findall(r"[^\s]+", str(text or "").strip()) if w]
    if not tokens or total_dur <= 0:
        return []
    weights = [max(2, len(re.sub(r"[^a-zA-Z0-9]", "", w))) + (2.0 if w.endswith((".", "!", "?")) else (1.0 if w.endswith((",", ";", ":")) else 0.0)) for w in tokens]
    total_w = float(sum(weights)) or 1.0
    pad_a = min(0.08, total_dur * 0.04)
    usable = max(0.1, total_dur - pad_a * 1.5)
    t = pad_a
    out = []
    for tok, wt in zip(tokens, weights):
        dt = usable * (wt / total_w)
        out.append((round(offset + t, 3), round(offset + t + max(0.08, dt * 0.94), 3), tok))
        t += dt
    return out


def _probe_wav_duration(wav_path):
    try:
        with wave.open(wav_path, "rb") as wf:
            return wf.getnframes() / float(wf.getframerate() or 16000)
    except Exception:
        return 0.0


def _convert_audio_to_wav(src_path, dst_wav, sr=24000, cancel_event=None):
    ff = eng.get_ffmpeg()
    rc, _o, err = eng._run_subprocess_cancelable(
        [ff, "-nostdin", "-y", "-i", src_path, "-ac", "1", "-ar", str(sr), "-c:a", "pcm_s16le", dst_wav],
        cancel_event=cancel_event, timeout=60,
    )
    if rc != 0 or not os.path.isfile(dst_wav):
        raise RuntimeError(f"Audio conversion failed: {(err or '')[-300:]}")
    return _probe_wav_duration(dst_wav)


def _synth_edge_tts(text, voice_id, rate=1.0, pitch_hz=0, out_wav=None, cancel_event=None):
    import edge_tts
    eng.ensure_ssl_certs()
    pct_rate = int(round((max(0.5, min(1.8, float(rate or 1.0))) - 1.0) * 100))
    rate_str = f"{pct_rate:+d}%"
    phz = int(round(max(-20, min(20, float(pitch_hz or 0)))))
    pitch_str = f"{phz:+d}Hz"
    tmp_mp3 = out_wav + ".mp3"
    words = []

    async def _run():
        comm = edge_tts.Communicate(text=text, voice=voice_id, rate=rate_str, pitch=pitch_str)
        with open(tmp_mp3, "wb") as fh:
            async for chunk in comm.stream():
                if cancel_event is not None and cancel_event.is_set():
                    raise InterruptedError("Cancelled by user.")
                ctype = chunk.get("type")
                if ctype == "audio":
                    fh.write(chunk["data"])
                elif ctype == "WordBoundary":
                    off_s = float(chunk.get("offset", 0)) / 10_000_000.0
                    dur_s = float(chunk.get("duration", 0)) / 10_000_000.0
                    wtxt = str(chunk.get("text") or "").strip()
                    if wtxt:
                        words.append((round(off_s, 3), round(off_s + max(0.06, dur_s), 3), wtxt))

    loop = asyncio.new_event_loop()
    try:
        asyncio.set_event_loop(loop)
        loop.run_until_complete(asyncio.wait_for(_run(), timeout=12.0))
    finally:
        try:
            loop.close()
        except Exception:
            pass
        asyncio.set_event_loop(None)

    try:
        if not os.path.isfile(tmp_mp3) or os.path.getsize(tmp_mp3) < 200:
            raise RuntimeError("edge-tts produced empty audio")
        dur = _convert_audio_to_wav(tmp_mp3, out_wav, sr=24000, cancel_event=cancel_event)
    finally:
        if os.path.isfile(tmp_mp3):
            try:
                os.remove(tmp_mp3)
            except OSError:
                pass
    if not words:
        words = _estimate_word_timings(text, dur)
    return out_wav, dur, words, "edge-tts"


def _synth_windows_sapi(text, gender="female", rate=1.0, out_wav=None, cancel_event=None):
    """100% offline real speech synthesis via built-in Windows System.Speech SAPI5."""
    if sys.platform != "win32":
        raise RuntimeError("Offline SAPI TTS is only available on Windows.")
    sapi_rate = max(-5, min(5, int(round((float(rate or 1.0) - 1.0) * 8.0))))
    hint = "Female" if gender == "female" else ("Male" if gender == "male" else "")
    b64_txt = base64.b64encode(str(text).encode("utf-8")).decode("ascii")
    raw_wav = out_wav + ".sapi.wav"
    ps = (
        "Add-Type -AssemblyName System.Speech; "
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
        f"$s.Rate = {sapi_rate}; "
        + (f"try {{ $s.SelectVoiceByHints('{hint}') }} catch {{}}; " if hint else "")
        + f"$s.SetOutputToWaveFile('{raw_wav.replace(chr(39), chr(39)*2)}'); "
        + f"$t = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{b64_txt}')); "
        + "$s.Speak($t); $s.Dispose();"
    )
    rc, _o, err = eng._run_subprocess_cancelable(
        ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
        cancel_event=cancel_event, timeout=45,
    )
    try:
        if rc != 0 or not os.path.isfile(raw_wav) or os.path.getsize(raw_wav) < 200:
            raise RuntimeError(f"Windows SAPI failed: {(err or '')[-250:]}")
        dur = _convert_audio_to_wav(raw_wav, out_wav, sr=24000, cancel_event=cancel_event)
    finally:
        if os.path.isfile(raw_wav):
            try:
                os.remove(raw_wav)
            except OSError:
                pass
    words = _estimate_word_timings(text, dur)
    return out_wav, dur, words, "windows-sapi"


_EDGE_TTS_LOCK = threading.Lock()
_EDGE_TTS_SKIP_UNTIL = 0.0
_CACHE_LOCK = threading.Lock()
_VIG_CACHE = {}
_GRAIN_CACHE = {}
_POLLINATIONS_LOCK = threading.Lock()
_POLLINATIONS_SKIP_UNTIL = 0.0


def _get_vignette_mask(rw, rh):
    import numpy as np
    key = (rw, rh)
    with _CACHE_LOCK:
        vig = _VIG_CACHE.get(key)
        if vig is not None:
            return vig
    yy, xx = np.ogrid[:rh, :rw]
    dist = ((xx - rw * 0.5) / (rw * 0.62)) ** 2 + ((yy - rh * 0.5) / (rh * 0.62)) ** 2
    vig = np.clip(1.0 - 0.28 * dist, 0.68, 1.0).astype(np.float32)[..., None]
    with _CACHE_LOCK:
        if len(_VIG_CACHE) >= 8:
            _VIG_CACHE.pop(next(iter(_VIG_CACHE)), None)
        _VIG_CACHE[key] = vig
    return vig


def _get_clay_grain(rw, rh, slot):
    """Cached tactile clay grain overlay (4 small variants cycled per stop-mo step)."""
    import numpy as np
    key = (rw, rh, int(slot) & 3)
    with _CACHE_LOCK:
        g = _GRAIN_CACHE.get(key)
        if g is not None:
            return g
    rng = np.random.default_rng(701 + (int(slot) & 3) * 31)
    # Build 128x128 tile and repeat - negligible RAM/CPU vs full-frame normal RNG
    tile = rng.normal(0.0, 4.2, (128, 128, 1)).astype(np.int16)
    ty = (rh + 127) // 128
    tx = (rw + 127) // 128
    g = np.tile(tile, (ty, tx, 3))[:rh, :rw, :]
    with _CACHE_LOCK:
        if len(_GRAIN_CACHE) >= 12:
            _GRAIN_CACHE.pop(next(iter(_GRAIN_CACHE)), None)
        _GRAIN_CACHE[key] = g
    return g


def _fast_glow_add(img, cx, cy, radius, color, weight):
    """Draw a silky volumetric glow at 1/4 resolution (~16x faster than full-res GaussianBlur)."""
    import cv2
    import numpy as np
    rh, rw = img.shape[:2]
    sw, sh = max(24, rw // 4), max(24, rh // 4)
    small = np.zeros((sh, sw, 3), dtype=np.uint8)
    sr = max(2, int(round(radius / 4.0)))
    cv2.circle(small, (int(round(cx / 4.0)), int(round(cy / 4.0))), sr, color, -1, cv2.LINE_AA)
    sig = max(2.0, sr * 0.55)
    small = cv2.GaussianBlur(small, (0, 0), sig)
    up = cv2.resize(small, (rw, rh), interpolation=cv2.INTER_LINEAR)
    return cv2.addWeighted(img, 1.0, up, float(weight), 0)


def synthesize_voiceover(text, voice_id, out_wav, rate=1.0, pitch_hz=0, logf=print, cancel_event=None):
    """Synthesize spoken narration WAV + word timings (edge-tts online, Windows SAPI offline)."""
    global _EDGE_TTS_SKIP_UNTIL
    clean = re.sub(r"\s+", " ", str(text or "").strip())
    if not clean or not voice_id or voice_id == "none":
        return None, 0.0, [], "none"
    vinfo = NARRATOR_MAP.get(voice_id, NARRATOR_VOICES[1])
    edge_voice = vinfo.get("edge") or "en-US-AriaNeural"
    gender = vinfo.get("gender", "female")

    # 1. Try neural edge-tts first (free, expressive, real word boundaries)
    with _EDGE_TTS_LOCK:
        try_edge = time.monotonic() >= _EDGE_TTS_SKIP_UNTIL
    if try_edge:
        try:
            return _synth_edge_tts(clean, edge_voice, rate=rate, pitch_hz=pitch_hz,
                                   out_wav=out_wav, cancel_event=cancel_event)
        except InterruptedError:
            raise
        except Exception as e:
            with _EDGE_TTS_LOCK:
                _EDGE_TTS_SKIP_UNTIL = time.monotonic() + 60.0
            logf(f"Neural voice unavailable ({str(e)[:110]}) - switching to offline voice fallback...")

    # 2. Automatic offline Windows SAPI5 fallback
    if sys.platform == "win32":
        try:
            return _synth_windows_sapi(clean, gender=gender, rate=rate,
                                       out_wav=out_wav, cancel_event=cancel_event)
        except InterruptedError:
            raise
        except Exception as e2:
            logf(f"Offline SAPI voice failed ({str(e2)[:110]}).")

    raise RuntimeError(
        "Could not synthesize voiceover (neural edge-tts requires internet access; "
        "offline SAPI voiceover is built into ClipForge.exe on Windows)."
    )


# --------------------------------------------------------------------------- #
# Procedural Native Soundtrack & Sidechain Audio Mixing (NumPy)
# --------------------------------------------------------------------------- #
def _build_soundtrack(mode, total_dur, sr=24000, seed=42, transition_times=()):
    """Synthesize a clean, royalty-free ambient soundtrack bed + subtle transition whooshes."""
    import numpy as np
    n = max(1, int(round(total_dur * sr)))
    out = np.zeros(n, dtype=np.float32)
    if not mode or mode == "none":
        return out

    t = np.linspace(0.0, total_dur, n, endpoint=False, dtype=np.float32)
    rng = np.random.default_rng(int(seed) & 0xFFFFFFFF)

    chords_map = {
        "cozy":      [(261.63, 329.63, 392.00, 493.88), (220.00, 261.63, 329.63, 392.00),
                      (174.61, 220.00, 261.63, 329.63), (196.00, 246.94, 293.66, 392.00)],
        "cinematic": [(110.00, 164.81, 220.00, 329.63), (87.31, 130.81, 174.61, 261.63),
                      (98.00, 146.83, 196.00, 293.66), (82.41, 123.47, 164.81, 246.94)],
        "lofi":      [(220.00, 261.63, 329.63, 392.00), (174.61, 220.00, 261.63, 329.63),
                      (146.83, 174.61, 220.00, 261.63), (196.00, 246.94, 293.66, 349.23)],
        "upbeat":    [(261.63, 329.63, 392.00, 523.25), (196.00, 246.94, 293.66, 392.00),
                      (220.00, 261.63, 329.63, 440.00), (174.61, 220.00, 261.63, 349.23)],
        "cyber":     [(73.42, 110.00, 146.83, 220.00), (65.41, 98.00, 130.81, 196.00),
                      (82.41, 123.47, 164.81, 246.94), (73.42, 110.00, 146.83, 220.00)],
    }

    if mode == "nature":
        # Soft pink-ish breeze (moving-average filtered noise with gentle swell)
        noise = rng.normal(0.0, 1.0, n).astype(np.float32)
        k = np.ones(48, dtype=np.float32) / 48.0
        breeze = np.convolve(noise, k, mode="same")
        swell = 0.55 + 0.45 * np.sin(2.0 * math.pi * 0.14 * t)
        out += breeze * swell * 0.22
    else:
        chords = chords_map.get(mode, chords_map["cozy"])
        bar_s = 2.0 if mode == "upbeat" else 3.2
        bar_n = max(1, int(bar_s * sr))
        for b_idx, start_i in enumerate(range(0, n, bar_n)):
            end_i = min(n, start_i + bar_n)
            seg_len = end_i - start_i
            bt = np.linspace(0.0, seg_len / float(sr), seg_len, endpoint=False, dtype=np.float32)
            env = np.sin(math.pi * np.clip(bt / max(0.05, seg_len / float(sr)), 0.0, 1.0)) ** 0.45
            chord = chords[b_idx % len(chords)]
            pad = np.zeros(seg_len, dtype=np.float32)
            for h_i, freq in enumerate(chord):
                amp = 0.24 / (1.0 + 0.25 * h_i)
                pad += amp * np.sin(2.0 * math.pi * freq * bt + 0.15 * h_i)
                if mode in ("cyber", "cinematic"):
                    pad += (amp * 0.35) * np.sin(2.0 * math.pi * (freq * 1.003) * bt)
            out[start_i:end_i] += pad * env * 0.38

        if mode in ("lofi", "upbeat", "cyber"):
            bpm = 84.0 if mode == "lofi" else (118.0 if mode == "upbeat" else 104.0)
            beat_s = 60.0 / bpm
            for k_i in range(int(total_dur / beat_s) + 1):
                bi = int(k_i * beat_s * sr)
                if bi >= n:
                    break
                kl = min(int(0.14 * sr), n - bi)
                kt = np.linspace(0.0, kl / float(sr), kl, endpoint=False, dtype=np.float32)
                f_sweep = 110.0 * np.exp(-kt * 24.0) + 42.0
                kick = np.sin(2.0 * math.pi * np.cumsum(f_sweep) / float(sr)) * np.exp(-kt * 18.0)
                out[bi:bi + kl] += kick * (0.20 if mode == "lofi" else 0.26)
                if k_i % 2 == 1 and mode in ("lofi", "upbeat"):
                    hl = min(int(0.06 * sr), n - bi)
                    hat = rng.normal(0.0, 1.0, hl).astype(np.float32) * np.exp(-np.linspace(0, 8, hl, dtype=np.float32))
                    out[bi:bi + hl] += hat * 0.04

    # Subtle filtered whoosh on scene transitions
    for tt in transition_times:
        ci = int(float(tt) * sr)
        half = int(0.22 * sr)
        a, b = max(0, ci - half), min(n, ci + half)
        if b - a > 32:
            w = rng.normal(0.0, 1.0, b - a).astype(np.float32)
            ker = np.ones(18, dtype=np.float32) / 18.0
            w = np.convolve(w, ker, mode="same")
            env = np.hanning(b - a).astype(np.float32)
            out[a:b] += w * env * 0.16

    # Fade in & fade out smoothly
    fi = min(n // 4, int(0.45 * sr))
    fo = min(n // 4, int(0.65 * sr))
    if fi > 1:
        out[:fi] *= np.linspace(0.0, 1.0, fi, dtype=np.float32)
    if fo > 1:
        out[-fo:] *= np.linspace(1.0, 0.0, fo, dtype=np.float32)
    peak = float(np.max(np.abs(out))) if n else 0.0
    if peak > 0.0:
        out *= min(1.0, 0.36 / peak)
    return out


def _write_wav_mono(path, data, sr=24000):
    import numpy as np
    clipped = np.clip(data, -0.98, 0.98)
    pcm = (clipped * 32767.0).astype(np.int16)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(int(sr))
        wf.writeframes(pcm.tobytes())


def _compute_lip_envelope(voice_data, sr, total_frames, fps):
    """Return normalized 0..1 mouth-open amplitude per video frame for real lip-sync."""
    import numpy as np
    env = np.zeros(total_frames, dtype=np.float32)
    if voice_data is None or len(voice_data) == 0 or total_frames <= 0:
        return env
    spf = max(1, int(round(sr / float(fps))))
    for f in range(total_frames):
        a = f * spf
        b = min(len(voice_data), a + spf)
        if b > a:
            seg = voice_data[a:b]
            env[f] = float(np.sqrt(np.mean(seg * seg)))
    p95 = float(np.percentile(env, 95)) if np.any(env > 0) else 1.0
    if p95 > 1e-4:
        env = np.clip(env / (p95 * 1.15), 0.0, 1.0)
    # Light smoothing so mouth animates organically instead of jittering
    if total_frames >= 3:
        env = np.convolve(env, np.array([0.22, 0.56, 0.22], dtype=np.float32), mode="same")
    return np.clip(env, 0.0, 1.0)


# --------------------------------------------------------------------------- #
# Semantic Prompt Parser & Stylized Procedural / Image-to-Video Renderer
# --------------------------------------------------------------------------- #
def _parse_scene_semantics(prompt, style, seed):
    low = str(prompt or "").lower()
    # Setting
    if any(k in low for k in ("underwater", "ocean", "reef", "coral", "sea", "wave", "octopus", "fish")):
        setting = "ocean"
    elif any(k in low for k in ("space", "galaxy", "planet", "rocket", "astronaut", "nebula", "moon", "cosmos")):
        setting = "space"
    elif style == "cyberpunk" or any(k in low for k in ("cyberpunk", "neon", "synthwave", "hologram", "futuristic city")):
        setting = "cyber"
    elif any(k in low for k in ("city", "skyline", "rooftop", "street", "building", "tokyo", "metropolis")):
        setting = "city"
    elif any(k in low for k in ("ruin", "castle", "dungeon", "cave", "dark", "dusty", "forgotten", "ancient")):
        setting = "ruin"
    elif any(k in low for k in ("garden", "flower", "meadow", "sunny", "grass", "park", "spring", "bloom")):
        setting = "garden"
    elif any(k in low for k in ("forest", "woods", "tree", "mountain", "snow", "winter", "valley", "nature")):
        setting = "forest"
    elif style in ("motion", "logo") or any(k in low for k in ("logo", "brand", "minimal", "explainer", "infographic", "chart", "saas")):
        setting = "studio"
    else:
        setting = "sunset"

    # Subject / Hero character
    if style == "logo":
        subject = "logo"
    elif any(k in low for k in ("robot", "android", "mech", "bot", "droid")):
        subject = "robot"
    elif any(k in low for k in ("hedgehog", "bunny", "rabbit", "bear", "fox", "hamster", "squirrel")):
        subject = "hedgehog"
    elif any(k in low for k in ("octopus", "squid", "jellyfish")):
        subject = "octopus"
    elif any(k in low for k in ("cat", "kitten", "dog", "puppy", "creature", "fluffy", "monster", "pet")):
        subject = "creature"
    elif any(k in low for k in ("rocket", "spaceship", "shuttle", "ufo")):
        subject = "rocket"
    elif any(k in low for k in ("hero", "girl", "boy", "person", "samurai", "wizard", "warrior", "ninja", "character", "anime", "human")):
        subject = "hero"
    elif any(k in low for k in ("flower", "rose", "lotus", "tree", "crystal", "diamond")):
        subject = "flower"
    elif style == "motion":
        subject = "kinetic"
    else:
        subject = "creature"

    has_flower = any(k in low for k in ("flower", "bud", "bloom", "rose", "garden", "pollen", "petal"))
    has_rainbow = "rainbow" in low
    has_rain = any(k in low for k in ("rain", "storm", "wet", "drizzle")) or style == "cyberpunk"
    has_snow = any(k in low for k in ("snow", "winter", "frost", "blizzard"))
    has_hat = "hat" in low

    # Headline phrase for motion graphics style
    words = [w for w in re.sub(r"[^a-zA-Z0-9\s'-]", " ", str(prompt or "")).split() if len(w) > 1]
    headline = " ".join(words[:4]).upper() if words else "CLIPFORGE ULTRA"

    # BGR palettes by setting & style
    palettes = {
        "garden": ((240, 210, 120), (140, 225, 255), (72, 168, 86), (165, 115, 255)),
        "ocean":  ((120, 62, 14),   (220, 185, 45),  (140, 95, 25), (195, 110, 255)),
        "space":  ((32, 14, 10),    (115, 38, 72),   (45, 22, 58),  (250, 210, 80)),
        "cyber":  ((26, 12, 14),    (145, 28, 120),  (38, 18, 52),  (245, 235, 40)),
        "city":   ((95, 42, 34),    (110, 130, 252), (38, 28, 48),  (120, 200, 255)),
        "ruin":   ((46, 36, 28),    (78, 66, 86),    (40, 38, 44),  (155, 110, 255)),
        "forest": ((150, 110, 58),  (170, 210, 195), (56, 105, 58), (110, 225, 255)),
        "studio": ((18, 15, 14),    (56, 44, 24),    (28, 26, 24),  (135, 215, 34)),
        "sunset": ((110, 48, 38),   (95, 145, 255),  (58, 42, 72),  (140, 215, 255)),
    }
    sky_top, sky_bot, ground, accent = palettes.get(setting, palettes["sunset"])
    if style == "anime" and setting in ("sunset", "city"):
        sky_top, sky_bot = (128, 42, 52), (115, 110, 255)
    elif style == "claymation":
        sky_top = tuple(min(255, int(c * 0.92 + 18)) for c in sky_top)
        sky_bot = tuple(min(255, int(c * 0.92 + 22)) for c in sky_bot)
    elif style == "watercolor":
        sky_top = tuple(min(255, int(c * 0.7 + 75)) for c in sky_top)
        sky_bot = tuple(min(255, int(c * 0.7 + 80)) for c in sky_bot)

    return {
        "setting": setting,
        "subject": subject,
        "has_flower": has_flower,
        "has_rainbow": has_rainbow,
        "has_rain": has_rain,
        "has_snow": has_snow,
        "has_hat": has_hat,
        "headline": headline,
        "sky_top": sky_top,
        "sky_bot": sky_bot,
        "ground": ground,
        "accent": accent,
        "seed": int(seed),
    }


def _stylize_reference_image(img_bgr, style, rw, rh):
    """Apply rich OpenCV style-transfer pre-processing to an uploaded reference frame."""
    import cv2
    import numpy as np
    sh, sw = img_bgr.shape[:2]
    # Scale slightly oversized (+18%) so camera pan/zoom/orbit has crisp margin without black borders
    pad_w = int(rw * 1.22)
    pad_h = int(rh * 1.22)
    sc = max(pad_w / float(max(1, sw)), pad_h / float(max(1, sh)))
    nw, nh = max(pad_w, int(round(sw * sc))), max(pad_h, int(round(sh * sc)))
    base = cv2.resize(img_bgr, (nw, nh), interpolation=cv2.INTER_LANCZOS4)
    x0 = (nw - pad_w) // 2
    y0 = (nh - pad_h) // 2
    img = base[y0:y0 + pad_h, x0:x0 + pad_w].copy()

    if style == "pixel":
        pw, ph = max(48, pad_w // 8), max(48, pad_h // 8)
        tiny = cv2.resize(img, (pw, ph), interpolation=cv2.INTER_AREA)
        tiny = (tiny // 32) * 32 + 16
        return cv2.resize(tiny, (pad_w, pad_h), interpolation=cv2.INTER_NEAREST)

    if style in ("anime", "2d", "cartoon"):
        sm = cv2.bilateralFilter(img, 9, 75, 75)
        if style == "cartoon":
            sm = cv2.bilateralFilter(sm, 9, 75, 75)
            sm = (sm // 28) * 28 + 14
        gray = cv2.cvtColor(sm, cv2.COLOR_BGR2GRAY)
        gray_b = cv2.medianBlur(gray, 5)
        blk = 9 if style == "cartoon" else 7
        edges = cv2.adaptiveThreshold(gray_b, 255, cv2.ADAPTIVE_THRESH_MEAN_C,
                                      cv2.THRESH_BINARY, blk, 7)
        hsv = cv2.cvtColor(sm, cv2.COLOR_BGR2HSV).astype(np.float32)
        hsv[..., 1] = np.clip(hsv[..., 1] * (1.35 if style == "anime" else 1.22), 0, 255)
        hsv[..., 2] = np.clip(hsv[..., 2] * 1.06, 0, 255)
        col = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR)
        edge_3 = cv2.cvtColor(edges, cv2.COLOR_GRAY2BGR)
        ink_mix = 0.72 if style == "cartoon" else 0.55
        return cv2.addWeighted(col, 1.0 - ink_mix * 0.45, cv2.bitwise_and(col, edge_3), ink_mix * 0.45, 0)

    if style == "watercolor":
        try:
            sm = cv2.stylization(img, sigma_s=50, sigma_r=0.45)
        except Exception:
            sm = cv2.bilateralFilter(img, 11, 90, 90)
        return cv2.addWeighted(sm, 0.85, np.full_like(sm, 245), 0.15, 0)

    if style == "cyberpunk":
        b, g, r = cv2.split(img.astype(np.float32))
        b = np.clip(b * 1.28 + 18, 0, 255)
        g = np.clip(g * 0.90, 0, 255)
        r = np.clip(r * 1.24 + 14, 0, 255)
        out = cv2.merge([b, g, r]).astype(np.uint8)
        glow = cv2.GaussianBlur(out, (0, 0), 9)
        return cv2.addWeighted(out, 0.78, glow, 0.32, 0)

    if style == "claymation":
        sm = cv2.bilateralFilter(img, 11, 85, 85)
        rng = np.random.default_rng(7)
        tex = rng.normal(0.0, 6.5, sm.shape).astype(np.float32)
        return np.clip(sm.astype(np.float32) + tex, 0, 255).astype(np.uint8)

    # 3d / motion / default: gentle warm bloom & contrast boost
    glow = cv2.GaussianBlur(img, (0, 0), 11)
    return cv2.addWeighted(img, 0.86, glow, 0.18, 4)


def _apply_camera_crop(canvas, out_w, out_h, progress, camera, intensity=0.55):
    """Smoothly crop/pan/zoom an oversized canvas with sub-pixel bilinear precision."""
    import cv2
    import numpy as np
    ch, cw = canvas.shape[:2]
    p = max(0.0, min(1.0, float(progress)))
    # Smoothstep easing for natural cinema inertia
    ease = p * p * (3.0 - 2.0 * p)
    inten = max(0.0, min(1.0, float(intensity or 0.55)))

    zoom = 1.06
    dx, dy = 0.0, 0.0
    if camera == "static":
        zoom = 1.0
    elif camera in ("push-in", "auto"):
        zoom = 1.0 + 0.16 * inten * ease
    elif camera == "pull-out":
        zoom = 1.0 + 0.16 * inten * (1.0 - ease)
    elif camera == "pan-right":
        zoom = 1.14
        dx = (-0.5 + ease) * inten
    elif camera == "pan-left":
        zoom = 1.14
        dx = (0.5 - ease) * inten
    elif camera == "tilt-up":
        zoom = 1.14
        dy = (0.45 - 0.9 * ease) * inten
    elif camera == "orbit":
        zoom = 1.12 + 0.04 * inten * math.sin(p * math.pi)
        dx = 0.35 * inten * math.sin(p * 2.0 * math.pi)
        dy = 0.20 * inten * math.cos(p * 2.0 * math.pi)
    elif camera == "zoom-punch":
        beat = abs(math.sin(p * math.pi * 2.0)) ** 3
        zoom = 1.04 + 0.16 * inten * (ease * 0.5 + beat * 0.5)
    elif camera == "handheld":
        zoom = 1.10
        dx = 0.22 * inten * (math.sin(p * 11.0) * 0.6 + math.cos(p * 19.0) * 0.4)
        dy = 0.18 * inten * (math.cos(p * 9.0) * 0.6 + math.sin(p * 17.0) * 0.4)

    win_w = max(32.0, min(float(cw), cw / zoom))
    win_h = max(32.0, min(float(ch), ch / zoom))
    # Preserve output aspect ratio
    tar = out_w / float(out_h)
    if win_w / win_h > tar:
        win_w = win_h * tar
    else:
        win_h = win_w / tar

    max_x = max(0.0, cw - win_w)
    max_y = max(0.0, ch - win_h)
    cx = max(0.0, min(max_x, max_x * (0.5 + dx * 0.48)))
    cy = max(0.0, min(max_y, max_y * (0.5 + dy * 0.48)))

    M = cv2.getAffineTransform(
        np.float32([[cx, cy], [cx + win_w, cy], [cx, cy + win_h]]),
        np.float32([[0, 0], [out_w, 0], [0, out_h]]),
    )
    return cv2.warpAffine(canvas, M, (out_w, out_h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)


def _build_scene_cache(rw, rh, sem):
    """Precompute static sky gradient and skyline geometry once per scene (avoids per-frame alloc/RNG)."""
    import numpy as np
    y_grad = np.linspace(0.0, 1.0, rh, dtype=np.float32)[:, None, None]
    top = np.array(sem["sky_top"], dtype=np.float32)[None, None, :]
    bot = np.array(sem["sky_bot"], dtype=np.float32)[None, None, :]
    sky_col = (top * (1.0 - y_grad) + bot * y_grad).astype(np.uint8)
    sky_base = np.ascontiguousarray(np.broadcast_to(sky_col, (rh, rw, 3)))

    horiz_y = int(rh * 0.66)
    cyber_bldgs = []
    city_bldgs = []
    city_wins = []
    if sem["setting"] == "cyber":
        b_rng = np.random.default_rng(sem["seed"] + 3)
        x_cur = -10
        while x_cur < rw + 10:
            bw = int(b_rng.integers(max(18, rw // 18), max(36, rw // 9)))
            bh = int(b_rng.integers(int(rh * 0.08), int(rh * 0.30)))
            cyber_bldgs.append((x_cur, horiz_y - bh, x_cur + bw - 3, horiz_y))
            x_cur += bw
    elif sem["setting"] == "city":
        b_rng = np.random.default_rng(sem["seed"] + 11)
        x_cur = -12
        while x_cur < rw + 12:
            bw = int(b_rng.integers(max(22, rw // 15), max(48, rw // 8)))
            bh = int(b_rng.integers(int(rh * 0.10), int(rh * 0.34)))
            city_bldgs.append((x_cur, horiz_y - bh, x_cur + bw - 2, horiz_y))
            for wy in range(horiz_y - bh + 12, horiz_y - 10, 18):
                for wx in range(x_cur + 8, x_cur + bw - 12, 14):
                    if b_rng.random() > 0.52:
                        city_wins.append((wx, wy, wx + 5, wy + 7))
            x_cur += bw

    return {
        "sky_base": sky_base,
        "cyber_bldgs": cyber_bldgs,
        "city_bldgs": city_bldgs,
        "city_wins": city_wins,
    }


def _draw_procedural_frame(rw, rh, t_local, dur, sem, style, lip_open, rng_particles,
                           logo_img=None, scene_cache=None, profile="ultra"):
    """Render one crisp stylized animated frame (BGR uint8) at internal working size."""
    import cv2
    import numpy as np

    p = (t_local / max(0.1, dur)) % 1.0
    bob_amp = 1.45 if profile == "cartoon" else 1.0
    bob = math.sin(t_local * (4.2 if profile == "cartoon" else 3.2)) * bob_amp
    blink = 1.0 if (t_local % 3.4) > 0.13 else 0.12
    accent = sem["accent"]
    setting = sem["setting"]
    subject = "kinetic" if (profile == "kinetic" and sem["subject"] != "logo") else sem["subject"]
    eff_style = "anime" if profile == "sakuga" else ("claymation" if profile == "stopmo" else style)
    plx = math.sin(p * math.pi * 2.0) if profile == "cinema" else 0.0

    # 1. Fast precomputed sky gradient copy
    if scene_cache is not None:
        img = scene_cache["sky_base"].copy()
    else:
        y_grad = np.linspace(0.0, 1.0, rh, dtype=np.float32)[:, None, None]
        top = np.array(sem["sky_top"], dtype=np.float32)[None, None, :]
        bot = np.array(sem["sky_bot"], dtype=np.float32)[None, None, :]
        img = np.broadcast_to((top * (1.0 - y_grad) + bot * y_grad).astype(np.uint8), (rh, rw, 3)).copy()

    # Soft volumetric sun / moon / glow orb (1/4-res fast bloom)
    sun_x = int(rw * (0.72 - 0.08 * p) - plx * rw * 0.025) if setting != "studio" else rw // 2
    sun_y = int(rh * (0.24 if setting in ("garden", "forest", "ocean") else 0.36))
    sun_r = int(min(rw, rh) * (0.38 if (profile == "cinema" or eff_style in ("3d", "anime", "cyberpunk")) else 0.24))
    orb_col = (190, 235, 255) if setting in ("garden", "ocean") else accent
    img = _fast_glow_add(img, sun_x, sun_y, sun_r, orb_col, 0.58 if profile == "cinema" else 0.50)
    if setting in ("sunset", "city", "garden", "cyber"):
        cv2.circle(img, (sun_x, sun_y), max(14, sun_r // 4), (225, 246, 255), -1, cv2.LINE_AA)
    if profile == "cinema" and setting != "studio":
        # Subtle horizontal anamorphic lens flare streak
        cv2.line(img, (max(0, sun_x - sun_r), sun_y), (min(rw - 1, sun_x + sun_r), sun_y),
                 (225, 240, 255), 1, cv2.LINE_AA)

    # Setting-specific layered parallax background (using cached geometry!)
    horiz_y = int(rh * 0.66)
    if setting == "cyber":
        cv2.rectangle(img, (0, horiz_y), (rw, rh), (24, 10, 28), -1)
        for k in range(1, 12):
            frac = ((k / 11.0) + (t_local * 0.45)) % 1.0
            yy = int(horiz_y + (frac ** 2.1) * (rh - horiz_y))
            cv2.line(img, (0, yy), (rw, yy), (210, 70, 210), 1, cv2.LINE_AA)
        for k in range(-8, 9):
            bx = int(rw * 0.5 + k * rw * 0.16)
            cv2.line(img, (rw // 2, horiz_y), (bx, rh), (235, 215, 50), 1, cv2.LINE_AA)
        bldgs = scene_cache["cyber_bldgs"] if scene_cache else []
        shift_x = int(plx * 10)
        for (x1, y1, x2, y2) in bldgs:
            cv2.rectangle(img, (x1 + shift_x, y1), (x2 + shift_x, y2), (22, 14, 34), -1)
            cv2.rectangle(img, (x1 + shift_x, y1), (x2 + shift_x, y2), (185, 55, 195), 1)
    elif setting == "city":
        bldgs = scene_cache["city_bldgs"] if scene_cache else []
        wins = scene_cache["city_wins"] if scene_cache else []
        shift_x = int(plx * 12)
        for (x1, y1, x2, y2) in bldgs:
            cv2.rectangle(img, (x1 + shift_x, y1), (x2 + shift_x, y2), (34, 24, 46), -1)
        for (wx1, wy1, wx2, wy2) in wins:
            cv2.rectangle(img, (wx1 + shift_x, wy1), (wx2 + shift_x, wy2), (140, 220, 255), -1)
        cv2.rectangle(img, (0, horiz_y), (rw, rh), sem["ground"], -1)
    elif setting == "ocean":
        # Sunbeams angling down into water
        beam = np.zeros_like(img)
        for bi in range(4):
            bx = int(rw * (0.18 + bi * 0.22) + math.sin(t_local * 0.9 + bi) * 18)
            pts = np.array([[bx - 18, 0], [bx + 26, 0], [bx + 95, rh], [bx - 40, rh]], np.int32)
            cv2.fillPoly(beam, [pts], (210, 245, 255))
        img = cv2.addWeighted(img, 1.0, beam, 0.11, 0)
        if sem["has_rainbow"]:
            r_cols = [(80, 80, 255), (60, 170, 255), (80, 240, 255), (100, 225, 110), (245, 190, 70), (235, 110, 210)]
            rcx, rcy = int(rw * 0.5), int(rh * 0.72)
            for ri, rc in enumerate(r_cols):
                rad = int(min(rw, rh) * (0.36 - ri * 0.022))
                cv2.ellipse(img, (rcx, rcy), (rad, rad), 0, 190, 350, rc, max(3, rw // 90), cv2.LINE_AA)
        # Coral reef floor
        cv2.ellipse(img, (int(rw * 0.25), int(rh * 0.92)), (int(rw * 0.45), int(rh * 0.22)), 0, 0, 360, (125, 78, 35), -1, cv2.LINE_AA)
        cv2.ellipse(img, (int(rw * 0.78), int(rh * 0.94)), (int(rw * 0.42), int(rh * 0.20)), 0, 0, 360, (145, 88, 175), -1, cv2.LINE_AA)
    elif setting == "space":
        # Distant ringed planet
        px, py = int(rw * 0.24), int(rh * 0.26)
        pr = int(min(rw, rh) * 0.10)
        cv2.circle(img, (px, py), pr, (215, 145, 115), -1, cv2.LINE_AA)
        cv2.ellipse(img, (px, py), (int(pr * 1.9), int(pr * 0.42)), -18, 0, 360, (240, 210, 175), max(2, pr // 10), cv2.LINE_AA)
    elif setting == "studio":
        # Subtle concentric motion rings & geometric bars
        cx, cy = rw // 2, rh // 2
        for ri in range(1, 5):
            rad = int(min(rw, rh) * (0.14 * ri) + math.sin(t_local * 2.0 + ri) * 10)
            cv2.circle(img, (cx, cy), rad, (58, 72, 66), 1, cv2.LINE_AA)
        # Animated accent bars
        for bi in range(6):
            bh = int((0.12 + 0.18 * (0.5 + 0.5 * math.sin(t_local * 3.8 + bi * 0.9))) * rh)
            bx = int(rw * (0.12 + bi * 0.145))
            cv2.rectangle(img, (bx, rh - bh), (bx + max(8, rw // 45), rh), accent, -1)
    else:
        # Rolling hills / meadow / ruin / forest
        hill1 = tuple(max(0, int(c * 0.72)) for c in sem["ground"])
        cv2.ellipse(img, (int(rw * 0.25 + math.sin(p * 3.0) * 10), int(rh * 0.80)),
                    (int(rw * 0.62), int(rh * 0.24)), 0, 0, 360, hill1, -1, cv2.LINE_AA)
        cv2.ellipse(img, (int(rw * 0.78 - math.sin(p * 3.0) * 10), int(rh * 0.84)),
                    (int(rw * 0.64), int(rh * 0.26)), 0, 0, 360, sem["ground"], -1, cv2.LINE_AA)
        if setting == "garden":
            # Soft drifting clouds
            for ci in range(3):
                ccx = int(((ci * 0.38 + t_local * 0.025) % 1.25 - 0.12) * rw)
                ccy = int(rh * (0.14 + (ci % 2) * 0.08))
                cr = int(min(rw, rh) * 0.055)
                cv2.circle(img, (ccx, ccy), cr, (248, 250, 255), -1, cv2.LINE_AA)
                cv2.circle(img, (ccx + cr, ccy + 4), int(cr * 0.82), (248, 250, 255), -1, cv2.LINE_AA)
                cv2.circle(img, (ccx - cr, ccy + 6), int(cr * 0.76), (248, 250, 255), -1, cv2.LINE_AA)
        elif setting == "ruin":
            # Ancient broken stone pillars
            for px_f, ph_f in ((0.14, 0.36), (0.86, 0.29)):
                px = int(rw * px_f)
                pw = max(16, rw // 18)
                ph = int(rh * ph_f)
                cv2.rectangle(img, (px - pw // 2, horiz_y - ph), (px + pw // 2, horiz_y + 40), (62, 58, 66), -1)

    # Optional anime dramatic radial speed lines
    if style == "anime":
        cx, cy = rw // 2, int(rh * 0.48)
        outer = int(math.hypot(rw, rh) * 0.62)
        for si in range(28):
            ang = (si / 28.0) * 2.0 * math.pi + t_local * 0.7
            r_in = int(min(rw, rh) * (0.34 + 0.08 * math.sin(si * 3.1 + t_local * 9.0)))
            x1, y1 = int(cx + math.cos(ang) * r_in), int(cy + math.sin(ang) * r_in)
            x2, y2 = int(cx + math.cos(ang) * outer), int(cy + math.sin(ang) * outer)
            cv2.line(img, (x1, y1), (x2, y2), (245, 240, 255), 1, cv2.LINE_AA)

    # 2. Expressive Hero Subject (with squash-and-stretch, blink, and REAL audio lip-sync!)
    scx = int(rw * 0.50)
    scy = int(rh * 0.58 + bob * min(rw, rh) * 0.018)
    unit = int(min(rw, rh) * 0.16)
    ink_w = max(2, unit // 22) if style in ("2d", "anime", "cartoon") else 0
    ink_col = (22, 18, 28)

    # Soft ground shadow
    if subject not in ("logo", "kinetic", "rocket"):
        cv2.ellipse(img, (scx, int(rh * 0.74)), (int(unit * 0.95), int(unit * 0.22)),
                    0, 0, 360, (18, 22, 24), -1, cv2.LINE_AA)

    def _draw_mouth(mx, my, mw, open_amt, col=(35, 25, 45)):
        mh = max(2, int(mw * (0.14 + 0.62 * open_amt)))
        if open_amt > 0.14:
            cv2.ellipse(img, (mx, my), (mw // 2, mh), 0, 0, 360, (55, 35, 85), -1, cv2.LINE_AA)
            cv2.ellipse(img, (mx, my + mh // 3), (max(2, mw // 3), max(2, mh // 2)), 0, 0, 180, (125, 110, 245), -1, cv2.LINE_AA)
        else:
            cv2.ellipse(img, (mx, my - 2), (mw // 2, max(3, mw // 4)), 0, 12, 168, col, max(2, unit // 26), cv2.LINE_AA)

    if subject == "logo" and logo_img is not None:
        lh, lw = logo_img.shape[:2]
        target = int(min(rw, rh) * (0.44 + 0.05 * math.sin(t_local * 2.6)))
        sc = target / float(max(lw, lh, 1))
        nlw, nlh = max(16, int(lw * sc)), max(16, int(lh * sc))
        # Shockwave ring expanding on entry
        ring_p = (t_local * 0.8) % 1.0
        cv2.circle(img, (rw // 2, rh // 2), int(min(rw, rh) * (0.15 + ring_p * 0.42)), accent,
                   max(1, int(4 * (1.0 - ring_p))), cv2.LINE_AA)
        lrs = cv2.resize(logo_img, (nlw, nlh), interpolation=cv2.INTER_AREA)
        x1, y1 = (rw - nlw) // 2, (rh - nlh) // 2
        if lrs.shape[2] == 4:
            a = (lrs[:, :, 3:4].astype(np.float32) / 255.0)
            roi = img[y1:y1 + nlh, x1:x1 + nlw].astype(np.float32)
            img[y1:y1 + nlh, x1:x1 + nlw] = (roi * (1.0 - a) + lrs[:, :, :3].astype(np.float32) * a).astype(np.uint8)
        else:
            img[y1:y1 + nlh, x1:x1 + nlw] = lrs
        # Diagonal light shine sweep
        sx = int(((t_local * 0.7) % 1.6 - 0.3) * rw)
        shine = np.zeros_like(img)
        cv2.line(shine, (sx - 60, rh), (sx + 60, 0), (240, 255, 250), max(12, rw // 28), cv2.LINE_AA)
        img = cv2.addWeighted(img, 1.0, shine, 0.16, 0)
    elif subject in ("kinetic", "logo"):
        # Bold sleek motion-graphics badge & title
        ring_r = int(min(rw, rh) * (0.24 + 0.025 * bob))
        cv2.circle(img, (rw // 2, int(rh * 0.46)), ring_r, accent, max(3, rw // 140), cv2.LINE_AA)
        cv2.ellipse(img, (rw // 2, int(rh * 0.46)), (ring_r + 18, ring_r + 18),
                    t_local * 55.0, 0, 220, (240, 248, 255), max(2, rw // 220), cv2.LINE_AA)
        # Voice-reactive visualizer bars inside ring
        for vi in range(-4, 5):
            amp = 0.25 + 0.75 * max(lip_open, 0.35 + 0.35 * math.sin(t_local * 6.0 + vi * 0.8))
            vh = int(ring_r * 0.55 * amp)
            vx = rw // 2 + vi * max(8, ring_r // 6)
            cv2.line(img, (vx, int(rh * 0.46) - vh), (vx, int(rh * 0.46) + vh),
                     (245, 252, 255), max(3, ring_r // 16), cv2.LINE_AA)
        # Clean centered headline
        txt = sem["headline"][:24]
        fscale = max(0.55, rw / 720.0)
        (tw, th), _ = cv2.getTextSize(txt, cv2.FONT_HERSHEY_DUPLEX, fscale, 2)
        tx = max(12, (rw - tw) // 2)
        ty = int(rh * 0.46) + ring_r + th + 28
        cv2.putText(img, txt, (tx, ty), cv2.FONT_HERSHEY_DUPLEX, fscale, (245, 248, 252), 2, cv2.LINE_AA)
    elif subject == "robot":
        # Cozy glowing round robot
        body_col = (210, 200, 190)
        head_y = scy - int(unit * 0.55)
        cv2.ellipse(img, (scx, scy + int(unit * 0.2)), (int(unit * 0.68), int(unit * 0.72)), 0, 0, 360, body_col, -1, cv2.LINE_AA)
        # Glowing warm chest heart light (1/4-res fast bloom)
        cr = int(unit * (0.28 + 0.06 * math.sin(t_local * 5.0)))
        img = _fast_glow_add(img, scx, scy + int(unit * 0.24), cr * 2, (120, 210, 255), 0.55)
        cv2.circle(img, (scx, scy + int(unit * 0.24)), max(6, cr // 2), (220, 250, 255), -1, cv2.LINE_AA)
        # Antenna
        cv2.line(img, (scx, head_y - int(unit * 0.45)), (scx, head_y - int(unit * 0.75)), (170, 175, 185), max(2, unit // 18), cv2.LINE_AA)
        cv2.circle(img, (scx, head_y - int(unit * 0.78)), max(4, unit // 12), accent, -1, cv2.LINE_AA)
        # Head & dark visor
        cv2.ellipse(img, (scx, head_y), (int(unit * 0.62), int(unit * 0.48)), 0, 0, 360, (228, 222, 215), -1, cv2.LINE_AA)
        cv2.ellipse(img, (scx, head_y), (int(unit * 0.48), int(unit * 0.30)), 0, 0, 360, (32, 34, 48), -1, cv2.LINE_AA)
        # Glowing eyes (blink!)
        ey_h = max(2, int(unit * 0.11 * blink))
        for ex_s in (-1, 1):
            cv2.ellipse(img, (scx + ex_s * int(unit * 0.19), head_y - int(unit * 0.04)),
                        (int(unit * 0.10), ey_h), 0, 0, 360, (245, 240, 120), -1, cv2.LINE_AA)
        _draw_mouth(scx, head_y + int(unit * 0.14), int(unit * 0.28), lip_open, col=(245, 240, 120))
        if ink_w:
            cv2.ellipse(img, (scx, head_y), (int(unit * 0.62), int(unit * 0.48)), 0, 0, 360, ink_col, ink_w, cv2.LINE_AA)
    elif subject == "hedgehog":
        # Spiky back
        for ang_d in range(195, 350, 18):
            ang = math.radians(ang_d)
            tx = int(scx + math.cos(ang) * unit * 1.12)
            ty = int(scy + math.sin(ang) * unit * 0.96)
            cv2.line(img, (scx, scy), (tx, ty), (58, 72, 108), max(6, unit // 6), cv2.LINE_AA)
        cv2.ellipse(img, (scx, scy + int(unit * 0.1)), (int(unit * 0.85), int(unit * 0.72)), 0, 0, 360, (175, 200, 232), -1, cv2.LINE_AA)
        cv2.ellipse(img, (scx, scy + int(unit * 0.18)), (int(unit * 0.60), int(unit * 0.52)), 0, 0, 360, (215, 232, 248), -1, cv2.LINE_AA)
        # Straw hat
        if sem["has_hat"] or True:
            hy = scy - int(unit * 0.54)
            cv2.ellipse(img, (scx, hy), (int(unit * 0.92), int(unit * 0.18)), -4, 0, 360, (98, 208, 246), -1, cv2.LINE_AA)
            cv2.ellipse(img, (scx, hy - int(unit * 0.12)), (int(unit * 0.48), int(unit * 0.26)), -4, 180, 360, (118, 222, 252), -1, cv2.LINE_AA)
            cv2.line(img, (scx - int(unit * 0.46), hy - 4), (scx + int(unit * 0.46), hy - 8), (110, 90, 235), max(3, unit // 14), cv2.LINE_AA)
        # Cute sparkly eyes + rosy cheeks + button nose + lip-sync mouth
        eh = max(2, int(unit * 0.13 * blink))
        for sgn in (-1, 1):
            ex = scx + sgn * int(unit * 0.24)
            ey = scy - int(unit * 0.04)
            cv2.ellipse(img, (ex, ey), (int(unit * 0.11), eh), 0, 0, 360, (24, 20, 28), -1, cv2.LINE_AA)
            if blink > 0.5:
                cv2.circle(img, (ex - 3, ey - 3), max(2, unit // 22), (255, 255, 255), -1, cv2.LINE_AA)
            cv2.circle(img, (scx + sgn * int(unit * 0.40), scy + int(unit * 0.14)), max(4, unit // 10), (175, 165, 250), -1, cv2.LINE_AA)
        cv2.circle(img, (scx, scy + int(unit * 0.10)), max(4, unit // 12), (48, 42, 65), -1, cv2.LINE_AA)
        _draw_mouth(scx, scy + int(unit * 0.28), int(unit * 0.30), lip_open)
    elif subject == "octopus":
        # Wiggling tentacles
        body_c = (185, 118, 252)
        for ti in range(-3, 4):
            pts = []
            for seg in range(7):
                frac = seg / 6.0
                wx = int(scx + ti * unit * 0.26 + math.sin(t_local * 4.5 + ti + frac * 3.0) * unit * 0.16)
                wy = int(scy + unit * 0.25 + frac * unit * 0.85)
                pts.append([wx, wy])
            cv2.polylines(img, [np.array(pts, np.int32)], False, body_c, max(5, unit // 6), cv2.LINE_AA)
        cv2.ellipse(img, (scx, scy - int(unit * 0.1)), (int(unit * 0.78), int(unit * 0.68)), 0, 0, 360, body_c, -1, cv2.LINE_AA)
        cv2.ellipse(img, (scx - int(unit * 0.25), scy - int(unit * 0.36)), (int(unit * 0.20), int(unit * 0.11)), -25, 0, 360, (235, 200, 255), -1, cv2.LINE_AA)
        eh = max(2, int(unit * 0.16 * blink))
        for sgn in (-1, 1):
            ex = scx + sgn * int(unit * 0.26)
            cv2.ellipse(img, (ex, scy - int(unit * 0.04)), (int(unit * 0.13), eh), 0, 0, 360, (25, 18, 38), -1, cv2.LINE_AA)
            if blink > 0.5:
                cv2.circle(img, (ex - 3, scy - int(unit * 0.09)), max(2, unit // 18), (255, 255, 255), -1, cv2.LINE_AA)
        _draw_mouth(scx, scy + int(unit * 0.20), int(unit * 0.32), lip_open)
    elif subject == "rocket":
        ry = int(rh * (0.56 - 0.08 * math.sin(t_local * 2.2)))
        # Flame
        fl = int(unit * (0.75 + 0.35 * abs(math.sin(t_local * 18.0))))
        f_pts = np.array([[scx - unit // 3, ry + int(unit * 0.7)],
                          [scx + unit // 3, ry + int(unit * 0.7)],
                          [scx, ry + int(unit * 0.7) + fl]], np.int32)
        cv2.fillPoly(img, [f_pts], (60, 180, 255), cv2.LINE_AA)
        # Fins & Hull
        for sgn in (-1, 1):
            fp = np.array([[scx + sgn * int(unit * 0.4), ry + int(unit * 0.2)],
                           [scx + sgn * int(unit * 0.85), ry + int(unit * 0.78)],
                           [scx + sgn * int(unit * 0.35), ry + int(unit * 0.68)]], np.int32)
            cv2.fillPoly(img, [fp], (95, 85, 245), cv2.LINE_AA)
        cv2.ellipse(img, (scx, ry), (int(unit * 0.46), int(unit * 0.92)), 0, 0, 360, (242, 244, 250), -1, cv2.LINE_AA)
        cv2.circle(img, (scx, ry - int(unit * 0.12)), int(unit * 0.22), (245, 200, 90), -1, cv2.LINE_AA)
        cv2.circle(img, (scx, ry - int(unit * 0.12)), int(unit * 0.22), (95, 95, 115), 3, cv2.LINE_AA)
    elif subject == "hero":
        # Dramatic stylized anime/2D hero bust with flowing scarf
        cape_pts = np.array([
            [scx - int(unit * 0.35), scy + int(unit * 0.05)],
            [scx + int(unit * 1.15), scy - int(unit * 0.12 + math.sin(t_local * 7.5) * 18)],
            [scx + int(unit * 1.32), scy + int(unit * 0.24 + math.cos(t_local * 6.5) * 16)],
            [scx - int(unit * 0.20), scy + int(unit * 0.32)],
        ], np.int32)
        cv2.fillPoly(img, [cape_pts], accent, cv2.LINE_AA)
        cv2.ellipse(img, (scx, scy + int(unit * 0.62)), (int(unit * 0.70), int(unit * 0.65)), 0, 0, 360, (38, 34, 58), -1, cv2.LINE_AA)
        cv2.circle(img, (scx, scy - int(unit * 0.22)), int(unit * 0.44), (205, 222, 250), -1, cv2.LINE_AA)
        # Hair silhouette
        hair = np.array([
            [scx - int(unit * 0.50), scy - int(unit * 0.26)],
            [scx - int(unit * 0.36), scy - int(unit * 0.76)],
            [scx + int(unit * 0.06), scy - int(unit * 0.82)],
            [scx + int(unit * 0.48), scy - int(unit * 0.64)],
            [scx + int(unit * 0.52), scy - int(unit * 0.18)],
            [scx + int(unit * 0.18), scy - int(unit * 0.42)],
            [scx - int(unit * 0.14), scy - int(unit * 0.36)],
        ], np.int32)
        cv2.fillPoly(img, [hair], (32, 26, 48), cv2.LINE_AA)
        eh = max(2, int(unit * 0.11 * blink))
        for sgn in (-1, 1):
            cv2.ellipse(img, (scx + sgn * int(unit * 0.17), scy - int(unit * 0.22)),
                        (int(unit * 0.10), eh), 0, 0, 360, (245, 225, 110), -1, cv2.LINE_AA)
        _draw_mouth(scx, scy - int(unit * 0.02), int(unit * 0.22), lip_open)
    else:
        # Adorable glowing fluffy round creature (with squash & stretch + huge sparkly eyes!)
        sq = 1.0 + 0.04 * math.sin(t_local * 4.2)
        rx, ry = int(unit * 0.86 * sq), int(unit * 0.78 / sq)
        col_body = (242, 218, 200) if setting != "cyber" else (210, 175, 248)
        cv2.ellipse(img, (scx, scy), (rx, ry), 0, 0, 360, col_body, -1, cv2.LINE_AA)
        # Little ears
        for sgn in (-1, 1):
            cv2.ellipse(img, (scx + sgn * int(rx * 0.62), scy - int(ry * 0.78)),
                        (int(unit * 0.22), int(unit * 0.34)), sgn * 18, 0, 360, col_body, -1, cv2.LINE_AA)
        eh = max(2, int(unit * 0.19 * blink))
        for sgn in (-1, 1):
            ex = scx + sgn * int(unit * 0.28)
            ey = scy - int(unit * 0.08)
            cv2.ellipse(img, (ex, ey), (int(unit * 0.15), eh), 0, 0, 360, (28, 22, 42), -1, cv2.LINE_AA)
            if blink > 0.5:
                cv2.circle(img, (ex - 4, ey - 5), max(3, unit // 14), (255, 255, 255), -1, cv2.LINE_AA)
                cv2.circle(img, (ex + 4, ey + 4), max(2, unit // 26), (255, 240, 255), -1, cv2.LINE_AA)
            cv2.circle(img, (scx + sgn * int(unit * 0.45), scy + int(unit * 0.14)), max(5, unit // 9), (185, 165, 252), -1, cv2.LINE_AA)
        _draw_mouth(scx, scy + int(unit * 0.22), int(unit * 0.34), lip_open)
        if ink_w:
            cv2.ellipse(img, (scx, scy), (rx, ry), 0, 0, 360, ink_col, ink_w, cv2.LINE_AA)

    # Blooming pink flower prop if mentioned in prompt!
    if sem["has_flower"]:
        fx = int(rw * 0.72) if subject != "flower" else scx
        fy = int(rh * 0.60) if subject != "flower" else scy - int(unit * 0.2)
        bloom = 0.55 + 0.45 * min(1.0, p * 1.4)
        cv2.line(img, (fx, int(rh * 0.78)), (fx, fy), (68, 178, 86), max(4, unit // 14), cv2.LINE_AA)
        pr = int(unit * 0.28 * bloom)
        for pi in range(6):
            ang = pi * math.pi / 3.0 + t_local * 0.35
            px = int(fx + math.cos(ang) * pr * 0.9)
            py = int(fy + math.sin(ang) * pr * 0.9)
            cv2.circle(img, (px, py), max(5, int(pr * 0.65)), (178, 118, 255), -1, cv2.LINE_AA)
        cv2.circle(img, (fx, fy), max(5, int(pr * 0.52)), (110, 235, 255), -1, cv2.LINE_AA)

    # 3. Animated Particles (sparkly pollen, bokeh, bubbles, rain, snow, stars)
    for (px0, py0, spd, sz, ph) in rng_particles:
        if sem["has_rain"]:
            rx = int(((px0 - t_local * spd * 0.25) % 1.0) * rw)
            ry = int(((py0 + t_local * spd * 2.2) % 1.0) * rh)
            cv2.line(img, (rx, ry), (rx - 4, ry + int(14 * sz)), (245, 225, 160), 1, cv2.LINE_AA)
        elif sem["has_snow"]:
            sx = int(((px0 + math.sin(t_local * 1.6 + ph) * 0.04) % 1.0) * rw)
            sy = int(((py0 + t_local * spd * 0.35) % 1.0) * rh)
            cv2.circle(img, (sx, sy), max(2, int(sz * 3.5)), (248, 250, 255), -1, cv2.LINE_AA)
        elif setting == "ocean":
            bx = int(((px0 + math.sin(t_local * 2.2 + ph) * 0.025) % 1.0) * rw)
            by = int(((py0 - t_local * spd * 0.38) % 1.0) * rh)
            cv2.circle(img, (bx, by), max(2, int(sz * 4.5)), (235, 250, 255), 1, cv2.LINE_AA)
        elif setting == "space":
            sx, sy = int(px0 * rw), int(py0 * rh)
            tw = 0.55 + 0.45 * math.sin(t_local * 4.5 + ph)
            c = int(255 * tw)
            cv2.circle(img, (sx, sy), max(1, int(sz * 2.2)), (c, c, min(255, c + 15)), -1, cv2.LINE_AA)
        else:
            sx = int(((px0 + math.sin(t_local * 1.1 + ph) * 0.04) % 1.0) * rw)
            sy = int(((py0 - t_local * spd * 0.22) % 1.0) * rh)
            col = (195, 240, 255) if (int(ph * 10) % 2 == 0) else accent
            cv2.circle(img, (sx, sy), max(2, int(sz * 4.0)), col, -1, cv2.LINE_AA)

    # 4. Style-specific post-processing (cached masks/grain, fast downsampled wash)
    if eff_style == "pixel":
        pw, ph = max(48, rw // 6), max(48, rh // 6)
        tiny = cv2.resize(img, (pw, ph), interpolation=cv2.INTER_AREA)
        tiny = (tiny // 32) * 32 + 16
        img = cv2.resize(tiny, (rw, rh), interpolation=cv2.INTER_NEAREST)
        img[::4, :, :] = ((img[::4, :, :].astype(np.uint16) * 224) >> 8).astype(np.uint8)
    elif eff_style == "claymation":
        grain = _get_clay_grain(rw, rh, int(t_local * 6))
        img = np.clip(img.astype(np.int16) + grain, 0, 255).astype(np.uint8)
    elif eff_style in ("3d", "cyberpunk") or profile == "cinema":
        vig = _get_vignette_mask(rw, rh)
        img = (img.astype(np.float32) * vig).astype(np.uint8)
    elif eff_style == "watercolor":
        sm = cv2.resize(img, (max(32, rw // 2), max(32, rh // 2)), interpolation=cv2.INTER_AREA)
        sm = cv2.GaussianBlur(sm, (0, 0), 1.8)
        up = cv2.resize(sm, (rw, rh), interpolation=cv2.INTER_LINEAR)
        img = cv2.addWeighted(img, 0.88, up, 0.16, 4)

    return img


def _blend_transition(frame_a, frame_b, alpha, kind="crossfade"):
    import cv2
    import numpy as np
    a = max(0.0, min(1.0, float(alpha)))
    if kind == "cut":
        return frame_b if a >= 0.5 else frame_a
    if kind == "flash":
        if a < 0.5:
            return cv2.addWeighted(frame_a, 1.0 - a * 2.0, np.full_like(frame_a, 255), a * 2.0, 0)
        k = (a - 0.5) * 2.0
        return cv2.addWeighted(np.full_like(frame_b, 255), 1.0 - k, frame_b, k, 0)
    if kind == "wipe":
        w = frame_a.shape[1]
        cut = max(0, min(w, int(round(w * a))))
        out = frame_a.copy()
        if cut > 0:
            out[:, :cut] = frame_b[:, :cut]
        return out
    if kind == "zoom":
        h, w = frame_a.shape[:2]
        src = frame_a if a < 0.5 else frame_b
        z = 1.0 + (a * 0.45 if a < 0.5 else (1.0 - a) * 0.45)
        nw, nh = max(16, int(w / z)), max(16, int(h / z))
        x0, y0 = (w - nw) // 2, (h - nh) // 2
        zoomed = cv2.resize(src[y0:y0 + nh, x0:x0 + nw], (w, h), interpolation=cv2.INTER_LINEAR)
        return cv2.addWeighted(zoomed, 0.75, frame_b if a >= 0.5 else frame_a, 0.25, 0)
    return cv2.addWeighted(frame_a, 1.0 - a, frame_b, a, 0)


# --------------------------------------------------------------------------- #
# Free Keyless AI Keyframe Fetchers (Pollinations Classic + Local SD WebUI)
# --------------------------------------------------------------------------- #
def _keyframe_cache_dir():
    d = os.path.join(tempfile.gettempdir(), "clipforge_kf_cache")
    os.makedirs(d, exist_ok=True)
    return d


def _prune_kf_cache(cache_dir, max_files=40):
    try:
        entries = [
            (e.stat(follow_symlinks=False).st_mtime, e.path)
            for e in os.scandir(cache_dir)
            if e.is_file(follow_symlinks=False) and e.name.endswith((".jpg", ".png"))
        ]
        if len(entries) > max_files:
            entries.sort()
            for _mt, fp in entries[: len(entries) - max_files]:
                try:
                    os.remove(fp)
                except OSError:
                    pass
    except OSError:
        pass


def _pollinations_dims(aspect="9:16"):
    """Fit aspect ratio inside the anonymous Pollinations 768x768 pixel-area limit."""
    rw, rh = (ANIM_ASPECTS.get(aspect) or ANIM_ASPECTS["9:16"])["ratio"]
    max_area = 768 * 768
    sc = math.sqrt(max_area / float(rw * rh))
    w = max(256, int(round(rw * sc / 16.0)) * 16)
    h = max(256, int(round(rh * sc / 16.0)) * 16)
    while w * h > max_area and w > 256 and h > 256:
        if w >= h:
            w -= 16
        else:
            h -= 16
    return w, h


def _is_valid_image_bytes(data):
    if not data or len(data) < 1024:
        return False
    # JPEG, PNG, or WebP header magic
    return (
        data.startswith(b"\xff\xd8\xff")
        or data.startswith(b"\x89PNG\r\n\x1a\n")
        or (data.startswith(b"RIFF") and data[8:12] == b"WEBP")
    )


def _fetch_pollinations_keyframe(prompt, style, aspect, seed, out_img, logf=print, cancel_event=None):
    """Fetch a free keyless AI keyframe via Pollinations anonymous endpoint (cached, safe fallback)."""
    global _POLLINATIONS_SKIP_UNTIL
    if cancel_event is not None and cancel_event.is_set():
        raise InterruptedError("Cancelled by user.")
    w, h = _pollinations_dims(aspect)
    styled = enhance_animation_prompt(prompt, style=style, camera="static")[:420]
    ckey = hashlib.sha256(f"{styled}|{w}x{h}|{seed}".encode("utf-8")).hexdigest()[:20]
    cdir = _keyframe_cache_dir()
    cached = os.path.join(cdir, f"kf_{ckey}.jpg")
    if os.path.isfile(cached) and os.path.getsize(cached) > 1024:
        shutil.copy2(cached, out_img)
        logf("Reused cached free AI keyframe (0 ms).")
        return out_img

    with _POLLINATIONS_LOCK:
        wait_rem = _POLLINATIONS_SKIP_UNTIL - time.monotonic()
        if wait_rem > 0:
            logf(f"Free public keyframe rate-limit cooldown ({int(wait_rem)}s left) - using local Cinema Director.")
            return None

    eng.ensure_ssl_certs()
    q_prompt = urllib.parse.quote(styled, safe="")
    url = f"https://image.pollinations.ai/prompt/{q_prompt}?width={w}&height={h}&seed={int(seed)}&safe=false"
    req = urllib.request.Request(
        url,
        headers={"User-Agent": f"ClipForge/{eng.APP_VERSION}", "Accept": "image/*"},
        method="GET",
    )
    logf(f"Fetching free keyless AI keyframe ({w}x{h})...")
    try:
        with urllib.request.urlopen(req, timeout=18) as resp:
            ctype = (resp.headers.get("Content-Type") or "").lower()
            data = resp.read(12 * 1024 * 1024)
        if "image" not in ctype or not _is_valid_image_bytes(data):
            logf("Public keyframe endpoint returned non-image response - using local Cinema Director.")
            return None
        tmp_c = cached + ".part"
        with open(tmp_c, "wb") as fh:
            fh.write(data)
        os.replace(tmp_c, cached)
        shutil.copy2(cached, out_img)
        _prune_kf_cache(cdir)
        logf(f"Free AI keyframe ready ({len(data) // 1024} KB).")
        return out_img
    except urllib.error.HTTPError as he:
        retry_s = 50.0
        try:
            ra = he.headers.get("Retry-After")
            if ra and str(ra).strip().isdigit():
                retry_s = max(15.0, min(180.0, float(int(ra))))
        except Exception:
            pass
        if he.code in (402, 429, 503):
            with _POLLINATIONS_LOCK:
                _POLLINATIONS_SKIP_UNTIL = time.monotonic() + retry_s
        logf(f"Free public keyframe busy (HTTP {he.code}) - using local Cinema Director.")
        return None
    except Exception as e:
        with _POLLINATIONS_LOCK:
            _POLLINATIONS_SKIP_UNTIL = time.monotonic() + 30.0
        logf(f"Free public keyframe unavailable ({str(e)[:90]}) - using local Cinema Director.")
        return None


def _fetch_local_sd_keyframe(prompt, style, aspect, seed, out_img, base_url="http://127.0.0.1:7860", logf=print):
    """Use a user's running local Automatic1111/Forge WebUI (zero API key), or return None."""
    probe_url = base_url.rstrip("/") + "/sdapi/v1/sd-models"
    try:
        with urllib.request.urlopen(probe_url, timeout=1.2) as r:
            if r.status != 200:
                return None
    except Exception:
        logf("Local SD WebUI (127.0.0.1:7860) not detected - using local Cinema Director.")
        return None

    w, h = _pollinations_dims(aspect)
    body = json.dumps({
        "prompt": enhance_animation_prompt(prompt, style=style, camera="static")[:1000],
        "negative_prompt": "blurry, low quality, distorted, watermark, text",
        "width": w,
        "height": h,
        "steps": 18,
        "cfg_scale": 6.5,
        "seed": int(seed),
    }).encode("utf-8")
    req = urllib.request.Request(
        base_url.rstrip("/") + "/sdapi/v1/txt2img",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    logf(f"Generating keyframe on local SD WebUI ({w}x{h})...")
    try:
        with urllib.request.urlopen(req, timeout=90) as resp:
            res = json.loads(resp.read().decode("utf-8"))
        imgs = res.get("images") or []
        if not imgs:
            return None
        raw = base64.b64decode(imgs[0].split(",", 1)[-1])
        if not _is_valid_image_bytes(raw):
            return None
        with open(out_img, "wb") as fh:
            fh.write(raw)
        logf("Local SD WebUI keyframe ready.")
        return out_img
    except Exception as e:
        logf(f"Local SD WebUI fallback ({str(e)[:90]}) - using local Cinema Director.")
        return None


# --------------------------------------------------------------------------- #
# Optional BYOK External Cloud Helpers (OpenAI keyframe / fal.ai queue API)
# --------------------------------------------------------------------------- #
def _fetch_openai_keyframe(prompt, style, aspect, api_key, out_png, logf=print):
    """Generate a single AI start-frame with user's OpenAI API key for local cinema animation."""
    eng.ensure_ssl_certs()
    styled_prompt = enhance_animation_prompt(prompt, style=style, camera="static")
    size = "1024x1792" if aspect in ("9:16", "3:4") else ("1792x1024" if aspect in ("16:9", "21:9", "4:3") else "1024x1024")
    payload = json.dumps({
        "model": "dall-e-3",
        "prompt": styled_prompt[:3800],
        "n": 1,
        "size": size,
        "response_format": "b64_json",
    }).encode("utf-8")
    req = urllib.request.Request(
        "https://api.openai.com/v1/images/generations",
        data=payload,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    logf("Requesting AI keyframe from OpenAI (user API key)...")
    with urllib.request.urlopen(req, timeout=90) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    b64 = data["data"][0]["b64_json"]
    with open(out_png, "wb") as fh:
        fh.write(base64.b64decode(b64))
    return out_png


def _fetch_fal_video(model_info, prompt, style, aspect, duration, ref_img_path, api_key, out_mp4,
                     logf=print, cancel_event=None):
    """Submit and poll a fal.ai video generation job using the user's own API key."""
    eng.ensure_ssl_certs()
    endpoint = model_info["fal_i2v_endpoint"] if (ref_img_path and os.path.isfile(ref_img_path)) else model_info["fal_endpoint"]
    body = {
        "prompt": enhance_animation_prompt(prompt, style=style),
        "aspect_ratio": aspect if aspect in ("16:9", "9:16", "1:1") else "9:16",
        "duration": "5" if float(duration or 5) <= 6 else "10",
    }
    if ref_img_path and os.path.isfile(ref_img_path):
        ext = os.path.splitext(ref_img_path)[1].lower().lstrip(".") or "png"
        mime = "image/jpeg" if ext in ("jpg", "jpeg") else f"image/{ext}"
        with open(ref_img_path, "rb") as fh:
            body["image_url"] = f"data:{mime};base64,{base64.b64encode(fh.read()).decode('ascii')}"
    req = urllib.request.Request(
        f"https://queue.fal.run/{endpoint}",
        data=json.dumps(body).encode("utf-8"),
        headers={"Authorization": f"Key {api_key}", "Content-Type": "application/json"},
        method="POST",
    )
    logf(f"Submitting cloud job to {model_info['name']}...")
    with urllib.request.urlopen(req, timeout=45) as resp:
        queued = json.loads(resp.read().decode("utf-8"))
    status_url = queued.get("status_url")
    result_url = queued.get("response_url")
    if not status_url or not result_url:
        raise RuntimeError("Unexpected response from fal.ai queue endpoint.")

    deadline = time.monotonic() + 360.0
    while time.monotonic() < deadline:
        if cancel_event is not None and cancel_event.is_set():
            raise InterruptedError("Cancelled by user.")
        sreq = urllib.request.Request(status_url, headers={"Authorization": f"Key {api_key}"})
        with urllib.request.urlopen(sreq, timeout=25) as sresp:
            st = json.loads(sresp.read().decode("utf-8"))
        if st.get("status") == "COMPLETED":
            break
        if st.get("status") in ("FAILED", "CANCELLED"):
            raise RuntimeError(f"Cloud video job failed: {st.get('error') or st.get('status')}")
        time.sleep(3.0)

    rreq = urllib.request.Request(result_url, headers={"Authorization": f"Key {api_key}"})
    with urllib.request.urlopen(rreq, timeout=45) as rresp:
        res = json.loads(rresp.read().decode("utf-8"))
    vid_url = ((res.get("video") or {}).get("url")) if isinstance(res.get("video"), dict) else None
    if not vid_url:
        raise RuntimeError("Cloud model completed without returning a video URL.")
    logf("Downloading generated cloud animation MP4...")
    with urllib.request.urlopen(vid_url, timeout=120) as vresp, open(out_mp4, "wb") as fh:
        shutil.copyfileobj(vresp, fh)
    return out_mp4


# --------------------------------------------------------------------------- #
# Main Multi-Scene AI Animation Generator Pipeline
# --------------------------------------------------------------------------- #
def normalize_animation_request(payload):
    """Validate & normalize an animation studio generation payload."""
    if not isinstance(payload, dict):
        raise ValueError("Invalid animation payload.")
    style = str(payload.get("style") or "3d").strip().lower()
    if style not in ANIMATION_STYLE_IDS:
        style = "3d"
    model = str(payload.get("model") or "forge-ultra").strip().lower()
    if model not in ANIMATION_MODEL_MAP and model not in _OPTIONAL_CLOUD_MODELS:
        model = "forge-ultra"
    aspect = str(payload.get("aspect") or "9:16").strip()
    if aspect not in ANIM_ASPECTS:
        aspect = "9:16"
    resolution = str(payload.get("resolution") or "1080p").strip().lower()
    if resolution not in ANIM_RESOLUTIONS:
        resolution = "1080p"
    fps_raw = payload.get("fps")
    fps = int(fps_raw) if str(fps_raw or "").isdigit() else (12 if style == "claymation" else 24)
    if fps not in (12, 24, 30, 60):
        fps = 24
    camera = str(payload.get("camera") or "auto").strip().lower()
    if camera not in CAMERA_MOTION_IDS:
        camera = "auto"
    soundtrack = str(payload.get("soundtrack") or "cozy").strip().lower()
    if soundtrack not in SOUNDTRACK_IDS:
        soundtrack = "cozy"
    voice = str(payload.get("voice") or "none").strip()
    if voice not in NARRATOR_MAP:
        voice = "none"
    voice_speed = max(0.7, min(1.5, float(payload.get("voice_speed") or 1.0)))
    voice_pitch = max(-12, min(12, int(round(float(payload.get("voice_pitch") or 0)))))
    motion_intensity = max(0.0, min(1.0, float(payload.get("motion_intensity") if payload.get("motion_intensity") is not None else 0.6)))
    caption_style = str(payload.get("caption_style") or "bold").strip().lower()
    if caption_style not in eng.CAPTION_STYLES:
        caption_style = "bold"
    lip_sync = bool(payload.get("lip_sync", True))
    auto_fit_voice = bool(payload.get("auto_fit_voice", True))
    use_brand_logo = bool(payload.get("use_brand_logo", False))
    seed_raw = payload.get("seed")
    if seed_raw in (None, "", "auto"):
        seed = secrets.randbelow(899999) + 100000
    else:
        seed = abs(int(seed_raw)) % 99999999

    prompt = str(payload.get("prompt") or "").strip()
    narration = str(payload.get("narration") or "").strip()
    default_dur = max(3.0, min(30.0, float(payload.get("duration") or 8.0)))
    ref_image = str(payload.get("ref_image_path") or "").strip()
    if ref_image and not os.path.isfile(ref_image):
        ref_image = ""

    raw_scenes = payload.get("scenes")
    scenes = []
    if isinstance(raw_scenes, list) and raw_scenes:
        for sc in raw_scenes[:10]:
            if not isinstance(sc, dict):
                continue
            sp = str(sc.get("prompt") or "").strip()
            sn = str(sc.get("narration") or "").strip()
            if not sp and not sn and not sc.get("ref_image_path"):
                continue
            s_style = str(sc.get("style") or style).strip().lower()
            if s_style not in ANIMATION_STYLE_IDS:
                s_style = style
            s_cam = str(sc.get("camera") or camera).strip().lower()
            if s_cam not in CAMERA_MOTION_IDS:
                s_cam = camera
            s_tr = str(sc.get("transition") or "crossfade").strip().lower()
            if s_tr not in SCENE_TRANSITION_IDS:
                s_tr = "crossfade"
            s_dur = max(2.5, min(20.0, float(sc.get("duration") or 5.0)))
            s_ref = str(sc.get("ref_image_path") or ref_image or "").strip()
            if s_ref and not os.path.isfile(s_ref):
                s_ref = ""
            scenes.append({
                "prompt": sp or prompt or "Animated scene",
                "narration": sn,
                "style": s_style,
                "camera": s_cam,
                "transition": s_tr,
                "duration": s_dur,
                "ref_image_path": s_ref,
            })
    if not scenes:
        if not prompt and not ref_image and style != "logo":
            raise ValueError("Please describe your animation prompt (or upload a reference image) first.")
        scenes = [{
            "prompt": prompt or "Cinematic stylized animation",
            "narration": narration,
            "style": style,
            "camera": camera,
            "transition": "cut",
            "duration": default_dur,
            "ref_image_path": ref_image,
        }]

    title = str(payload.get("title") or "").strip()
    if not title:
        words = (prompt or scenes[0]["prompt"]).split()[:6]
        title = " ".join(words).strip(".,!?") or "AI Animation"

    return {
        "title": title[:64],
        "prompt": prompt or scenes[0]["prompt"],
        "narration": narration,
        "style": style,
        "model": model,
        "aspect": aspect,
        "resolution": resolution,
        "fps": fps,
        "camera": camera,
        "soundtrack": soundtrack,
        "voice": voice,
        "voice_speed": voice_speed,
        "voice_pitch": voice_pitch,
        "motion_intensity": motion_intensity,
        "caption_style": caption_style,
        "lip_sync": lip_sync,
        "auto_fit_voice": auto_fit_voice,
        "use_brand_logo": use_brand_logo,
        "seed": seed,
        "scenes": scenes,
    }


def generate_animation_video(payload, outdir, brand_kit=None, logf=print, progress_cb=None, cancel_event=None):
    """End-to-end AI Animation Studio renderer -> MP4 + optional .SRT + viral caption .TXT + thumb."""
    import cv2
    import numpy as np

    cfg = normalize_animation_request(payload)
    os.makedirs(outdir, exist_ok=True)
    ff = eng.get_ffmpeg()
    kit = dict(eng.DEFAULT_BRAND_KIT)
    if brand_kit:
        kit.update(brand_kit)

    out_w, out_h = get_anim_size(cfg["aspect"], cfg["resolution"])
    # Internal render resolution for fast smooth synthesis (then crisp Lanczos + unsharp upscale to 1080p/2K/4K!)
    max_work_long = 960
    scale_work = min(1.0, max_work_long / float(max(out_w, out_h)))
    work_w = max(160, (int(round(out_w * scale_work)) // 2) * 2)
    work_h = max(160, (int(round(out_h * scale_work)) // 2) * 2)
    fps = cfg["fps"]
    sr = 24000
    scenes = cfg["scenes"]
    model_id = cfg["model"]
    keys = load_ai_keys(masked=False)

    # Zero-API-key guarantee: never fail when no cloud key is present!
    if model_id in _OPTIONAL_CLOUD_MODELS:
        opt_info = _OPTIONAL_CLOUD_MODELS[model_id]
        req_key = opt_info.get("requires_key")
        api_key = keys.get(req_key, "") if req_key else ""
        if api_key:
            model_info = opt_info
        else:
            logf(f"No {req_key.upper()} key set for {opt_info['name']} - rendering free with AI Cinema Keyframe (no key needed).")
            model_info = ANIMATION_MODEL_MAP["ai-keyframe-free"]
            api_key = ""
    else:
        model_info = ANIMATION_MODEL_MAP.get(model_id, ANIMATION_MODEL_MAP["forge-ultra"])
        api_key = ""

    render_profile = model_info.get("profile") or "ultra"
    engine_used = model_info["id"]

    tmpdir = tempfile.mkdtemp(prefix="clipforge_anim_")
    try:
        # 1. Optional AI keyframe / cloud video acquisition (all keyless paths auto-fallback!)
        cloud_video_path = None
        if model_info["provider"] == "fal" and api_key:
            if progress_cb:
                progress_cb(10, f"Generating via {model_info['name']}...")
            try:
                cloud_video_path = os.path.join(tmpdir, "cloud_raw.mp4")
                _fetch_fal_video(
                    model_info, scenes[0]["prompt"], scenes[0]["style"], cfg["aspect"],
                    scenes[0]["duration"], scenes[0].get("ref_image_path"), api_key,
                    cloud_video_path, logf=logf, cancel_event=cancel_event,
                )
            except InterruptedError:
                raise
            except Exception as ce:
                logf(f"Cloud video fallback ({str(ce)[:100]}) - continuing locally with Cinema Director.")
                cloud_video_path = None
                render_profile = "cinema"
                engine_used = "forge-cinema"
        elif model_info["provider"] == "openai" and api_key:
            for si, sc in enumerate(scenes):
                if sc.get("ref_image_path"):
                    continue
                if progress_cb:
                    progress_cb(8 + int(si * 12 / max(1, len(scenes))), f"Generating OpenAI keyframe {si+1}/{len(scenes)}...")
                kf = os.path.join(tmpdir, f"kf_{si}.png")
                try:
                    _fetch_openai_keyframe(sc["prompt"], sc["style"], cfg["aspect"], api_key, kf, logf=logf)
                    sc["ref_image_path"] = kf
                except Exception as oe:
                    logf(f"OpenAI keyframe fallback ({str(oe)[:90]}) - using local Cinema Director.")
                    engine_used = "forge-cinema"
                    break
        elif model_info["provider"] == "pollinations":
            got_any_kf = False
            for si, sc in enumerate(scenes):
                if sc.get("ref_image_path") or sc.get("style") == "logo":
                    continue
                if progress_cb:
                    progress_cb(8 + int(si * 10 / max(1, len(scenes))), f"Fetching free AI keyframe {si+1}/{len(scenes)}...")
                kf = os.path.join(tmpdir, f"kf_{si}.jpg")
                res_kf = _fetch_pollinations_keyframe(
                    sc["prompt"], sc["style"], cfg["aspect"], cfg["seed"] + si * 97,
                    kf, logf=logf, cancel_event=cancel_event,
                )
                if res_kf:
                    sc["ref_image_path"] = res_kf
                    got_any_kf = True
                else:
                    # Respect anonymous rate limit on remaining scenes without stalling
                    break
            if not got_any_kf:
                engine_used = "forge-cinema"
        elif model_info["provider"] == "local-sd":
            got_any_sd = False
            for si, sc in enumerate(scenes):
                if sc.get("ref_image_path") or sc.get("style") == "logo":
                    continue
                if progress_cb:
                    progress_cb(8 + int(si * 10 / max(1, len(scenes))), f"Local SD keyframe {si+1}/{len(scenes)}...")
                kf = os.path.join(tmpdir, f"sd_{si}.png")
                res_kf = _fetch_local_sd_keyframe(
                    sc["prompt"], sc["style"], cfg["aspect"], cfg["seed"] + si * 97, kf, logf=logf,
                )
                if res_kf:
                    sc["ref_image_path"] = res_kf
                    got_any_sd = True
                else:
                    break
            if not got_any_sd:
                engine_used = "forge-cinema"

        # 2. Voiceover narration (parallel across storyboard scenes, graceful offline degradation!)
        if progress_cb:
            progress_cb(18, "Synthesizing voiceover narration...")
        voice_engine_used = "none"
        scene_voices = []
        any_scene_narr = any(sc.get("narration") for sc in scenes)
        full_script_only = (not any_scene_narr) and bool(cfg["narration"])

        if cfg["voice"] != "none":
            if full_script_only:
                vwav = os.path.join(tmpdir, "voice_full.wav")
                logf(f"Synthesizing voiceover ({cfg['voice']})...")
                try:
                    _, vdur, vwords, veng = synthesize_voiceover(
                        cfg["narration"], cfg["voice"], vwav,
                        rate=cfg["voice_speed"], pitch_hz=cfg["voice_pitch"],
                        logf=logf, cancel_event=cancel_event,
                    )
                    voice_engine_used = veng
                    vdata, _ = eng.read_wav_mono(vwav)
                    cur_total = sum(sc["duration"] for sc in scenes)
                    if cfg["auto_fit_voice"] and vdur + 0.5 > cur_total:
                        ratio = (vdur + 0.6) / max(0.5, cur_total)
                        for sc in scenes:
                            sc["duration"] = round(sc["duration"] * ratio, 2)
                    scene_voices = [("FULL", vdata, vdur, vwords)]
                except InterruptedError:
                    raise
                except Exception as ve:
                    logf(f"Voiceover skipped ({str(ve)[:100]}) - keeping soundtrack & timed captions.")
                    cur_total = sum(sc["duration"] for sc in scenes)
                    est_words = _estimate_word_timings(cfg["narration"], max(1.5, cur_total - 0.4))
                    scene_voices = [("FULL", np.zeros(1, dtype=np.float32), 0.0, est_words)]
            elif any_scene_narr:
                def _do_scene_voice(si_sc):
                    si, sc = si_sc
                    ntxt = sc.get("narration", "").strip()
                    if not ntxt:
                        return (si, None, 0.0, [], "none")
                    vwav = os.path.join(tmpdir, f"voice_{si}.wav")
                    try:
                        _, vdur, vwords, veng = synthesize_voiceover(
                            ntxt, cfg["voice"], vwav,
                            rate=cfg["voice_speed"], pitch_hz=cfg["voice_pitch"],
                            logf=logf, cancel_event=cancel_event,
                        )
                        vdata, _ = eng.read_wav_mono(vwav)
                        return (si, vdata, vdur, vwords, veng)
                    except InterruptedError:
                        raise
                    except Exception as ve:
                        logf(f"Scene {si+1} voiceover skipped ({str(ve)[:90]}) - keeping timed captions.")
                        est = _estimate_word_timings(ntxt, max(1.2, sc["duration"] - 0.3))
                        return (si, None, 0.0, est, "none")

                n_jobs = sum(1 for sc in scenes if sc.get("narration", "").strip())
                logf(f"Synthesizing voiceover for {n_jobs} scene(s) ({cfg['voice']})...")
                if n_jobs > 1:
                    results_map = {}
                    with concurrent.futures.ThreadPoolExecutor(max_workers=min(3, n_jobs)) as ex:
                        futs = {ex.submit(_do_scene_voice, (si, sc)): si for si, sc in enumerate(scenes)}
                        for fut in concurrent.futures.as_completed(futs):
                            si, vdata, vdur, vwords, veng = fut.result()
                            results_map[si] = (si, vdata, vdur, vwords, veng)
                    ordered = [results_map[i] for i in range(len(scenes))]
                else:
                    ordered = [_do_scene_voice((si, sc)) for si, sc in enumerate(scenes)]

                for si, vdata, vdur, vwords, veng in ordered:
                    if veng != "none":
                        voice_engine_used = veng
                    if vdata is not None and cfg["auto_fit_voice"] and vdur + 0.4 > scenes[si]["duration"]:
                        scenes[si]["duration"] = round(vdur + 0.45, 2)
                    scene_voices.append((si, vdata, vdur, vwords))

        # Build master audio timeline (voiceover + sidechain-ducked soundtrack + transition whooshes)
        trans_len = 0.45
        scene_spans = []
        cursor = 0.0
        trans_times = []
        for si, sc in enumerate(scenes):
            dur_s = max(2.0, float(sc["duration"]))
            if si > 0 and sc.get("transition") != "cut":
                cursor = max(0.0, cursor - min(trans_len, dur_s * 0.25))
                trans_times.append(cursor + trans_len * 0.5)
            scene_spans.append((cursor, cursor + dur_s, sc))
            cursor += dur_s
        total_dur = max(2.0, cursor)
        total_samples = max(1, int(round(total_dur * sr)))
        voice_track = np.zeros(total_samples, dtype=np.float32)
        all_words = []

        if scene_voices and scene_voices[0][0] == "FULL":
            _, vdata, _vdur, vwords = scene_voices[0]
            off_s = 0.15
            a = int(off_s * sr)
            b = min(total_samples, a + len(vdata))
            if b > a:
                voice_track[a:b] += vdata[:b - a]
            all_words = [(round(ws + off_s, 3), round(we + off_s, 3), wt) for ws, we, wt in vwords]
        else:
            for item in scene_voices:
                si, vdata, _vdur, vwords = item
                sc_start = scene_spans[si][0] + 0.15
                if vdata is not None and len(vdata) > 0:
                    a = int(sc_start * sr)
                    b = min(total_samples, a + len(vdata))
                    if b > a:
                        voice_track[a:b] += vdata[:b - a]
                if vwords:
                    all_words.extend((round(ws + sc_start, 3), round(we + sc_start, 3), wt) for ws, we, wt in vwords)

        music_track = _build_soundtrack(cfg["soundtrack"], total_dur, sr=sr,
                                        seed=cfg["seed"], transition_times=trans_times)
        has_voice = bool(np.any(np.abs(voice_track) > 1e-4))
        has_music = bool(np.any(np.abs(music_track) > 1e-4))
        has_audio = has_voice or has_music

        mix_wav = os.path.join(tmpdir, "mix.wav")
        if has_audio:
            if has_voice and has_music:
                # Smooth sidechain ducking under narrator voice
                win = max(64, int(0.12 * sr))
                ker = np.ones(win, dtype=np.float32) / float(win)
                v_env = np.convolve(np.abs(voice_track), ker, mode="same")
                duck = np.clip(1.0 - np.clip(v_env * 9.0, 0.0, 0.72), 0.28, 1.0)
                mix = voice_track * 0.92 + music_track * duck * 0.62
            elif has_voice:
                mix = voice_track * 0.95
            else:
                mix = music_track
            _write_wav_mono(mix_wav, mix, sr=sr)

        # Build optional burned-in ASS captions synced word-by-word to narrator!
        ass_path = None
        if cfg["caption_style"] != "off" and all_words:
            ass_path = os.path.join(tmpdir, "captions.ass")
            eng.build_ass(
                all_words, 0.0, total_dur, ass_path,
                style=cfg["caption_style"], brand_kit=kit,
                play_res=(out_w, out_h),
                font_size=72 if out_h >= out_w else 60,
                margin_v=int(out_h * 0.14),
                words_per_chunk=4,
                uppercase=(cfg["caption_style"] != "clean"),
                already_remapped=True,
            )

        # Output paths
        slug = eng.sanitize_filename(cfg["title"], "animation")[:36]
        stamp = secrets.token_hex(2)
        base_name = f"anim_{cfg['style']}_{slug}_{stamp}"
        mp4_path = os.path.join(outdir, base_name + ".mp4")
        part_mp4 = mp4_path + ".part.mp4"
        thumb_path = os.path.join(outdir, base_name + "_thumb.jpg")

        use_logo_wm = bool(cfg["use_brand_logo"] and kit.get("logo_path") and os.path.isfile(kit["logo_path"]))
        logo_overlay_path = kit.get("logo_path") if use_logo_wm else None

        # Build FFmpeg post-process filter (scale/upscale + unsharp for 2K/4K + brand logo + ASS captions)
        need_upscale = (out_w != work_w or out_h != work_h)
        is_hi_res = cfg["resolution"] in ("2k", "4k")
        fc_parts = []
        v_cur = "0:v"
        if cloud_video_path:
            fc_parts.append(
                f"[0:v]scale={out_w}:{out_h}:force_original_aspect_ratio=increase:flags=lanczos,"
                f"crop={out_w}:{out_h},fps={fps},setsar=1[v_sc]"
            )
            v_cur = "v_sc"
        elif need_upscale:
            sharp = ",unsharp=5:5:0.45:5:5:0.0" if is_hi_res else ""
            flags = "neighbor" if cfg["style"] == "pixel" else "lanczos"
            fc_parts.append(f"[0:v]scale={out_w}:{out_h}:flags={flags}{sharp},setsar=1[v_sc]")
            v_cur = "v_sc"

        extra_inputs = []
        audio_idx = 1 if has_audio else None
        if has_audio:
            extra_inputs += ["-i", mix_wav]
        logo_idx = None
        if use_logo_wm and logo_overlay_path:
            logo_idx = 1 + (1 if has_audio else 0)
            extra_inputs += ["-i", os.path.abspath(logo_overlay_path)]
            lw = max(32, int(round(out_w * float(kit.get("logo_size_pct", 14)) / 100.0)) & ~1)
            alpha = max(0.1, min(1.0, float(kit.get("logo_opacity", 0.9))))
            pos = eng._logo_overlay_pos(kit.get("logo_position", "top-right"),
                                        margin=max(18, int(round(out_w * 0.03))))
            fc_parts.append(f"[{logo_idx}:v]scale={lw}:-1:flags=lanczos,format=rgba,colorchannelmixer=aa={alpha:.2f}[lg]")
            fc_parts.append(f"[{v_cur}][lg]overlay={pos}[v_lg]")
            v_cur = "v_lg"

        safe_ass = os.path.basename(ass_path).replace("\\", "\\\\").replace(":", "\\:").replace("'", "\\'") if ass_path else None
        ass_part = f",ass='{safe_ass}'" if safe_ass else ""
        fc_parts.append(f"[{v_cur}]setsar=1{ass_part},format=yuv420p[vout]")

        if has_audio:
            fc_parts.append(f"[{audio_idx}:a]loudnorm=I=-14:TP=-1.5:LRA=11[aout]")

        # 3a. Cloud video finalize path
        if cloud_video_path:
            if progress_cb:
                progress_cb(76, "Upscaling, mixing audio & burning captions...")
            cmd = [ff, "-nostdin", "-y", "-i", cloud_video_path] + extra_inputs + [
                "-filter_complex", ";".join(fc_parts), "-map", "[vout]",
            ]
            if has_audio:
                cmd += ["-map", "[aout]", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-shortest"]
            else:
                cmd += ["-map", "0:a?", "-c:a", "aac", "-b:a", "160k"]
            cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p",
                    "-threads", "0", "-movflags", "+faststart", part_mp4]
            rc, _o, err = eng._run_subprocess_cancelable(cmd, cancel_event=cancel_event, timeout=900, cwd=tmpdir)
            if rc != 0:
                raise RuntimeError(f"FFmpeg finalize failed: {(err or '')[-800:]}")
            os.replace(part_mp4, mp4_path)
            eng.extract_thumbnail(mp4_path, 0.8, thumb_path, width=480)
        else:
            # 3b. Local ClipForge Ultra streaming renderer (pipes rawvideo directly to FFmpeg stdin!)
            total_frames = max(1, int(round(total_dur * fps)))
            lip_env = _compute_lip_envelope(voice_track if (has_voice and cfg["lip_sync"]) else None,
                                            sr, total_frames, fps)
            logf(f"Rendering {total_frames} frames ({work_w}x{work_h} -> {out_w}x{out_h} @ {fps} fps, {len(scenes)} scene(s))...")
            if progress_cb:
                progress_cb(28, f"Rendering {len(scenes)} animated scene(s) at {fps} fps...")

            # Precompute scene assets (semantics, stylized reference image, deterministic particles)
            brand_logo_rgba = None
            if kit.get("logo_path") and os.path.isfile(kit["logo_path"]):
                brand_logo_rgba = cv2.imread(kit["logo_path"], cv2.IMREAD_UNCHANGED)

            pad_w, pad_h = int(work_w * 1.22), int(work_h * 1.22)
            prepared = []
            for si, (sa, sb, sc) in enumerate(scene_spans):
                sc_seed = cfg["seed"] + si * 97
                sem = _parse_scene_semantics(sc["prompt"], sc["style"], sc_seed)
                p_rng = np.random.default_rng(sc_seed + 501)
                n_parts = 38 if sc["style"] in ("3d", "anime", "cyberpunk", "watercolor") else 22
                parts = [
                    (float(p_rng.random()), float(p_rng.random()),
                     float(0.35 + p_rng.random() * 0.9),
                     float(0.55 + p_rng.random() * 1.15),
                     float(p_rng.random() * 6.28))
                    for _ in range(n_parts)
                ]
                ref_canvas = None
                logo_for_scene = brand_logo_rgba
                if sc.get("ref_image_path") and os.path.isfile(sc["ref_image_path"]):
                    raw_img = cv2.imread(sc["ref_image_path"], cv2.IMREAD_UNCHANGED)
                    if raw_img is not None:
                        if sc["style"] == "logo":
                            logo_for_scene = raw_img
                        else:
                            bgr = raw_img[:, :, :3] if raw_img.ndim == 3 and raw_img.shape[2] == 4 else raw_img
                            ref_canvas = _stylize_reference_image(bgr, sc["style"], work_w, work_h)
                scene_cache = _build_scene_cache(pad_w, pad_h, sem) if ref_canvas is None else None
                prepared.append({
                    "start": sa, "end": sb, "dur": max(0.2, sb - sa),
                    "sc": sc, "sem": sem, "parts": parts,
                    "ref_canvas": ref_canvas, "logo": logo_for_scene,
                    "scene_cache": scene_cache,
                    "last_key": None, "last_raw": None,
                })

            cmd = [
                ff, "-nostdin", "-y",
                "-f", "rawvideo", "-vcodec", "rawvideo",
                "-s", f"{work_w}x{work_h}", "-pix_fmt", "bgr24", "-r", str(fps),
                "-i", "pipe:0",
            ] + extra_inputs + [
                "-filter_complex", ";".join(fc_parts), "-map", "[vout]",
            ]
            if has_audio:
                cmd += ["-map", "[aout]", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-shortest"]
            else:
                cmd += ["-an"]
            cmd += [
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p",
                "-threads", "0", "-movflags", "+faststart", part_mp4,
            ]
            proc = subprocess.Popen(
                cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                cwd=tmpdir, creationflags=_NO_WINDOW,
            )
            err_tail = []

            def _drain_err():
                try:
                    while True:
                        b = proc.stderr.read(8192)
                        if not b:
                            break
                        err_tail.append(b)
                        if len(err_tail) > 12:
                            err_tail.pop(0)
                except Exception:
                    pass

            te = threading.Thread(target=_drain_err, daemon=True)
            te.start()
            saved_thumb = False
            thumb_frame_idx = min(total_frames - 1, max(0, int(total_frames * 0.22)))

            def _render_scene_at(ps, t_abs, lip_val):
                tl = max(0.0, t_abs - ps["start"])
                prog = min(1.0, tl / ps["dur"])
                sc = ps["sc"]
                is_stopmo = (sc["style"] == "claymation" or render_profile == "stopmo") and fps > 12
                tl_eff = math.floor(tl * 10.0) / 10.0 if is_stopmo else tl
                if ps["ref_canvas"] is not None:
                    canvas = ps["ref_canvas"].copy()
                    # Overlay subtle animated particles on stylized reference image
                    for (px0, py0, spd, sz, ph) in ps["parts"][:16]:
                        sx = int(((px0 + math.sin(tl_eff * 1.2 + ph) * 0.03) % 1.0) * pad_w)
                        sy = int(((py0 - tl_eff * spd * 0.18) % 1.0) * pad_h)
                        cv2.circle(canvas, (sx, sy), max(2, int(sz * 3.0)), ps["sem"]["accent"], -1, cv2.LINE_AA)
                    return _apply_camera_crop(canvas, work_w, work_h, prog, sc["camera"], cfg["motion_intensity"])
                # Stop-motion frame reuse cache (3x-6x speedup when rendering stepped claymation at 30/60fps!)
                if is_stopmo:
                    step_key = (tl_eff, round(lip_val, 1))
                    if ps["last_key"] == step_key and ps["last_raw"] is not None:
                        return _apply_camera_crop(ps["last_raw"], work_w, work_h, prog, sc["camera"], cfg["motion_intensity"])
                raw_f = _draw_procedural_frame(
                    pad_w, pad_h, tl_eff, ps["dur"], ps["sem"], sc["style"],
                    lip_val, ps["parts"], logo_img=ps["logo"],
                    scene_cache=ps["scene_cache"], profile=render_profile,
                )
                if is_stopmo:
                    ps["last_key"] = (tl_eff, round(lip_val, 1))
                    ps["last_raw"] = raw_f
                return _apply_camera_crop(raw_f, work_w, work_h, prog, sc["camera"], cfg["motion_intensity"])

            try:
                last_prog = time.monotonic()
                for fi in range(total_frames):
                    if cancel_event is not None and cancel_event.is_set():
                        try:
                            proc.stdin.close()
                        except Exception:
                            pass
                        proc.kill()
                        proc.wait(timeout=4)
                        raise InterruptedError("Cancelled by user.")
                    t_abs = fi / float(fps)
                    lip_v = float(lip_env[fi])
                    active = [ps for ps in prepared if ps["start"] <= t_abs <= ps["end"]]
                    if not active:
                        active = [prepared[-1]]
                    if len(active) >= 2:
                        fa = _render_scene_at(active[-2], t_abs, lip_v)
                        fb = _render_scene_at(active[-1], t_abs, lip_v)
                        ov_dur = max(0.05, active[-2]["end"] - active[-1]["start"])
                        alpha = (t_abs - active[-1]["start"]) / ov_dur
                        frame = _blend_transition(fa, fb, alpha, active[-1]["sc"].get("transition", "crossfade"))
                    else:
                        frame = _render_scene_at(active[0], t_abs, lip_v)

                    if not saved_thumb and fi >= thumb_frame_idx:
                        tw_t = min(480, work_w)
                        th_t = max(64, int(round(work_h * (tw_t / float(work_w)))))
                        cv2.imwrite(thumb_path, cv2.resize(frame, (tw_t, th_t), interpolation=cv2.INTER_AREA),
                                    [int(cv2.IMWRITE_JPEG_QUALITY), 86])
                        saved_thumb = True

                    try:
                        proc.stdin.write(frame.tobytes())
                    except (BrokenPipeError, OSError) as pipe_err:
                        te.join(timeout=2)
                        err_txt = b"".join(err_tail).decode("utf-8", errors="replace")
                        raise RuntimeError(f"FFmpeg pipe closed early: {err_txt[-800:] or pipe_err}") from pipe_err
                    now = time.monotonic()
                    if progress_cb and (now - last_prog >= 0.45 or fi == total_frames - 1):
                        pct = 28 + int((fi + 1) * 66 / float(total_frames))
                        progress_cb(pct, f"Rendering animation... {int((fi + 1) * 100 / total_frames)}% ({fi+1}/{total_frames} frames)")
                        last_prog = now

                proc.stdin.close()
                if progress_cb:
                    progress_cb(96, "Finalizing H.264 MP4 & loudness leveling...")
                rc = proc.wait(timeout=300)
                te.join(timeout=2)
                if rc != 0 or not os.path.isfile(part_mp4):
                    err_txt = b"".join(err_tail).decode("utf-8", errors="replace")
                    raise RuntimeError(f"FFmpeg encode failed ({rc}): {err_txt[-800:]}")
                os.replace(part_mp4, mp4_path)
            except BaseException:
                try:
                    if proc.stdin and not proc.stdin.closed:
                        proc.stdin.close()
                except Exception:
                    pass
                if proc.poll() is None:
                    proc.kill()
                    proc.wait(timeout=3)
                if os.path.isfile(part_mp4):
                    try:
                        os.remove(part_mp4)
                    except OSError:
                        pass
                raise

        # 4. Companion .SRT subtitles + Viral post caption .TXT
        files = {"mp4": mp4_path}
        if all_words:
            srt_path = os.path.join(outdir, base_name + ".srt")
            eng.build_srt(all_words, srt_path)
            files["srt"] = srt_path

        cap_txt_path = os.path.join(outdir, base_name + "_post.txt")
        script_summary = " ".join(
            [sc["narration"] for sc in scenes if sc.get("narration")]
        ) or cfg["narration"] or cfg["prompt"]
        plat = "tiktok" if cfg["aspect"] in ("9:16", "3:4") else "all"
        social_caption = eng.generate_social_caption(
            cfg["title"], cfg["prompt"][:100],
            f"{cfg['style']} animation. {script_summary}",
            topic_prompt=f"{cfg['style']} animation ai video",
            platform=plat, tone="viral", variant=cfg["seed"] % 4,
        )
        with open(cap_txt_path, "w", encoding="utf-8") as fh:
            fh.write(social_caption + "\n")
        files["caption_txt"] = cap_txt_path

        logf(f"Animation ready: {os.path.basename(mp4_path)} ({out_w}x{out_h}, {fps} fps, {total_dur:.1f}s)")
        return {
            "id": "anim_" + secrets.token_hex(4),
            "title": cfg["title"],
            "prompt": cfg["prompt"],
            "style": cfg["style"],
            "model": cfg["model"],
            "engine_used": engine_used,
            "aspect": cfg["aspect"],
            "resolution": cfg["resolution"],
            "width": out_w,
            "height": out_h,
            "fps": fps,
            "duration": round(total_dur, 2),
            "camera": cfg["camera"],
            "voice": cfg["voice"],
            "voice_engine": voice_engine_used,
            "soundtrack": cfg["soundtrack"],
            "scene_count": len(scenes),
            "seed": cfg["seed"],
            "social_caption": social_caption,
            "thumb_path": thumb_path if os.path.isfile(thumb_path) else "",
            "files": files,
            "created_at": time.time(),
        }
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)
