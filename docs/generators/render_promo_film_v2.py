#!/usr/bin/env python3
"""
《态界 · FormEdge》v2.0 全新代码生成产品宣传大片（1920×1080 @ 30fps, 60.0s）
严格遵循 cinematic-product-promo-video Skill 规范：
- 零机甲、零 AI 抽卡穿模，纯代码物理光学暗房 + 3D 透视相机 + 真机 2x 截图 + 真 3D 演示视频实时嵌入；
- 6 幕紧凑高能节奏，毫秒对齐 bgm2_tech_finale.mp3 鼓点/Drop/高潮 + 48kHz 物理拟音 (Sub-Bass / Whoosh / Lock Tick)；
- 全方位展示：33 实拍视频精校 AI 姿态矫正 / 3D 演示 / 科学饮食计划与 32 种食材营养百科 / 7 大肌群恢复热力图 /
  1RM 负重与休息计时 / 60s 练前自检 / 3D 四层爆炸架构 / 原生 Android APK 离线交付。
"""

import math
import subprocess
from pathlib import Path
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import imageio_ffmpeg

# ======================== PATHS & CONSTANTS ========================
W, H = 1920, 1080
FPS = 30
DURATION = 60.0
TOTAL_FRAMES = int(FPS * DURATION)

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
UI_DIR = Path(r"E:\dev-tools\fitness-coach\roadshow-assets\ui-captures")
DEMO_DIR = Path(r"E:\dev-tools\fitness-coach\source-code\public\videos\demos")
BGM_PATH = Path(r"E:\dev-tools\fitness-coach\roadshow-assets\bgm\bgm2_tech_finale.mp3")
OUT_VIDEO = Path(r"E:\dev-tools\fitness-coach\roadshow-assets\态界_FormEdge_全新产品宣传大片_1080p.mp4")
SCRATCH_DIR = Path(r"C:\Users\33802\.gemini\antigravity\brain\900d5cb5-1371-45eb-802b-531ef0b03626\scratch")
SCRATCH_DIR.mkdir(parents=True, exist_ok=True)
OUT_VIDEO.parent.mkdir(parents=True, exist_ok=True)

FONT_BOLD = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_REG = r"C:\Windows\Fonts\msyh.ttc"
FONT_NUM = r"C:\Windows\Fonts\bahnschrift.ttf"

# Brand Palette (RGB)
BG_VOID = (6, 9, 14)
VOLT = (62, 232, 188)   # Aero Mint-Emerald hero glow matching v2.1 UI
CYAN = (75, 139, 245)   # Cobalt Azure telemetry matching v2.1 UI
CORAL = (244, 93, 72)   # Kinetic Coral alert
WHITE = (244, 247, 252)
MUTED = (140, 155, 178)
TITANIUM = (30, 39, 54)

# ======================== EASING HELPERS ========================
def clamp(x, lo=0.0, hi=1.0):
    return lo if x < lo else (hi if x > hi else x)

def ease_out_cubic(x):
    x = clamp(x)
    return 1.0 - (1.0 - x) ** 3

def ease_in_out_cubic(x):
    x = clamp(x)
    return 4 * x * x * x if x < 0.5 else 1.0 - ((-2 * x + 2) ** 3) / 2.0

def ease_out_quint(x):
    x = clamp(x)
    return 1.0 - (1.0 - x) ** 5

def smoothstep(edge0, edge1, x):
    t = clamp((x - edge0) / max(1e-6, edge1 - edge0))
    return t * t * (3.0 - 2.0 * t)

def font(path, size):
    return ImageFont.truetype(path, size)

F_HERO = font(FONT_BOLD, 84)
F_H1 = font(FONT_BOLD, 62)
F_H2 = font(FONT_BOLD, 44)
F_H3 = font(FONT_BOLD, 30)
F_BODY = font(FONT_REG, 24)
F_SMALL = font(FONT_REG, 19)
F_MICRO = font(FONT_BOLD, 16)
F_BIG_NUM = font(FONT_NUM, 78)
F_MED_NUM = font(FONT_NUM, 38)

# ======================== STUDIO BACKDROP & PARTICLES ========================
def build_studio_backdrop():
    """Pre-compute rich obsidian studio vignette + subtle optical floor grid."""
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    nx = (xx - W * 0.5) / (W * 0.5)
    ny = (yy - H * 0.45) / (H * 0.55)
    r2 = nx * nx * 0.85 + ny * ny

    base = np.zeros((H, W, 3), dtype=np.float32)
    base[:, :, 0] = 6.0 + 14.0 * np.exp(-r2 * 1.45)
    base[:, :, 1] = 10.0 + 20.0 * np.exp(-r2 * 1.45)
    base[:, :, 2] = 16.0 + 30.0 * np.exp(-r2 * 1.35)

    # Subtle perspective architectural grid on lower floor
    floor_mask = np.clip((yy - H * 0.62) / (H * 0.38), 0.0, 1.0)
    # Horizontal lines with perspective spacing
    for k in range(1, 14):
        y_line = int(H * 0.64 + (H * 0.36) * ((k / 13.0) ** 1.85))
        if 0 <= y_line < H:
            alpha = 0.04 + 0.08 * (k / 13.0)
            base[y_line:min(H, y_line+1), :, 0] += 56 * alpha
            base[y_line:min(H, y_line+1), :, 1] += 189 * alpha * 0.8
            base[y_line:min(H, y_line+1), :, 2] += 248 * alpha
    # Converging radial floor lines
    vp_x, vp_y = W * 0.5, H * 0.44
    grid_img = np.zeros((H, W), dtype=np.float32)
    for idx in range(-10, 11):
        bx = W * 0.5 + idx * 210
        cv2.line(grid_img, (int(vp_x), int(vp_y)), (int(bx), H), 1.0, 1, cv2.LINE_AA)
    grid_img *= (floor_mask ** 1.3) * 0.075
    base[:, :, 0] += grid_img * 110
    base[:, :, 1] += grid_img * 210
    base[:, :, 2] += grid_img * 245

    return np.clip(base, 0, 255).astype(np.uint8)

STUDIO_BG = build_studio_backdrop()

# Pre-seeded floating optical bokeh dust motes
RNG = np.random.default_rng(20261214)
N_MOTES = 48
MOTE_X = RNG.uniform(0, W, N_MOTES)
MOTE_Y = RNG.uniform(0, H, N_MOTES)
MOTE_R = RNG.uniform(1.5, 4.5, N_MOTES)
MOTE_VX = RNG.uniform(-16, 16, N_MOTES)
MOTE_VY = RNG.uniform(-22, -6, N_MOTES)
MOTE_COL = [VOLT if i % 3 == 0 else (CYAN if i % 3 == 1 else (190, 210, 235)) for i in range(N_MOTES)]
MOTE_ALPHA = RNG.uniform(0.14, 0.45, N_MOTES)

def render_studio_bg(t: float, accent_color=VOLT, accent_pos=(0.75, 0.32), accent_strength=0.14):
    frame = STUDIO_BG.copy()
    # Dynamic volumetric ambient glow (1/8 res for ultra-fast smooth optical falloff)
    gw, gh = W // 8, H // 8
    gx, gy = int(gw * accent_pos[0]), int(gh * accent_pos[1])
    glow = np.zeros((gh, gw, 3), dtype=np.float32)
    cv2.circle(glow, (gx, gy), 60, accent_color, -1)
    glow = cv2.GaussianBlur(glow, (0, 0), 28) * accent_strength
    glow_up = cv2.resize(glow, (W, H), interpolation=cv2.INTER_LINEAR)
    cv2.add(frame, np.clip(glow_up, 0, 255).astype(np.uint8), dst=frame)

    # Drifting bokeh dust motes (drawn directly with light blend)
    for i in range(N_MOTES):
        px = int((MOTE_X[i] + MOTE_VX[i] * t) % W)
        py = int((MOTE_Y[i] + MOTE_VY[i] * t) % H)
        pulse = 0.65 + 0.35 * math.sin(t * 2.2 + i)
        col = tuple(int(c * MOTE_ALPHA[i] * pulse) for c in MOTE_COL[i])
        r = int(MOTE_R[i])
        x0, y0 = max(0, px - r), max(0, py - r)
        x1, y1 = min(W, px + r + 1), min(H, py + r + 1)
        if x1 > x0 and y1 > y0:
            cv2.circle(frame, (px, py), r, col, -1, cv2.LINE_AA)
    return frame

# ======================== TITANIUM 3D PHONE RIG (PRE-BAKED FAST PATH) ========================
PHONE_W, PHONE_H = 440, 916
SCREEN_PAD_X, SCREEN_PAD_Y = 18, 18
SCREEN_W, SCREEN_H = PHONE_W - 2 * SCREEN_PAD_X, PHONE_H - 2 * SCREEN_PAD_Y

def build_rounded_mask(w, h, r):
    m = Image.new("L", (w, h), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, w - 1, h - 1], radius=r, fill=255)
    return np.array(m, dtype=np.uint8)

SCREEN_INNER_BOOL = build_rounded_mask(SCREEN_W, SCREEN_H, 44) > 128
_GY, _GX = np.mgrid[0:SCREEN_H, 0:SCREEN_W].astype(np.float32)
_GLINT_BASE = (_GX / SCREEN_W) * 0.85 + (_GY / SCREEN_H) * 0.45

