"""Shared full-resolution input and quality checks for previews and scheduled jobs."""
from __future__ import annotations

import base64
from io import BytesIO
import os
from pathlib import Path
from uuid import uuid4

import httpx
import numpy as np
from PIL import Image, ImageOps

from ..contracts import ExecuteRequest
from .image_regions import crop


class InvalidPhoto(ValueError):
    """Safe, actionable error. This frame must not contribute metrics."""


def read_rgb(url: str | None, label: str) -> np.ndarray:
    if not url:
        raise InvalidPhoto(f"{label}缺少原图")
    if url.startswith("file://"):
        data = Path(url[7:]).read_bytes()
    else:
        response = httpx.get(url, timeout=60)
        response.raise_for_status()
        data = response.content
    try:
        with Image.open(BytesIO(data)) as source:
            if source.width * source.height > 40_000_000:
                raise InvalidPhoto(f"{label}超过 4000 万像素，无法处理")
            return np.asarray(ImageOps.exif_transpose(source).convert("RGB"))
    except (Image.DecompressionBombError, OSError, SyntaxError) as exc:
        raise InvalidPhoto(f"{label}损坏或无法解码，请更换照片") from exc


def valid_pixels(rgb: np.ndarray, label: str, *, include_highlights: bool = False) -> np.ndarray:
    # Conservative clipping checks on 8-bit input, before linearization.
    dark = rgb.max(axis=2) <= 4
    bright = rgb.min(axis=2) >= 251
    if dark.mean() >= .95:
        raise InvalidPhoto(f"{label}严重欠曝，请选择光照充足的照片")
    if bright.mean() >= .95:
        raise InvalidPhoto(f"{label}严重过曝，请更换照片")
    # Mixed snow/ground scenes often contain clipped white patches. Retain
    # them only for snow estimates, after rejecting badly exposed frames.
    valid = ~dark if include_highlights else ~(dark | bright)
    if valid.mean() < .2:
        raise InvalidPhoto(f"{label}有效像素不足 20%，请更换照片或调整选区")
    return valid


def check_frame(rgb: np.ndarray, label: str) -> None:
    # Sample only for the blank-frame check. Calculations use every valid pixel.
    sample = rgb[::max(1, rgb.shape[0] // 512), ::max(1, rgb.shape[1] // 512)]
    valid_pixels(sample, label)
    if np.max(np.std(sample, axis=(0, 1))) < 1:
        raise InvalidPhoto(f"{label}近乎纯色，请检查镜头或更换照片")


def board_mean(gray: np.ndarray, rect: dict, label: str) -> float:
    if rect["width"] * rect["height"] > .10:
        raise InvalidPhoto(f"{label}不能超过画面的 10%，请只框选标定板内部")
    patch = crop(gray, rect, label)
    if min(patch.shape) < 5 or patch.size < 100:
        raise InvalidPhoto(f"{label}至少需要 100 个原图像素，且宽高均不小于 5 像素")
    mean = float(patch.mean())
    if mean < .003 or mean > .95 or np.mean((patch <= .0013) | (patch >= .965)) > .1:
        raise InvalidPhoto(f"{label}过暗或过曝，请避开阴影、反光或更换照片")
    if float(patch.std()) > .30 * mean:
        raise InvalidPhoto(f"{label}亮度不均，请避开边框、阴影和背景")
    return mean


def save_color(request: ExecuteRequest, image: Image.Image) -> str:
    if request.preview:
        image.thumbnail((960, 960), Image.Resampling.NEAREST)
        buffer = BytesIO()
        image.save(buffer, format="PNG")
        return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")
    directory = Path(os.getenv("PROCESSOR_ARTIFACT_DIR", "var/processor-artifacts"))
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{uuid4()}.png"
    image.save(path, format="PNG")
    upload_url = request.output_uploads.get("false_color")
    if upload_url:
        response = httpx.put(upload_url, content=path.read_bytes(), headers={"Content-Type": "image/png"}, timeout=60)
        response.raise_for_status()
    return upload_url or f"/artifacts/{path.name}"
