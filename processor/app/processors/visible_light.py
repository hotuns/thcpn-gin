"""Single-frame indices for a fixed visible-light camera and a user-selected ROI."""
from __future__ import annotations

from collections.abc import Callable
from typing import Any

import numpy as np
from PIL import Image

from ..contracts import ExecuteRequest, OutputValue
from ..registry import register
from .image_regions import crop
from .images import check_frame, read_rgb, save_color, valid_pixels


def _manifest(code: str, name: str, description: str, metrics: dict[str, str], artifact: str,
              legend: list[tuple[str, str]], properties: dict | None = None) -> dict:
    return {
        "code": code, "version": "1", "name": name, "description": description,
        "category": "image", "execution": {"mode": "media_each_input"},
        "target_types": ["device", "site"], "required_capability": "image_capture",
        "inputs": [{"code": "image", "image_type": "rgb", "name": "可见光图片", "kind": "media", "required": True}],
        "parameters": {"type": "object", "properties": properties or {}, "additionalProperties": False},
        "alignment": {"mode": "single"}, "triggers": ["each_input"],
        "ui": {
            "analysis_roi": {"required": True, "shape": "rectangle", "label": "分析区域"},
            "legend": [{"name": label, "color": color} for label, color in legend],
        },
        "outputs": [
            *[{"code": key, "name": label, "kind": "metric", "unit": "1" if key == "gcc" else "%"}
              for key, label in metrics.items()],
            {"code": "summary", "name": "分析摘要", "kind": "record"},
            {"code": "false_color", "name": artifact, "kind": "artifact", "content_type": "image/png"},
        ],
    }


GCC = _manifest(
    "gcc", "GCC 绿色色度指数", "框选固定植被区域，跟踪冠层绿度随季节的变化。",
    {"gcc": "绿色色度指数 GCC"}, "GCC 绿度图",
    [("0", "#8c510a"), ("1/3", "#f6e8c3"), ("0.5", "#80cdc1"), ("1", "#005a32")],
)
SNOW = _manifest(
    "snow_cover", "积雪覆盖率", "估算地面选区的积雪面积占比，框选时避开天空、白色物体和水面。",
    {"snow_cover": "积雪覆盖率"}, "积雪分类图",
    [("疑似积雪", "#b5eeff"), ("无雪", "#475460")],
    {
        "min_blue": {"type": "integer", "minimum": 1, "maximum": 255, "default": 160,
                     "title": "蓝通道最低亮度", "description": "1–255，默认 160。调高可减少亮色地面的误判。"},
        "max_saturation": {"type": "number", "minimum": 0, "maximum": 1, "default": .23,
                           "title": "最高饱和度", "description": "0–1，默认 0.23。调低只保留更接近白色的区域。"},
    },
)
COLORS = _manifest(
    "vegetation_color", "植被颜色分析", "统计选区内绿、黄、褐和其他颜色的占比，框选时尽量避开裸土与背景。",
    {"green_ratio": "绿色占比", "yellow_ratio": "黄色占比", "brown_ratio": "褐色占比", "other_ratio": "其他颜色占比"},
    "植被颜色分类图", [("绿色", "#239b56"), ("黄色", "#ffda44"), ("褐色", "#a56934"), ("其他", "#9199a5")],
)


def _palette(manifest: dict) -> np.ndarray:
    return np.array([list(bytes.fromhex(entry["color"][1:])) for entry in manifest["ui"]["legend"]], dtype=np.uint8)


def _gcc(rgb: np.ndarray, valid: np.ndarray, _: dict) -> tuple[dict, dict, np.ndarray]:
    # PhenoCam convention: ratio of channel means, not mean of pixel ratios.
    # The visualization alone uses per-pixel GCC on a fixed scale across dates.
    totals = np.zeros(3, dtype=np.int64)
    palette = _palette(GCC)
    lut = np.stack([np.interp(np.arange(256), [0, 85, 127.5, 255], channel)
                    for channel in palette.T], axis=1).round().astype(np.uint8)
    colors = np.zeros_like(rgb)
    for block in _blocks(rgb):
        pixels = rgb[block][valid[block]]
        totals += pixels.sum(axis=0, dtype=np.int64)
        indices = np.rint(255.0 * pixels[:, 1] / pixels.sum(axis=1)).astype(np.uint8)
        colors[block][valid[block]] = lut[indices]
    gcc = float(totals[1] / totals.sum())
    summary = {key: round(float(value), 2) for key, value in zip(
        ("red_mean", "green_mean", "blue_mean"), totals / valid.sum())}
    return {"gcc": round(gcc, 6)}, summary, colors