def _bake_phone_templates():
    """Pre-render titanium bezel base + top dynamic-island glass overlay ONCE at startup."""
    body = Image.new("RGBA", (PHONE_W, PHONE_H), (0, 0, 0, 0))
    d = ImageDraw.Draw(body)
    d.rounded_rectangle([0, 0, PHONE_W - 1, PHONE_H - 1], radius=58, fill=(24, 31, 43, 255), outline=(120, 140, 168, 195), width=4)
    d.rounded_rectangle([5, 5, PHONE_W - 6, PHONE_H - 6], radius=54, fill=(8, 11, 16, 255), outline=(45, 58, 78, 175), width=2)
    base_arr = np.array(body, dtype=np.uint8)

    top_ov = Image.new("RGBA", (PHONE_W, PHONE_H), (0, 0, 0, 0))
    df = ImageDraw.Draw(top_ov)
    pw, ph = 94, 22
    px, py = (PHONE_W - pw) // 2, SCREEN_PAD_Y + 9
    df.rounded_rectangle([px, py, px + pw, py + ph], radius=11, fill=(5, 7, 11, 245))
    df.ellipse([px + pw - 22, py + 6, px + pw - 12, py + 16], fill=(22, 42, 68, 255), outline=(56, 189, 248, 120), width=1)
    df.rounded_rectangle([SCREEN_PAD_X, SCREEN_PAD_Y, PHONE_W - SCREEN_PAD_X - 1, PHONE_H - SCREEN_PAD_Y - 1],
                         radius=44, outline=(255, 255, 255, 38), width=2)
    ov_arr = np.array(top_ov, dtype=np.uint8)
    return base_arr, ov_arr

_PHONE_BASE_TPL, _PHONE_TOP_OV = _bake_phone_templates()
_PHONE_TOP_A = (_PHONE_TOP_OV[:, :, 3:4].astype(np.float32) / 255.0)
_PHONE_TOP_RGB = _PHONE_TOP_OV[:, :, :3].astype(np.float32)
_GLOW_CACHE = {}

def _get_glow_base(border_glow):
    if border_glow is None:
        return _PHONE_BASE_TPL
    if border_glow not in _GLOW_CACHE:
        im = Image.fromarray(_PHONE_BASE_TPL.copy(), "RGBA")
        ImageDraw.Draw(im).rounded_rectangle([2, 2, PHONE_W - 3, PHONE_H - 3], radius=56, outline=border_glow, width=4)
        _GLOW_CACHE[border_glow] = np.array(im, dtype=np.uint8)
    return _GLOW_CACHE[border_glow]

def build_phone_chassis_rgba(screen_rgb: np.ndarray, glint_phase: float = 0.0, border_glow=None):
    """Fast pre-baked titanium chassis composition with realistic diagonal glass specular glint."""
    canvas = _get_glow_base(border_glow).copy()
    if screen_rgb.shape[0] != SCREEN_H or screen_rgb.shape[1] != SCREEN_W:
        scr = cv2.resize(screen_rgb, (SCREEN_W, SCREEN_H), interpolation=cv2.INTER_AREA)
    else:
        scr = screen_rgb

    # Fast 1/4-res specular glint upscaled linearly
    d_sub = _GLINT_BASE[::4, ::4] - glint_phase
    g_sub = (np.exp(-((d_sub - 0.35) ** 2) / 0.012) * 34.0 + np.exp(-((d_sub - 0.52) ** 2) / 0.0025) * 20.0).astype(np.uint8)
    glint = cv2.resize(g_sub, (SCREEN_W, SCREEN_H), interpolation=cv2.INTER_LINEAR)
    scr_lit = cv2.add(scr, glint[:, :, None].repeat(3, axis=2))

    roi = canvas[SCREEN_PAD_Y:SCREEN_PAD_Y + SCREEN_H, SCREEN_PAD_X:SCREEN_PAD_X + SCREEN_W]
    roi[SCREEN_INNER_BOOL, :3] = scr_lit[SCREEN_INNER_BOOL]
    roi[SCREEN_INNER_BOOL, 3] = 255

    # Composite pre-baked dynamic island & glass edge specular
    out_rgb = _PHONE_TOP_RGB * _PHONE_TOP_A + canvas[:, :, :3].astype(np.float32) * (1.0 - _PHONE_TOP_A)
    canvas[:, :, :3] = out_rgb.astype(np.uint8)
    return canvas

def project_card_3d(rgba_card: np.ndarray, cx: float, cy: float, scale: float,
                    yaw_deg: float, pitch_deg: float, roll_deg: float = 0.0, focal: float = 1900.0):
    """True pinhole 3D rotation matrix + homography warp of an RGBA plane onto the 1920x1080 canvas."""
    ch, cw = rgba_card.shape[:2]
    hw, hh = cw * 0.5 * scale, ch * 0.5 * scale
    pts3d = np.array([
        [-hw, -hh, 0.0],
        [ hw, -hh, 0.0],
        [ hw,  hh, 0.0],
        [-hw,  hh, 0.0],
    ], dtype=np.float32)

    ry, rx, rz = math.radians(yaw_deg), math.radians(pitch_deg), math.radians(roll_deg)
    cy_, sy_ = math.cos(ry), math.sin(ry)
    cx_, sx_ = math.cos(rx), math.sin(rx)
    cz_, sz_ = math.cos(rz), math.sin(rz)

    Ry = np.array([[cy_, 0, sy_], [0, 1, 0], [-sy_, 0, cy_]], dtype=np.float32)
    Rx = np.array([[1, 0, 0], [0, cx_, -sx_], [0, sx_, cx_]], dtype=np.float32)
    Rz = np.array([[cz_, -sz_, 0], [sz_, cz_, 0], [0, 0, 1]], dtype=np.float32)
    R = Rz @ Rx @ Ry

    rot = pts3d @ R.T
    dst = np.zeros((4, 2), dtype=np.float32)
    for i in range(4):
        z = focal + rot[i, 2]
        persp = focal / max(220.0, z)
        dst[i, 0] = cx + rot[i, 0] * persp
        dst[i, 1] = cy + rot[i, 1] * persp

    src = np.array([[0, 0], [cw, 0], [cw, ch], [0, ch]], dtype=np.float32)
    H_mat = cv2.getPerspectiveTransform(src, dst)
    return H_mat, dst

def composite_3d_plane(frame_rgb: np.ndarray, rgba_card: np.ndarray, cx: float, cy: float, scale: float,
                       yaw_deg: float, pitch_deg: float, roll_deg: float = 0.0,
                       opacity: float = 1.0, shadow: bool = True, glow_col=None):
    """Warp & alpha-composite an RGBA plane with realistic drop shadow & optional aura onto frame_rgb."""
    if opacity <= 0.01:
        return frame_rgb
    H_mat, dst = project_card_3d(rgba_card, cx, cy, scale, yaw_deg, pitch_deg, roll_deg)

    # Bounding box optimization so warp/blend only touches affected region
    pad = 80
    x0 = max(0, int(np.floor(dst[:, 0].min())) - pad)
    y0 = max(0, int(np.floor(dst[:, 1].min())) - pad)
    x1 = min(W, int(np.ceil(dst[:, 0].max())) + pad)
    y1 = min(H, int(np.ceil(dst[:, 1].max())) + pad)
    if x1 <= x0 or y1 <= y0:
        return frame_rgb

    # Shift homography into local ROI
    T_shift = np.array([[1, 0, -x0], [0, 1, -y0], [0, 0, 1]], dtype=np.float32)
    H_roi = T_shift @ H_mat
    rw, rh = x1 - x0, y1 - y0
    warped = cv2.warpPerspective(rgba_card, H_roi, (rw, rh), flags=cv2.INTER_LINEAR,
                                 borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))

    roi_bg = frame_rgb[y0:y1, x0:x1].astype(np.float32)

    if shadow:
        # 1/4-res drop shadow blur (16x faster, identical silky shadow)
        sw_s, sh_s = max(1, rw // 4), max(1, rh // 4)
        a_small = cv2.resize(warped[:, :, 3], (sw_s, sh_s), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
        a_small = cv2.GaussianBlur(a_small, (0, 0), 5.5) * 0.58 * opacity
        M_sh = np.float32([[1, 0, 3.5], [0, 1, 6.0]])
        a_small = cv2.warpAffine(a_small, M_sh, (sw_s, sh_s))
        sh_alpha = cv2.resize(a_small, (rw, rh), interpolation=cv2.INTER_LINEAR)
        roi_bg *= (1.0 - sh_alpha[:, :, None])

    if glow_col is not None:
        sw_s, sh_s = max(1, rw // 4), max(1, rh // 4)
        g_small = cv2.resize(warped[:, :, 3], (sw_s, sh_s), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
        g_small = cv2.GaussianBlur(g_small, (0, 0), 6.5) * 0.28 * opacity
        gl = cv2.resize(g_small, (rw, rh), interpolation=cv2.INTER_LINEAR)
        roi_bg += gl[:, :, None] * np.array(glow_col, dtype=np.float32)[None, None, :]

    a = (warped[:, :, 3].astype(np.float32) / 255.0) * opacity
    out = warped[:, :, :3].astype(np.float32) * a[:, :, None] + roi_bg * (1.0 - a[:, :, None])
    frame_rgb[y0:y1, x0:x1] = np.clip(out, 0, 255).astype(np.uint8)
    return frame_rgb

# ======================== TEXT & HUD DRAWING (PIL CJK) ========================
def draw_pil_overlay(frame_rgb: np.ndarray, fn):
    overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    fn(draw, overlay)
    ov = np.array(overlay, dtype=np.uint8)
    # Fast ROI alpha blend only on non-empty bounding box
    alpha = ov[:, :, 3]
    ys, xs = np.nonzero(alpha)
    if ys.size == 0:
        return frame_rgb
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    a = alpha[y0:y1, x0:x1].astype(np.float32)[:, :, None] / 255.0
    dst = frame_rgb[y0:y1, x0:x1].astype(np.float32)
    src = ov[y0:y1, x0:x1, :3].astype(np.float32)
    frame_rgb[y0:y1, x0:x1] = (src * a + dst * (1.0 - a)).astype(np.uint8)
    return frame_rgb

def draw_pill(draw: ImageDraw.ImageDraw, x, y, text, fnt, fg=VOLT, bg=(17, 24, 36, 220), border=(200, 255, 46, 110), px=20, py=9, dot=None):
    bbox = draw.textbbox((0, 0), text, font=fnt)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    dot_pad = 18 if dot is not None else 0
    rw, rh = tw + px * 2 + dot_pad, th + py * 2 + 4
    draw.rounded_rectangle([x, y, x + rw, y + rh], radius=rh // 2, fill=bg, outline=border, width=2)
    tx = x + px + dot_pad
    if dot is not None:
        cy = y + rh // 2
        draw.ellipse([x + px - 2, cy - 5, x + px + 8, cy + 5], fill=dot)
    draw.text((tx, y + py - bbox[1]), text, font=fnt, fill=fg)
    return rw, rh

def draw_masked_text(draw, x, y, text, fnt, fill, progress, slide_px=34, align="left"):
    p = ease_out_cubic(progress)
    if p <= 0.01:
        return
    a = int(255 * clamp(p * 1.25))
    col = (*fill[:3], a) if len(fill) == 3 else (*fill[:3], int(fill[3] * p))
    dy = int((1.0 - p) * slide_px)
    bbox = draw.textbbox((0, 0), text, font=fnt)
    tw = bbox[2] - bbox[0]
    tx = x - tw // 2 if align == "center" else (x - tw if align == "right" else x)
    draw.text((tx, y + dy), text, font=fnt, fill=col)

# ======================== LOAD REAL ASSETS ========================
print("Loading live 2x UI captures & 3D demo videos...")
UI = {}
for name in [
    "01_home_active", "02_exercises", "03_demo_curl", "03b_demo_benchpress",
    "04_nutrition_plans", "05_nutrition_foods", "06_nutrition_calc",
    "07_plans", "08_coach", "10_safety_modal", "11_result",
]:
    p = UI_DIR / f"{name}.png"
    im = Image.open(p).convert("RGB")
    UI[name] = np.array(im, dtype=np.uint8)

def load_video_frames(path: Path, max_frames=120):
    cap = cv2.VideoCapture(str(path))
    frames = []
    while len(frames) < max_frames:
        ok, bgr = cap.read()
        if not ok:
            break
        frames.append(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
    cap.release()
    return frames

CURL_3D_FRAMES = load_video_frames(DEMO_DIR / "db-curl.mp4", 180)
LATERAL_3D_FRAMES = load_video_frames(DEMO_DIR / "db-lateral-raise.mp4", 180)
print(f"Loaded {len(CURL_3D_FRAMES)} curl 3D frames & {len(LATERAL_3D_FRAMES)} lateral raise 3D frames.")

def make_live_demo_screen(base_screen: np.ndarray, vid_frames: list, frame_idx: int) -> np.ndarray:
    """Replace the white 3D viewport inside 03_demo_curl.png with live moving 3D video frames!"""
    if not vid_frames:
        return base_screen
    out = base_screen.copy()
    vf = vid_frames[frame_idx % len(vid_frames)]
    # In 780x1688 (2x DPR), the 3D video box sits cleanly inside y=[206..622], x=[34..746]
    bh, bw = 408, 704
    vr = cv2.resize(vf, (bw, bh), interpolation=cv2.INTER_AREA)
    # Preserve rounded edges subtly by pasting safely inside white video box
    out[210:210 + bh, 38:38 + bw] = vr
    return out

def make_live_ai_hud_screen(t_local: float, frame_idx: int) -> np.ndarray:
    """Generate an ultra-realistic Live AI Pose Detection mobile viewport (780x1688) with moving 3D figure + real MediaPipe skeleton overlay + HUD."""
    sw, sh = 780, 1688
    img = Image.new("RGB", (sw, sh), (7, 10, 15))
    d = ImageDraw.Draw(img)

    # Top bar
    d.text((34, 42), "← 返回动作库", font=font(FONT_REG, 24), fill=MUTED)
    d.text((34, 82), "哑铃侧平举 · AI 实时矫正", font=font(FONT_BOLD, 38), fill=WHITE)
    draw_pill(d, 558, 86, "● 30fps 监测中", font(FONT_BOLD, 22), fg=VOLT, bg=(16, 24, 36, 240), border=(200, 255, 46, 150), px=16, py=8)

    # Camera Viewport (dark studio athletic frame with live 3D anatomical lateral raise figure!)
    vx0, vy0, vx1, vy1 = 28, 164, 752, 1180
    d.rounded_rectangle([vx0, vy0, vx1, vy1], radius=34, fill=(13, 18, 28), outline=(56, 189, 248), width=3)

    # Embed real lateral-raise 3D figure styled as camera feed
    if LATERAL_3D_FRAMES:
        vf = LATERAL_3D_FRAMES[(frame_idx * 2) % len(LATERAL_3D_FRAMES)]
        # Darken bright white studio slightly into cinematic gym-camera contrast
        vh, vw = 940, 700
        # Crop center portrait from 16:9 video
        fh, fw = vf.shape[:2]
        crop_w = int(fh * (vw / vh))
        cx0 = max(0, (fw - crop_w) // 2)
        crop = vf[:, cx0:cx0 + crop_w]
        vr = cv2.resize(crop, (vw, vh), interpolation=cv2.INTER_AREA)
        # Subtle obsidian studio grade so neon skeleton pops crisply
        vr_dark = np.clip(vr.astype(np.float32) * 0.72 + np.array([8, 14, 24]), 0, 255).astype(np.uint8)
        pil_v = Image.fromarray(vr_dark)
        mask_v = Image.new("L", (vw, vh), 0)
        ImageDraw.Draw(mask_v).rounded_rectangle([0, 0, vw-1, vh-1], radius=28, fill=255)
        img.paste(pil_v, (vx0 + 12, vy0 + 38), mask_v)

    d = ImageDraw.Draw(img)
    # Phase cycle: 0..3.6s fault detected (shrug + asymmetry), 3.6..8.5s corrected to volt 96!
    is_fault = t_local < 3.6
    lift_cycle = 0.5 + 0.5 * math.sin(t_local * 2.4 - 0.6)
    arm_angle = 20 + 68 * lift_cycle

    # Draw authentic MediaPipe-style neon skeleton overlay over figure
    cx_b, cy_sh = 390, 448
    shrug_off = -34 if is_fault else 0
    l_sh = (cx_b - 92, cy_sh + shrug_off)
    r_sh = (cx_b + 92, cy_sh + (shrug_off // 2 if is_fault else 0))
    l_hip = (cx_b - 60, cy_sh + 250)
    r_hip = (cx_b + 60, cy_sh + 250)
    rad = math.radians(arm_angle)
    l_el = (int(l_sh[0] - math.sin(rad) * 120), int(l_sh[1] + math.cos(rad) * 120))
    r_el = (int(r_sh[0] + math.sin(rad * (0.82 if is_fault else 1.0)) * 120),
            int(r_sh[1] + math.cos(rad * (0.82 if is_fault else 1.0)) * 120))
    l_wr = (int(l_el[0] - math.sin(rad * 1.08) * 106), int(l_el[1] + math.cos(rad * 1.08) * 106))
    r_wr = (int(r_el[0] + math.sin(rad * (0.88 if is_fault else 1.08)) * 106),
            int(r_el[1] + math.cos(rad * (0.88 if is_fault else 1.08)) * 106))
    head = (cx_b, cy_sh - 102)

    skel_col = CORAL if is_fault else VOLT
    bones = [
        (head, ((l_sh[0]+r_sh[0])//2, (l_sh[1]+r_sh[1])//2)),
        (l_sh, r_sh), (l_sh, l_hip), (r_sh, r_hip), (l_hip, r_hip),
        (l_sh, l_el), (l_el, l_wr), (r_sh, r_el), (r_el, r_wr),
    ]
    for a_p, b_p in bones:
        d.line([a_p, b_p], fill=skel_col, width=7)
    for pt in [head, l_sh, r_sh, l_el, r_el, l_wr, r_wr, l_hip, r_hip]:
        d.ellipse([pt[0]-9, pt[1]-9, pt[0]+9, pt[1]+9], fill=WHITE, outline=skel_col, width=4)

    # Joint angle arc telemetry at shoulder
    d.arc([l_sh[0]-58, l_sh[1]-58, l_sh[0]+58, l_sh[1]+58], start=90, end=int(90+arm_angle), fill=CYAN, width=5)
    d.text((l_sh[0]-115, l_sh[1]-48), f"{int(arm_angle)}°", font=font(FONT_NUM, 32), fill=CYAN)

    # HUD Floating glass badges
    d.rounded_rectangle([vx0 + 24, vy0 + 24, vx0 + 204, vy0 + 132], radius=22, fill=(10, 15, 24), outline=(255, 255, 255), width=1)
    d.text((vx0 + 44, vy0 + 36), "完成次数", font=font(FONT_REG, 20), fill=MUTED)
    reps = 8 + int(t_local // 2.3)
    d.text((vx0 + 44, vy0 + 66), f"{reps}", font=font(FONT_NUM, 52), fill=VOLT)

    score = 74 if is_fault else 96
    d.rounded_rectangle([vx1 - 204, vy0 + 24, vx1 - 24, vy0 + 132], radius=22, fill=(10, 15, 24), outline=skel_col, width=2)
    d.text((vx1 - 180, vy0 + 36), "实时评分", font=font(FONT_REG, 20), fill=MUTED)
    d.text((vx1 - 180, vy0 + 66), f"{score}", font=font(FONT_NUM, 52), fill=skel_col)

    # High-contrast Roadshow Alert / Lock Banner
    if is_fault:
        d.rounded_rectangle([vx0 + 44, vy0 + 154, vx1 - 44, vy0 + 226], radius=36, fill=(185, 28, 28), outline=(255, 130, 110), width=2)
        d.text((vx0 + 82, vy0 + 174), "⚠ 耸肩代偿 · 沉肩下压，左右同步发力", font=font(FONT_BOLD, 28), fill=WHITE)
    else:
        d.rounded_rectangle([vx0 + 78, vy0 + 154, vx1 - 78, vy0 + 226], radius=36, fill=(16, 40, 22), outline=VOLT, width=2)
        d.text((vx0 + 128, vy0 + 174), "✓ 姿态精准锁定 · 沉肩稳定 · 左右对称", font=font(FONT_BOLD, 28), fill=VOLT)

    # Bottom Telemetry Capsules & Audio Cue Waveform
    d.rounded_rectangle([28, 1214, 752, 1330], radius=26, fill=(16, 22, 32), outline=(45, 58, 78), width=2)
    d.text((54, 1234), "实时语音纠错引擎 · 仅犯错触发（0 废话打扰）", font=font(FONT_BOLD, 22), fill=CYAN)
    # Animated waveform bars
    for i in range(28):
        bx = 56 + i * 24
        amp = (18 + 20 * abs(math.sin(t_local * 9.0 + i * 0.55))) if is_fault else (6 + 5 * abs(math.sin(t_local * 3.0 + i * 0.4)))
        bh_bar = int(amp)
        col_b = CORAL if is_fault else VOLT
        d.rounded_rectangle([bx, 1292 - bh_bar // 2, bx + 10, 1292 + bh_bar // 2], radius=5, fill=col_b)

    # 3 metric pills
    metrics = [("大臂外展", f"{int(arm_angle)}°", CYAN), ("双侧对称差", "13.4°" if is_fault else "1.2°", CORAL if is_fault else VOLT), ("端侧推理", "14 ms", VOLT)]
    for idx, (lbl, val, col) in enumerate(metrics):
        mx = 28 + idx * 246
        d.rounded_rectangle([mx, 1356, mx + 232, 1490], radius=24, fill=(16, 22, 32), outline=(45, 58, 78), width=2)
        d.text((mx + 22, 1378), lbl, font=font(FONT_REG, 22), fill=MUTED)
        d.text((mx + 22, 1418), val, font=font(FONT_NUM, 44), fill=col)

    # Bottom Action Bar
    d.rounded_rectangle([28, 1524, 510, 1632], radius=54, fill=VOLT)
    d.text((168, 1558), "⏸ 暂停监测", font=font(FONT_BOLD, 34), fill=(7, 10, 15))
    d.rounded_rectangle([532, 1524, 752, 1632], radius=54, fill=(40, 18, 18), outline=CORAL, width=2)
    d.text((596, 1558), "■ 结束", font=font(FONT_BOLD, 34), fill=CORAL)
    return np.array(img, dtype=np.uint8)

# ======================== ACT 1: 3D ARTICULATED BIOMECHANICAL SKELETON ========================
def render_act1_skeleton_hook(frame: np.ndarray, t: float):
    """
    0.0s - 8.5s: Photorealistic dark optical studio 3D human skeletal telemetry hook.
    0.0-4.9s: Fault posture (shrugged shoulders + lateral lumbar sway) pulsing Coral warnings.
    5.0s: Electric Volt optical scanline sweeps down, snapping every joint into perfect biomechanics!
    """
    snap = smoothstep(4.85, 5.55, t)
    fault_amt = 1.0 - snap

    # Camera slowly orbits & dollies in (left third composition, generous margin from right headline)
    yaw_cam = -18.0 + 36.0 * ease_in_out_cubic(t / 8.5)
    scale = 295.0 + 28.0 * ease_out_cubic(t / 8.5)
    cx, cy = W * 0.255, H * 0.54

    # Animated lateral-raise / posture cycle
    cyc = 0.5 + 0.5 * math.sin(t * 2.5)
    arm_abduct = math.radians(24 + 62 * cyc)
    shrug_y = -0.14 * fault_amt * (0.7 + 0.3 * math.sin(t * 7.0))
    sway_x = 0.13 * fault_amt * math.sin(t * 3.8)
    asym = -0.26 * fault_amt

    # 3D joint coordinates (x right, y down, z forward)
    joints_3d = {
        "head":  (sway_x * 1.25, -0.92, 0.04),
        "neck":  (sway_x * 1.05, -0.68, 0.0),
        "l_sh":  (-0.34 + sway_x, -0.64 + shrug_y, 0.02),
        "r_sh":  ( 0.34 + sway_x, -0.64 + shrug_y * 0.7, -0.02),
        "spine": (sway_x * 0.55, -0.22, 0.02),
        "l_hip": (-0.21, 0.16, 0.0),
        "r_hip": ( 0.21, 0.16, 0.0),
        "l_kn":  (-0.23, 0.68, 0.04),
        "r_kn":  ( 0.23, 0.68, 0.04),
        "l_an":  (-0.24, 1.18, 0.0),
        "r_an":  ( 0.24, 1.18, 0.0),
    }
    # Arms
    la = arm_abduct
    ra = arm_abduct + asym
    joints_3d["l_el"] = (joints_3d["l_sh"][0] - math.sin(la) * 0.42, joints_3d["l_sh"][1] + math.cos(la) * 0.42, 0.08)
    joints_3d["l_wr"] = (joints_3d["l_el"][0] - math.sin(la * 1.06) * 0.38, joints_3d["l_el"][1] + math.cos(la * 1.06) * 0.38, 0.14)
    joints_3d["r_el"] = (joints_3d["r_sh"][0] + math.sin(ra) * 0.42, joints_3d["r_sh"][1] + math.cos(ra) * 0.42, 0.08)
    joints_3d["r_wr"] = (joints_3d["r_el"][0] + math.sin(ra * 1.06) * 0.38, joints_3d["r_el"][1] + math.cos(ra * 1.06) * 0.38, 0.14)

    # Project 3D joints with perspective camera
    ry = math.radians(yaw_cam)
    cy_, sy_ = math.cos(ry), math.sin(ry)
    pts2d = {}
    for k, (x, y, z) in joints_3d.items():
        xr = x * cy_ + z * sy_
        zr = -x * sy_ + z * cy_
        persp = 4.2 / (4.2 + zr)
        pts2d[k] = (int(cx + xr * scale * persp), int(cy + y * scale * persp))

    # Draw neon optical bloom layer for skeleton
    bloom = np.zeros((H, W, 3), dtype=np.uint8)
    main_col = tuple(int(CORAL[i] * fault_amt + VOLT[i] * snap) for i in range(3))

    # Ground holographic telemetry rings beneath feet
    cv2.ellipse(bloom, (int(cx), int(cy + 1.21 * scale)), (240, 42), 0, 0, 360, main_col, 2, cv2.LINE_AA)
    cv2.ellipse(bloom, (int(cx), int(cy + 1.21 * scale)), (165, 28), 0, 0, 360, CYAN, 2, cv2.LINE_AA)

    bones = [
        ("head", "neck"), ("neck", "spine"), ("spine", "l_hip"), ("spine", "r_hip"),
        ("l_sh", "r_sh"), ("l_sh", "l_hip"), ("r_sh", "r_hip"), ("l_hip", "r_hip"),
        ("l_sh", "l_el"), ("l_el", "l_wr"), ("r_sh", "r_el"), ("r_el", "r_wr"),
        ("l_hip", "l_kn"), ("l_kn", "l_an"), ("r_hip", "r_kn"), ("r_kn", "r_an"),
    ]
    for u, v in bones:
        is_fault_bone = (u in ("l_sh", "r_sh", "neck", "spine") or v in ("l_sh", "r_sh")) and fault_amt > 0.3
        bcol = CORAL if is_fault_bone else main_col
        cv2.line(bloom, pts2d[u], pts2d[v], bcol, 6, cv2.LINE_AA)
    for k, p in pts2d.items():
        r_j = 18 if k == "head" else 9
        cv2.circle(bloom, p, r_j, WHITE, -1 if k != "head" else 4, cv2.LINE_AA)
        cv2.circle(bloom, p, r_j + 5, main_col, 2, cv2.LINE_AA)

    # Shock ring on fault shoulders before snap, or laser scanline at 4.8-5.6s
    if fault_amt > 0.25:
        pulse_r = int(26 + 38 * ((t * 2.2) % 1.0))
        cv2.circle(bloom, pts2d["l_sh"], pulse_r, CORAL, 3, cv2.LINE_AA)
        cv2.circle(bloom, pts2d["spine"], int(22 + 30 * (((t + 0.3) * 2.2) % 1.0)), CORAL, 2, cv2.LINE_AA)

    if 4.75 <= t <= 5.75:
        scan_p = (t - 4.75) / 1.0
        sy_line = int(H * 0.14 + scan_p * H * 0.78)
        cv2.line(bloom, (int(cx - 340), sy_line), (int(cx + 340), sy_line), VOLT, 6, cv2.LINE_AA)
        cv2.line(bloom, (int(cx - 340), sy_line), (int(cx + 340), sy_line), WHITE, 2, cv2.LINE_AA)

    # Additive glow composite (1/4-res blur for 16x faster smooth optical bloom)
    bl_small = cv2.resize(bloom, (W // 4, H // 4), interpolation=cv2.INTER_AREA)
    bl_small = cv2.GaussianBlur(bl_small, (0, 0), 3.5)
    glow_blur = cv2.resize(bl_small, (W, H), interpolation=cv2.INTER_LINEAR)
    frame = cv2.add(frame, cv2.addWeighted(bloom, 0.95, glow_blur, 0.85, 0))

    # Crisp right-side architectural typography + floating joint callouts
    def draw_ui(draw, _ov):
        # Joint callout line
        if fault_amt > 0.35:
            sx, sy = pts2d["l_sh"]
            draw.line([(sx + 20, sy - 10), (sx + 115, sy - 75), (sx + 240, sy - 75)], fill=(*CORAL, int(230 * fault_amt)), width=2)
            draw_pill(draw, sx + 125, sy - 122, "⚠ 耸肩代偿 +14°", F_SMALL, fg=WHITE, bg=(170, 32, 24, int(220 * fault_amt)), border=(*CORAL, int(240 * fault_amt)), px=16, py=7)
            spx, spy = pts2d["spine"]
            draw.line([(spx + 20, spy), (spx + 125, spy + 45)], fill=(*CORAL, int(220 * fault_amt)), width=2)
            draw_pill(draw, spx + 125, spy + 22, "⚠ 核心侧倾 · 腰椎受力", F_SMALL, fg=WHITE, bg=(170, 32, 24, int(220 * fault_amt)), border=(*CORAL, int(240 * fault_amt)), px=16, py=7)
        else:
            sx, sy = pts2d["l_sh"]
            a_s = int(240 * snap)
            draw.line([(sx + 20, sy - 10), (sx + 115, sy - 75)], fill=(*VOLT, a_s), width=2)
            draw_pill(draw, sx + 118, sy - 106, "✓ 肩胛下沉 · 中束孤立发力", F_SMALL, fg=(7, 10, 15, a_s), bg=(*VOLT, a_s), border=(*VOLT, a_s), px=16, py=7)

        # Right-hand editorial headline (clean breathing room from 3D skeleton)
        rx = 965
        if t < 4.9:
            fade = 1.0 - smoothstep(4.4, 4.9, t)
            draw_pill(draw, rx, 248, "BIOMECHANICAL TELEMETRY · 盲练隐患", F_MICRO, fg=(*CORAL, int(255 * fade)), bg=(34, 14, 16, int(220 * fade)), border=(*CORAL, int(140 * fade)), dot=(*CORAL, int(255 * fade)))
            draw_masked_text(draw, rx, 324, "你以为在变强，", F_HERO, (*WHITE, int(255 * fade)), min(t / 0.7, 1.0))
            draw_masked_text(draw, rx, 428, "其实在悄悄伤身。", F_HERO, (*CORAL, int(255 * fade)), min(max(0, t - 0.35) / 0.7, 1.0))
            draw_masked_text(draw, rx, 560, "耸肩代偿 · 塌腰晃动 · 膝盖内扣 · 左右失衡", F_H3, (*MUTED, int(240 * fade)), min(max(0, t - 0.8) / 0.7, 1.0))
            draw_masked_text(draw, rx, 616, "没有实时姿态反馈，每一次重复都在放大体态错位。", F_BODY, (*MUTED, int(210 * fade)), min(max(0, t - 1.1) / 0.7, 1.0))
        else:
            p2 = (t - 4.95) / 0.7
            draw_pill(draw, rx, 248, "FORMEDGE AI ENGINE · 毫秒级纠偏", F_MICRO, fg=VOLT, bg=(18, 28, 16, 230), border=(*VOLT, 160), dot=VOLT)
            draw_masked_text(draw, rx, 324, "每一度姿态，", F_HERO, WHITE, p2)
            draw_masked_text(draw, rx, 428, "实时精准矫正。", F_HERO, VOLT, (t - 5.25) / 0.65)
            draw_masked_text(draw, rx, 558, "33 个全身骨骼关键点 · 端侧零延迟识别 · 错即发声", F_H3, (215, 226, 240), (t - 5.55) / 0.65)
            # Live score lock bar
            if t > 5.4:
                bp = ease_out_cubic((t - 5.4) / 0.9)
                draw.rounded_rectangle([rx, 636, rx + 580, 728], radius=22, fill=(14, 21, 32, 230), outline=(*VOLT, 120), width=2)
                draw.text((rx + 28, 654), "姿态标准度锁定", font=F_SMALL, fill=MUTED)
                draw.text((rx + 28, 682), "MediaPipe 3D + 方向停顿门控", font=F_MICRO, fill=CYAN)
                draw.text((rx + 410, 646), f"{int(72 + 26 * bp)} 分", font=F_H1, fill=VOLT)

    return draw_pil_overlay(frame, draw_ui)

# ======================== ACT 5: 3D EXPLODED 4-LAYER ARCHITECTURE ========================
ARCH_LAYERS = [
    ("LAYER 01", "冰晶瓷白 Mobile-First 交互层", "三环进度与趋势曲线 · 3D 零边框融合 · 60fps 零卡顿", VOLT, (14, 28, 30, 232)),
    ("LAYER 02", "33 动作实拍精校 3D 视觉引擎", "MediaPipe 33 关键点 · 方向/停顿防误报 · 双侧对称与耸肩晃腰", CYAN, (12, 24, 40, 232)),
    ("LAYER 03", "按体型动态缩放科学饮食引擎", "随性别身高体重实时算克重 · 32 种食材营养占比与功效", (96, 198, 255), (14, 26, 40, 232)),
    ("LAYER 04", "原生 Android APK 端侧隐私底座", "Capacitor 原生封装 · 本地离线 WASM 推理 · 视频画面 0 上传", CORAL, (34, 16, 18, 232)),
]

def build_arch_glass_card(idx: int) -> np.ndarray:
    tag, title, sub, accent, bg_rgba = ARCH_LAYERS[idx]
    cw, ch = 560, 340
    im = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, cw-1, ch-1], radius=34, fill=bg_rgba, outline=(*accent, 210), width=4)
    # Subtle glass sheen grid
    for gx in range(40, cw, 60):
        d.line([(gx, 14), (gx, ch-14)], fill=(255, 255, 255, 12), width=1)
    for gy in range(40, ch, 60):
        d.line([(14, gy), (cw-14, gy)], fill=(255, 255, 255, 12), width=1)
    # Top glowing stripe
    d.rounded_rectangle([28, 24, 150, 56], radius=16, fill=(*accent, 42), outline=(*accent, 180), width=2)
    d.text((46, 30), tag, font=F_MICRO, fill=accent)
    d.text((28, 86), title, font=font(FONT_BOLD, 34), fill=WHITE)
    # Split sub across 2 lines cleanly
    parts = sub.split(" · ")
    d.text((28, 156), " · ".join(parts[:2]), font=F_BODY, fill=(215, 226, 240))
    if len(parts) > 2:
        d.text((28, 198), parts[2], font=F_BODY, fill=accent)
    # Telemetry nodes at bottom
    for k in range(5):
        nx = 32 + k * 102
        d.rounded_rectangle([nx, 268, nx + 82, 302], radius=12, fill=(255, 255, 255, 18), outline=(*accent, 90), width=1)
        d.ellipse([nx + 12, 280, nx + 22, 290], fill=accent)
    return np.array(im, dtype=np.uint8)

ARCH_CARDS = [build_arch_glass_card(i) for i in range(4)]

# ======================== MAIN FRAME DISPATCHER ========================
def render_frame(fi: int) -> np.ndarray:
    t = fi / FPS

    # ---------------- ACT 1 (0.0s - 8.5s): BIOMECHANICAL HOOK ----------------
    if t < 8.5:
        is_volt = t >= 4.9
        frame = render_studio_bg(t, VOLT if is_volt else CORAL, (0.34, 0.45), 0.18 if is_volt else 0.16)
        frame = render_act1_skeleton_hook(frame, t)
        # Clean cinematic fade-in on first 0.5s
        if t < 0.45:
            frame = (frame.astype(np.float32) * ease_out_cubic(t / 0.45)).astype(np.uint8)
        return frame

    # ---------------- ACT 2 (8.5s - 14.0s): BRAND & HOME HERO REVEAL ----------------
    if t < 14.0:
        tl = t - 8.5  # 0..5.5s
        frame = render_studio_bg(t, VOLT, (0.64, 0.36), 0.17)
        enter = ease_out_quint(min(1.0, tl / 1.4))
        yaw = -28.0 * (1.0 - enter) + 10.0 * math.sin(tl * 0.65)
        pitch = 16.0 * (1.0 - enter) + 3.0 * math.cos(tl * 0.55)
        cx = 1360 + 280 * (1.0 - enter)
        cy = 555 + 80 * (1.0 - enter)
        glint = -0.3 + tl * 0.25
        phone = build_phone_chassis_rgba(UI["01_home_active"], glint_phase=glint, border_glow=(*VOLT, 95))
        frame = composite_3d_plane(frame, phone, cx, cy, 0.94, yaw, pitch, 0.0, opacity=min(1.0, tl / 0.5), glow_col=VOLT)

        def ui_act2(draw, _ov):
            lx = 126
            draw_pill(draw, lx, 200, "FORMEDGE v2.1 · 冰晶瓷白运动美学", F_MICRO, fg=VOLT, bg=(14, 28, 28, 230), border=(*VOLT, 150), dot=VOLT)
            draw_masked_text(draw, lx, 274, "态界 · FormEdge", F_HERO, WHITE, tl / 0.7)
            draw_masked_text(draw, lx, 384, "重新定义手机端 AI 健身私教", F_H2, VOLT, (tl - 0.3) / 0.7)
            draw_masked_text(draw, lx, 470, "全新冰晶玻璃轻盈 UI · 60fps 丝滑交互 · 手机单手秒切", F_H3, (210, 222, 238), (tl - 0.6) / 0.7)

            # 3 feature highlight cards on left
            cards = [
                ("三环仪表盘 + 贝塞尔趋势曲线", "姿态均分、饮食打卡与饮水进度同屏可视化追踪", VOLT),
                ("发光人体肌群恢复热力图", "自动计算 7 大肌群恢复状态，智能推荐今日宜练部位", CYAN),
                ("按身高体重性别动态算食谱", "告别一刀切份量，实时缩放每餐食材克重与热量", CORAL),
            ]
            for idx, (ct, cs, cc) in enumerate(cards):
                cp = ease_out_cubic((tl - 0.9 - idx * 0.28) / 0.55)
                if cp > 0.01:
                    cy_c = 560 + idx * 112 + int((1.0 - cp) * 28)
                    a = int(235 * cp)
                    draw.rounded_rectangle([lx, cy_c, lx + 780, cy_c + 92], radius=20, fill=(14, 20, 30, a), outline=(*cc, int(110 * cp)), width=2)
                    draw.rounded_rectangle([lx + 18, cy_c + 24, lx + 25, cy_c + 68], radius=4, fill=(*cc, a))
                    draw.text((lx + 44, cy_c + 18), ct, font=F_H3, fill=(*WHITE, a))
                    draw.text((lx + 44, cy_c + 56), cs, font=F_SMALL, fill=(*MUTED, a))

        return draw_pil_overlay(frame, ui_act2)

    # ---------------- ACT 3A (14.0s - 19.5s): 33-ACTION LIBRARY + LIVE 3D DEMO ----------------
    if t < 19.5:
        tl = t - 14.0  # 0..5.5s (HUGE BEAT DROP AT 14.0s!)
        frame = render_studio_bg(t, CYAN, (0.35, 0.45), 0.17)
        enter = ease_out_quint(min(1.0, tl / 1.0))

        # Back-left phone: 33-Action Library (Zero equipment bar!)
        p_lib = build_phone_chassis_rgba(UI["02_exercises"], glint_phase=0.15 + tl * 0.15)
        frame = composite_3d_plane(frame, p_lib, 415 - 120 * (1.0 - enter), 565, 0.85,
                                   yaw_deg=18.0 - 4.0 * math.sin(tl), pitch_deg=6.0, roll_deg=-3.0,
                                   opacity=enter)

        # Front-center-left phone: Live moving 3D anatomical curl demo inside 03_demo_curl!
        live_demo = make_live_demo_screen(UI["03_demo_curl"], CURL_3D_FRAMES, fi * 2)
        p_demo = build_phone_chassis_rgba(live_demo, glint_phase=-0.2 + tl * 0.22, border_glow=(*VOLT, 120))
        frame = composite_3d_plane(frame, p_demo, 770 + 90 * (1.0 - enter), 550, 0.93,
                                   yaw_deg=-10.0 + 8.0 * math.sin(tl * 0.8), pitch_deg=4.0,
                                   opacity=min(1.0, tl / 0.45), glow_col=VOLT)

        def ui_act3a(draw, _ov):
            rx = 1090
            draw_pill(draw, rx, 195, "33 ACTIONS · 实拍视频一对一精校", F_MICRO, fg=CYAN, bg=(12, 24, 38, 230), border=(*CYAN, 150), dot=CYAN)
            draw_masked_text(draw, rx, 272, "33 项高频动作", F_H1, WHITE, tl / 0.55)
            draw_masked_text(draw, rx, 352, "真 3D 解剖演示", F_H1, VOLT, (tl - 0.2) / 0.55)
            draw_masked_text(draw, rx, 446, "删除繁杂器械筛选栏，左侧部位一键直达", F_BODY, (215, 226, 240), (tl - 0.45) / 0.55)

            bullets = [
                ("01", "一对一精校动作库", "基于 33 段真人+3D 演示实测标定，零冗余零幽灵动作"),
                ("02", "肌肉发力动态可视", "先看 3D 解剖与 8 维监测徽标，再一键进入实时训练"),
                ("03", "新增 4 项王牌动作", "上斜杠铃推胸 · 反手划船 · 反向飞鸟 · 牧师凳弯举"),
            ]
            for i, (num, bt, bd) in enumerate(bullets):
                bp = ease_out_cubic((tl - 0.7 - i * 0.25) / 0.5)
                if bp > 0.01:
                    by = 528 + i * 118 + int((1 - bp) * 26)
                    a = int(240 * bp)
                    draw.rounded_rectangle([rx, by, rx + 710, by + 98], radius=20, fill=(14, 20, 30, a), outline=(56, 189, 248, int(90 * bp)), width=2)
                    draw.text((rx + 24, by + 24), num, font=F_MED_NUM, fill=(*VOLT, a))
                    draw.text((rx + 96, by + 18), bt, font=F_H3, fill=(*WHITE, a))
                    draw.text((rx + 96, by + 58), bd, font=F_SMALL, fill=(*MUTED, a))

        return draw_pil_overlay(frame, ui_act3a)

    # ---------------- ACT 3B (19.5s - 28.0s): REAL-TIME AI POSE DETECTION & FAULT AUDIO ----------------
    if t < 28.0:
        tl = t - 19.5  # 0..8.5s
        is_fault = tl < 3.6
        acc = CORAL if is_fault else VOLT
        frame = render_studio_bg(t, acc, (0.62, 0.44), 0.18)
        enter = ease_out_quint(min(1.0, tl / 0.9))

        # Main right-center hero phone running live AI Pose HUD!
        hud_scr = make_live_ai_hud_screen(tl, fi)
        p_hud = build_phone_chassis_rgba(hud_scr, glint_phase=tl * 0.14, border_glow=(*acc, 130))
        frame = composite_3d_plane(frame, p_hud, 1185, 550, 0.95,
                                   yaw_deg=-12.0 + 10.0 * math.sin(tl * 0.55), pitch_deg=5.0,
                                   opacity=enter, glow_col=acc)

        # Secondary right-back phone showing Result Summary (11_result) entering at tl > 3.2s
        if tl > 3.0:
            rp = ease_out_quint((tl - 3.0) / 1.1)
            p_res = build_phone_chassis_rgba(UI["11_result"], glint_phase=0.2)
            frame = composite_3d_plane(frame, p_res, 1595 + 160 * (1 - rp), 575, 0.80,
                                       yaw_deg=-24.0, pitch_deg=6.0, roll_deg=3.0, opacity=rp * 0.96)

        def ui_act3b(draw, _ov):
            lx = 110
            badge = "REAL-TIME FAULT ALERT · 犯错毫秒捕捉" if is_fault else "PRECISION LOCKED · 纠偏完成"
            draw_pill(draw, lx, 196, badge, F_MICRO, fg=acc, bg=(18, 22, 32, 230), border=(*acc, 160), dot=acc)
            draw_masked_text(draw, lx, 272, "全维度实时纠错", F_H1, WHITE, tl / 0.55)
            draw_masked_text(draw, lx, 354, "更准 · 更全 · 不误报", F_H1, acc, (tl - 0.2) / 0.55)

            # 4 engineering telemetry cards
            specs = [
                ("双侧同步独立检测", "左右手臂/双膝分别判定，单侧歪斜秒报", CYAN),
                ("前后 + 左右 3D 晃腰", "基于 3D 世界坐标检测借力甩腰与骨盆代偿", CORAL),
                ("方向 + 停顿双门控", "动作过程 0 误报，真实停顿或半程折返才预警", VOLT),
                ("纯净纠错语音引擎", "彻底去除冗长要领播报，只在出错瞬间精准提醒", WHITE),
            ]
            for i, (st, sd, sc) in enumerate(specs):
                sp = ease_out_cubic((tl - 0.5 - i * 0.22) / 0.5)
                if sp > 0.01:
                    sy = 468 + i * 116 + int((1 - sp) * 24)
                    a = int(240 * sp)
                    draw.rounded_rectangle([lx, sy, lx + 770, sy + 96], radius=20, fill=(13, 19, 29, a), outline=(*sc, int(95 * sp)), width=2)
                    draw.text((lx + 26, sy + 18), st, font=F_H3, fill=(*sc, a))
                    draw.text((lx + 26, sy + 56), sd, font=F_SMALL, fill=(*MUTED, a))

        return draw_pil_overlay(frame, ui_act3b)

    # ---------------- ACT 4A (28.0s - 35.5s): SCIENTIFIC NUTRITION & 32-FOOD ENCYCLOPEDIA ----------------
    if t < 35.5:
        tl = t - 28.0  # 0..7.5s
        frame = render_studio_bg(t, VOLT, (0.36, 0.45), 0.16)
        enter = ease_out_quint(min(1.0, tl / 1.0))

        # Twin staggered phones: Diet Plans + 32-Food Encyclopedia
        p_plan = build_phone_chassis_rgba(UI["04_nutrition_plans"], glint_phase=tl * 0.16, border_glow=(*VOLT, 100))
        p_food = build_phone_chassis_rgba(UI["05_nutrition_foods"], glint_phase=-0.2 + tl * 0.18, border_glow=(*CYAN, 110))
        frame = composite_3d_plane(frame, p_plan, 385 - 110 * (1 - enter), 560, 0.87,
                                   yaw_deg=18.0 - 5.0 * math.sin(tl * 0.7), pitch_deg=5.0, roll_deg=-2.5, opacity=enter)
        frame = composite_3d_plane(frame, p_food, 775 + 110 * (1 - enter), 545, 0.93,
                                   yaw_deg=-8.0 + 6.0 * math.sin(tl * 0.7), pitch_deg=4.0, opacity=min(1.0, tl / 0.5), glow_col=CYAN)

        def ui_act4a(draw, _ov):
            rx = 1095
            draw_pill(draw, rx, 190, "NUTRITION ENGINE · 七分吃三分练", F_MICRO, fg=VOLT, bg=(16, 26, 18, 230), border=(*VOLT, 150), dot=VOLT)
            draw_masked_text(draw, rx, 266, "全新科学饮食引擎", F_H1, WHITE, tl / 0.55)
            draw_masked_text(draw, rx, 346, "吃对每一克营养", F_H1, CYAN, (tl - 0.2) / 0.55)

            # Animated Food Nutrient Proportion Showcase Card
            cp = ease_out_cubic((tl - 0.55) / 0.7)
            if cp > 0.01:
                a = int(240 * cp)
                draw.rounded_rectangle([rx, 444, rx + 710, 686], radius=24, fill=(14, 21, 32, a), outline=(*CYAN, int(130 * cp)), width=2)
                draw.text((rx + 28, 466), "32 种高频食材 · 营养元素占比与核心功效", font=F_H3, fill=(*WHITE, a))
                foods_demo = [
                    ("鸡胸肉 · 减脂蛋白之王", 0.77, 0.02, 0.21, "高维生素 B6 / 烟酸 · 极速保肌"),
                    ("三文鱼 · 抗炎修复黄金", 0.42, 0.00, 0.58, "富 Omega-3 EPA/DHA · 护关节"),
                    ("燕麦片 · 稳糖缓释碳水", 0.14, 0.69, 0.17, "β-葡聚糖 · 稳定血糖防暴食"),
                ]
                for fi_k, (fn_txt, p_r, c_r, f_r, eff) in enumerate(foods_demo):
                    fy = 520 + fi_k * 52
                    draw.text((rx + 28, fy), fn_txt, font=F_SMALL, fill=(*WHITE, a))
                    draw.text((rx + 365, fy), eff, font=F_MICRO, fill=(*MUTED, a))
                    bar_w = int(650 * ease_out_cubic((tl - 0.85 - fi_k * 0.2) / 0.7))
                    bx0 = rx + 28
                    w_p = int(bar_w * p_r)
                    w_c = int(bar_w * c_r)
                    w_f = max(0, bar_w - w_p - w_c)
                    if w_p > 0: draw.rectangle([bx0, fy + 28, bx0 + w_p, fy + 38], fill=(*CYAN, a))
                    if w_c > 0: draw.rectangle([bx0 + w_p, fy + 28, bx0 + w_p + w_c, fy + 38], fill=(*VOLT, a))
                    if w_f > 0: draw.rectangle([bx0 + w_p + w_c, fy + 28, bx0 + w_p + w_c + w_f, fy + 38], fill=(*CORAL, a))

            # 6 Diet plans pills
            plans = ["高蛋白保肌减脂", "纯净增肌充能", "高低碳水循环", "宿舍 15 分钟快手", "体态重组方案", "抗炎护关节恢复"]
            draw_masked_text(draw, rx, 718, "按性别 · 身高 · 体重动态换算 6 套五餐食谱克重", F_BODY, VOLT, (tl - 1.2) / 0.6)
            for idx, pl in enumerate(plans):
                pp = ease_out_cubic((tl - 1.4 - idx * 0.12) / 0.45)
                if pp > 0.01:
                    px = rx + (idx % 3) * 240
                    py = 768 + (idx // 3) * 58
                    draw_pill(draw, px, py, pl, F_SMALL, fg=(*WHITE, int(255 * pp)), bg=(18, 26, 38, int(230 * pp)), border=(*VOLT, int(105 * pp)), px=16, py=8)

        return draw_pil_overlay(frame, ui_act4a)

    # ---------------- ACT 4B (35.5s - 42.0s): FULL SMART ECOSYSTEM FAN ----------------
    if t < 42.0:
        tl = t - 35.5  # 0..6.5s
        frame = render_studio_bg(t, CYAN, (0.50, 0.56), 0.16)
        enter = ease_out_quint(min(1.0, tl / 1.1))

        # Curved 4-phone Apple-Keynote fan showcasing complete closed-loop ecosystem!
        fan_specs = [
            (UI["10_safety_modal"], 315, 650, 0.72,  26.0, 5.0, -5.0, 0.35),
            (UI["06_nutrition_calc"], 740, 610, 0.80,  10.0, 4.0, -1.5, 0.15),
            (UI["07_plans"],        1180, 610, 0.80, -10.0, 4.0,  1.5, 0.15),
            (UI["08_coach"],        1605, 650, 0.72, -26.0, 5.0,  5.0, 0.35),
        ]
        # Slight horizontal camera drift
        drift = math.sin(tl * 0.75) * 28.0
        for idx, (scr, fx, fy, sc, yw, pt, rl, delay) in enumerate(fan_specs):
            p = ease_out_quint(max(0.0, (tl - delay) / 0.95))
            if p > 0.01:
                ph = build_phone_chassis_rgba(scr, glint_phase=tl * 0.18 - idx * 0.25,
                                              border_glow=(*VOLT, 95) if idx in (1, 2) else (*CYAN, 85))
                frame = composite_3d_plane(frame, ph, fx + drift, fy + 160 * (1 - p), sc, yw, pt, rl, opacity=p)

        def ui_act4b(draw, _ov):
            draw_pill(draw, W // 2 - 220, 66, "COMPLETE FITNESS ECOSYSTEM · 博采众长", F_MICRO, fg=VOLT, bg=(16, 26, 18, 235), border=(*VOLT, 150), dot=VOLT)
            draw_masked_text(draw, W // 2, 124, "从练前自检、分化计划到 1RM 负重与 AI 问答", F_H2, WHITE, tl / 0.6, align="center")
            draw_masked_text(draw, W // 2, 188, "一站式闭环 · 借鉴顶级健身软件精华并直接落地", F_BODY, MUTED, (tl - 0.3) / 0.6, align="center")

            labels = [("60 秒练前自检", 315), ("BMR 热量 & 饮水", 740), ("4 套分化计划", 1180), ("本地 AI 教练问答", 1605)]
            for lbl, lx_c in labels:
                draw_masked_text(draw, int(lx_c + drift), 1006, lbl, F_SMALL, VOLT, (tl - 0.8) / 0.5, align="center")

        return draw_pil_overlay(frame, ui_act4b)

    # ---------------- ACT 5 (42.0s - 52.5s): 3D EXPLODED 4-LAYER ARCHITECTURE ----------------
    if t < 52.5:
        tl = t - 42.0  # 0..10.5s
        # Determine which layer is currently spotlighted (0..3)
        active_idx = min(3, int(max(0.0, tl - 1.2) // 2.25))
        acc_col = ARCH_LAYERS[active_idx][3]
        frame = render_studio_bg(t, acc_col, (0.34, 0.50), 0.19)

        explode = ease_in_out_cubic(min(1.0, tl / 1.5))
        # Draw vertical fiber-optic telemetry spines connecting the 4 layers
        spine_x = 575
        if explode > 0.15:
            for offset_x in (-150, 0, 150):
                cv2.line(frame, (spine_x + offset_x, int(555 - 245 * explode)),
                         (spine_x + offset_x, int(555 + 245 * explode)), (38, 62, 84), 2, cv2.LINE_AA)

        # Render from bottom layer (3) up to top layer (0) for authentic painter's Z-order!
        for i in range(3, -1, -1):
            base_y = 555 + (i - 1.5) * 168 * explode
            lift = -14 if (i == active_idx and tl > 1.2) else 0
            x_shift = (i - 1.5) * -18 * explode
            sc = 1.04 if (i == active_idx and tl > 1.2) else 0.94
            op = 1.0 if (i == active_idx or tl < 1.2) else 0.72
            yaw_l = -22.0 + 4.0 * math.sin(tl * 0.65)
            pitch_l = 44.0
            roll_l = -10.0
            frame = composite_3d_plane(frame, ARCH_CARDS[i], spine_x + x_shift, base_y + lift,
                                       sc, yaw_l, pitch_l, roll_l, opacity=op, shadow=True,
                                       glow_col=ARCH_LAYERS[i][3] if i == active_idx else None)

        def ui_act5(draw, _ov):
            rx = 1040
            draw_pill(draw, rx, 140, "SYSTEM ARCHITECTURE · 四层原生技术架构", F_MICRO, fg=acc_col, bg=(14, 22, 34, 235), border=(*acc_col, 160), dot=acc_col)
            draw_masked_text(draw, rx, 206, "软硬协同 · 全端侧零延迟", F_H1, WHITE, tl / 0.65)

            for i, (tag, title, sub, col, _) in enumerate(ARCH_LAYERS):
                is_on = (i == active_idx and tl > 1.0)
                ry_c = 320 + i * 162
                border_c = (*col, 230) if is_on else (255, 255, 255, 34)
                bg_c = (18, 28, 42, 240) if is_on else (12, 17, 26, 175)
                draw.rounded_rectangle([rx, ry_c, rx + 760, ry_c + 138], radius=22, fill=bg_c, outline=border_c, width=3 if is_on else 1)
                draw.rounded_rectangle([rx + 22, ry_c + 22, rx + 124, ry_c + 50], radius=14, fill=(*col, 46 if is_on else 22))
                draw.text((rx + 36, ry_c + 26), tag, font=F_MICRO, fill=col)
                draw.text((rx + 142, ry_c + 18), title, font=F_H3, fill=WHITE if is_on else (180, 192, 210))
                draw.text((rx + 24, ry_c + 72), sub, font=F_SMALL, fill=(215, 226, 240) if is_on else MUTED)

        return draw_pil_overlay(frame, ui_act5)

    # ---------------- ACT 6 (52.5s - 60.0s): MAGNETIC SNAP & NATIVE APK FINALE ----------------
    tl = t - 52.5  # 0..7.5s (CLIMAX DROP AT 53.0s!)
    frame = render_studio_bg(t, VOLT, (0.50, 0.45), 0.24)

    # Radial Electric Volt shockwave right at 53.0s magnetic re-assembly drop!
    if 0.35 <= tl <= 1.9:
        sp = (tl - 0.35) / 1.55
        rad_w = int(60 + ease_out_cubic(sp) * 980)
        alpha_w = max(0.0, 1.0 - sp)
        ring_img = np.zeros_like(frame)
        cv2.circle(ring_img, (W // 2, H // 2), rad_w, tuple(int(c * alpha_w) for c in VOLT), 6, cv2.LINE_AA)
        cv2.circle(ring_img, (W // 2, H // 2), max(10, int(rad_w * 0.72)), tuple(int(c * alpha_w * 0.7) for c in CYAN), 3, cv2.LINE_AA)
        frame = cv2.add(frame, cv2.GaussianBlur(ring_img, (0, 0), 9))

    # Hero Phone gliding gracefully on left-center alongside Grand Wordmark on right
    enter = ease_out_quint(min(1.0, tl / 1.1))
    p_fin = build_phone_chassis_rgba(UI["01_home_active"], glint_phase=-0.3 + tl * 0.16, border_glow=(*VOLT, 145))
    frame = composite_3d_plane(frame, p_fin, 520, 545 + 60 * (1 - enter), 0.90,
                               yaw_deg=14.0 - 8.0 * math.sin(tl * 0.55), pitch_deg=4.0, opacity=enter, glow_col=VOLT)

    def ui_act6(draw, _ov):
        rx = 890
        # Glowing Brand Mark
        ep = ease_out_cubic((tl - 0.25) / 0.65)
        if ep > 0.01:
            a = int(255 * ep)
            draw.rounded_rectangle([rx, 240, rx + 76, 316], radius=22, fill=(*VOLT, a))
            # Heartbeat kinetic logo inside icon
            pts = [(rx+14, 280), (rx+28, 280), (rx+36, 256), (rx+46, 300), (rx+54, 274), (rx+64, 274)]
            draw.line(pts, fill=(7, 10, 15, a), width=5, joint="curve")
            draw_pill(draw, rx + 98, 256, "ANDROID APK · 原生离线安装包", F_SMALL, fg=(*VOLT, a), bg=(16, 26, 18, int(235 * ep)), border=(*VOLT, int(170 * ep)), dot=(*VOLT, a))

        draw_masked_text(draw, rx, 354, "态界 · FormEdge", F_HERO, WHITE, (tl - 0.35) / 0.7)
        draw_masked_text(draw, rx, 466, "让每一次训练，都精准、科学、无伤。", F_H2, VOLT, (tl - 0.65) / 0.7)

        # 4 Final Proof Metrics
        stats = [("33", "实拍精校动作"), ("6+32", "饮食计划与食材库"), ("<18ms", "端侧姿态推理"), ("100%", "离线零上传")]
        for idx, (val, lbl) in enumerate(stats):
            sp = ease_out_cubic((tl - 1.15 - idx * 0.16) / 0.5)
            if sp > 0.01:
                sx = rx + idx * 230
                a = int(245 * sp)
                draw.rounded_rectangle([sx, 578, sx + 212, 704], radius=22, fill=(14, 21, 32, a), outline=(*VOLT, int(100 * sp)), width=2)
                draw.text((sx + 22, 594), val, font=F_MED_NUM, fill=(*(VOLT if idx % 2 == 0 else CYAN), a))
                draw.text((sx + 22, 654), lbl, font=F_SMALL, fill=(*MUTED, a))

        draw_masked_text(draw, rx, 766, "现已原生打包 Android APK · 随时随地打开即练", F_H3, (215, 226, 240), (tl - 1.9) / 0.7)

    frame = draw_pil_overlay(frame, ui_act6)

    # Smooth fade-out on final 1.2s
    if t > DURATION - 1.2:
        fade_out = clamp((DURATION - t) / 1.2)
        frame = (frame.astype(np.float32) * (fade_out ** 1.4)).astype(np.uint8)
    return frame

# ======================== FOLEY AUDIO SYNTHESIS (48kHz STEREO) ========================
def build_foley_wav(wav_path: Path):
    sr = 48000
    n = int(sr * DURATION)
    L = np.zeros(n, dtype=np.float32)
    R = np.zeros(n, dtype=np.float32)
    rng = np.random.default_rng(42)

    def add_sub_impact(t_sec, freq0=92.0, freq1=34.0, dur=0.75, gain=0.48):
        i0 = int(t_sec * sr)
        m = min(int(dur * sr), n - i0)
        if m <= 0: return
        tt = np.arange(m, dtype=np.float32) / sr
        f = freq1 + (freq0 - freq1) * np.exp(-tt * 7.5)
        phase = 2 * np.pi * np.cumsum(f) / sr
        env = np.minimum(tt / 0.008, 1.0) * np.exp(-tt * 4.8)
        sig = (np.sin(phase) + 0.25 * np.sin(phase * 2.0)) * env * gain
        L[i0:i0+m] += sig
        R[i0:i0+m] += sig

    def add_whoosh(t_sec, dur=0.55, gain=0.22, pan=0.0):
        i0 = int(t_sec * sr)
        m = min(int(dur * sr), n - i0)
        if m <= 0: return
        tt = np.arange(m, dtype=np.float32) / sr
        noise = rng.normal(0, 1, m).astype(np.float32)
        # Smooth lowpass sweep via moving average + sine window
        win = np.sin(np.pi * tt / dur) ** 1.6
        k = np.ones(19, dtype=np.float32) / 19.0
        filt = np.convolve(noise, k, mode="same") * win * gain
        L[i0:i0+m] += filt * (1.0 - max(0.0, pan) * 0.4)
        R[i0:i0+m] += filt * (1.0 + min(0.0, pan) * 0.4)

    def add_lock_tick(t_sec, f1=1680.0, f2=2350.0, gain=0.14):
        i0 = int(t_sec * sr)
        m = min(int(0.14 * sr), n - i0)
        if m <= 0: return
        tt = np.arange(m, dtype=np.float32) / sr
        env = np.exp(-tt * 34.0)
        sig = (np.sin(2 * np.pi * f1 * tt) * 0.65 + np.sin(2 * np.pi * f2 * tt) * 0.35) * env * gain
        L[i0:i0+m] += sig
        R[i0:i0+m] += sig

    # Sync Foley to EXACT musical cuts & kinetic moments!
    add_sub_impact(0.05, 80, 32, 0.8, 0.38)
    add_whoosh(4.70, 0.55, 0.24)
    add_sub_impact(5.05, 110, 38, 0.85, 0.52)  # Volt posture lock snap!
    add_lock_tick(5.15)
    add_whoosh(8.30, 0.50, 0.22)
    add_sub_impact(8.55, 92, 36, 0.65, 0.40)   # Brand reveal
    add_whoosh(13.65, 0.48, 0.25)
    add_sub_impact(14.00, 115, 34, 0.90, 0.55) # Main drop -> 33 actions + Live 3D demo!
    add_whoosh(19.25, 0.48, 0.22)
    add_sub_impact(19.50, 95, 36, 0.65, 0.42)  # Live AI Pose HUD
    add_lock_tick(23.10)                        # Fault -> Volt lock inside HUD!
    add_whoosh(27.75, 0.48, 0.24)
    add_sub_impact(28.00, 105, 35, 0.75, 0.46) # Nutrition Engine
    add_whoosh(35.25, 0.48, 0.22)
    add_sub_impact(35.50, 95, 35, 0.70, 0.42)  # Full Ecosystem 4-phone fan
    add_whoosh(41.75, 0.55, 0.26)
    add_sub_impact(42.00, 110, 32, 0.90, 0.54) # 4-Layer 3D Explosion!
    for li in range(4):
        add_lock_tick(43.2 + li * 2.25, 1420 + li * 240, 2100 + li * 260, 0.15)
    add_whoosh(52.35, 0.55, 0.28)
    add_sub_impact(52.95, 125, 32, 1.10, 0.60) # Grand Finale Magnetic Re-Assembly Shockwave!
    add_lock_tick(53.15, 1800, 2700, 0.18)

    stereo = np.stack([np.clip(L, -0.95, 0.95), np.clip(R, -0.95, 0.95)], axis=1)
    pcm = (stereo * 32767.0).astype(np.int16)

    import wave
    with wave.open(str(wav_path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    print(f"Synthesized 48kHz stereo Foley stem: {wav_path}")

def main():
    raw_mp4 = SCRATCH_DIR / "promo_v2_video_only.mp4"
    foley_wav = SCRATCH_DIR / "promo_v2_foley.wav"
    build_foley_wav(foley_wav)

    # Pre-scale static UI screens once (keep 03_demo_curl at full res for live video box insert)
    for k in list(UI.keys()):
        if k != "03_demo_curl":
            UI[k] = cv2.resize(UI[k], (SCREEN_W, SCREEN_H), interpolation=cv2.INTER_AREA)

    print(f"Rendering {TOTAL_FRAMES} frames ({DURATION:.1f}s @ {FPS}fps, {W}x{H}) via FFmpeg pipe...")
    cmd = [
        FFMPEG, "-y",
        "-f", "rawvideo", "-vcodec", "rawvideo",
        "-s", f"{W}x{H}", "-pix_fmt", "rgb24", "-r", str(FPS),
        "-i", "-",
        "-c:v", "libx264", "-preset", "medium", "-crf", "17",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart",
        str(raw_mp4),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.DEVNULL)
    assert proc.stdin is not None
    try:
        for fi in range(TOTAL_FRAMES):
            fr = render_frame(fi)
            proc.stdin.write(fr.tobytes())
            if fi % 150 == 0 or fi == TOTAL_FRAMES - 1:
                print(f"  Frame {fi + 1}/{TOTAL_FRAMES} ({(fi + 1) / TOTAL_FRAMES * 100:.0f}%)", flush=True)
    finally:
        proc.stdin.close()
        ret = proc.wait()
        if ret != 0:
            raise RuntimeError(f"FFmpeg video encode failed with exit code {ret}")

    # Mix BGM + Foley + loudnorm mastering into final 1080p MP4
    print("Mastering final 1080p launch film with beat-synced BGM & Foley (-14 LUFS)...")
    mix_cmd = [
        FFMPEG, "-y",
        "-i", str(raw_mp4),
        "-i", str(BGM_PATH),
        "-i", str(foley_wav),
        "-filter_complex",
        f"[1:a]atrim=0:{DURATION},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.4,afade=t=out:st={DURATION-2.0}:d=2.0,volume=0.86[bgm];"
        f"[2:a]volume=0.92[sfx];"
        f"[bgm][sfx]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,loudnorm=I=-14:TP=-1.0:LRA=9[aout]",
        "-map", "0:v:0", "-map", "[aout]",
        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
        "-movflags", "+faststart",
        str(OUT_VIDEO),
    ]
    subprocess.run(mix_cmd, check=True)
    print(f"DONE! Master launch film saved to: {OUT_VIDEO} ({OUT_VIDEO.stat().st_size / (1024*1024):.2f} MB)")

    # Generate 4x4 QA contact sheet + MP3 audio preview for mandatory verification
    sheet_path = SCRATCH_DIR / "promo_v2_qa_contact_sheet.png"
    audio_mp3 = SCRATCH_DIR / "promo_v2_qa_audio.mp3"
    cap = cv2.VideoCapture(str(OUT_VIDEO))
    picks = np.linspace(0.8, DURATION - 1.5, 16)
    tw, th = 440, 248
    pad = 12
    sheet = Image.new("RGB", (4 * tw + 5 * pad, 4 * (th + 24) + 5 * pad), (10, 14, 20))
    draw = ImageDraw.Draw(sheet)
    for idx, ts in enumerate(picks):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(ts * FPS))
        ok, bgr = cap.read()
        if not ok:
            continue
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        im = Image.fromarray(rgb).resize((tw, th), Image.Resampling.LANCZOS)
        c, r = idx % 4, idx // 4
        x, y = pad + c * (tw + pad), pad + r * (th + 24 + pad)
        sheet.paste(im, (x, y))
        draw.text((x + 6, y + th + 4), f"{ts:05.2f}s", fill=VOLT)
    cap.release()
    sheet.save(sheet_path)
    subprocess.run([FFMPEG, "-y", "-i", str(OUT_VIDEO), "-vn", "-c:a", "libmp3lame", "-b:a", "128k", str(audio_mp3)],
                   check=True, stderr=subprocess.DEVNULL)
    print(f"Saved QA contact sheet: {sheet_path}")
    print(f"Saved QA audio preview: {audio_mp3}")

if __name__ == "__main__":
    main()