def _blocks(rgb: np.ndarray):
    rows = max(1, 262144 // rgb.shape[1])
    for start in range(0, rgb.shape[0], rows):
        yield slice(start, start + rows)


def _snow(rgb: np.ndarray, valid: np.ndarray, parameters: dict) -> tuple[dict, dict, np.ndarray]:
    props = SNOW["parameters"]["properties"]
    blue = parameters.get("min_blue", props["min_blue"]["default"])
    saturation = parameters.get("max_saturation", props["max_saturation"]["default"])
    if not 1 <= blue <= 255 or not 0 <= saturation <= 1:
        raise ValueError("Invalid snow thresholds")
    palette = _palette(SNOW)
    colors = np.zeros_like(rgb)
    snow_pixels = 0
    for block in _blocks(rgb):
        pixels = rgb[block][valid[block]]
        low, high = pixels.min(axis=1), pixels.max(axis=1)
        # Low saturation plus a bright blue band. Reject warm highlights.
        snow = ((pixels[:, 2] >= blue) & ((high - low) <= saturation * high)
                & (pixels[:, 2] >= .90 * high))
        snow_pixels += int(snow.sum())
        colors[block][valid[block]] = palette[(~snow).astype(np.uint8)]
    summary = {"snow_pixels": snow_pixels, "min_blue": blue, "max_saturation": saturation}
    return {"snow_cover": round(100 * snow_pixels / int(valid.sum()), 2)}, summary, colors


def _colors(rgb: np.ndarray, valid: np.ndarray, _: dict) -> tuple[dict, dict, np.ndarray]:
    palette = _palette(COLORS)
    colors = np.zeros_like(rgb)
    counts = np.zeros(4, dtype=np.int64)
    for block in _blocks(rgb):
        hsv = np.asarray(Image.fromarray(rgb[block]).convert("HSV"))
        h, s, v = hsv[valid[block]].T
        # Pillow represents hue on [0,255]. Classify only sufficiently chromatic
        # pixels; dark orange/yellow is separated from bright yellow by value.
        hue = h.astype(np.float32) * (360 / 255)
        colored = (s >= 51) & (v >= 32)
        green = colored & (hue >= 70) & (hue < 170)
        yellow = colored & (hue >= 40) & (hue < 70) & (v >= 140)
        brown = colored & (hue >= 10) & (hue < 60) & (v < 210) & ~yellow
        group = np.select([green, yellow, brown], [0, 1, 2], default=3)
        counts += np.bincount(group, minlength=4)
        colors[block][valid[block]] = palette[group]
    total = int(counts.sum())
    metrics = {name + "_ratio": round(100 * int(n) / total, 2)
               for name, n in zip(("green", "yellow", "brown", "other"), counts)}
    return metrics, {}, colors


def _runner(manifest: dict, analyze: Callable):
    def run(request: ExecuteRequest) -> list[OutputValue]:
        frame = next(item for item in request.inputs if item.slot_code == "image")
        original = read_rgb(frame.url, "可见光照片")
        check_frame(original, "可见光照片")
        roi = request.parameters.get("interaction", {}).get("roi")
        rgb = crop(original, roi, "分析区域")
        valid = valid_pixels(rgb, "分析区域", include_highlights=manifest is SNOW)
        metrics, summary, colors = analyze(rgb, valid, request.parameters)
        summary.update(total_pixels=valid.size, valid_pixels=int(valid.sum()),
                       valid_percent=round(float(valid.mean()) * 100, 2))
        url = save_color(request, Image.fromarray(colors))
        outputs = []
        for item in manifest["outputs"]:
            code, kind = item["code"], item["kind"]
            fields: dict[str, Any] = {}
            if kind == "metric":
                fields.update(value=metrics[code], unit=item["unit"])
            elif kind == "record":
                fields.update(value=summary)
            else:
                fields.update(url=url, content_type=item["content_type"])
            outputs.append(OutputValue(code=code, kind=kind, observed_at=frame.observed_at, **fields))
        return outputs
    return run


def register_processors() -> None:
    for manifest, analyze in ((GCC, _gcc), (SNOW, _snow), (COLORS, _colors)):
        register(manifest, _runner(manifest, analyze))
