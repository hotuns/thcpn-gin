from __future__ import annotations

import numpy as np
from PIL import Image

from ..contracts import ExecuteRequest, OutputValue
from ..registry import register
from .image_regions import crop
from .images import InvalidPhoto, board_mean, check_frame, read_rgb, save_color, valid_pixels

MANIFEST = {
    "code": "ndvi",
    "version": "1",
    "name": "NDVI",
    "description": "基于红光和近红外图片生成 NDVI 指标与伪彩色图。",
    "category": "image",
    "execution": {"mode": "media_nearest"},
    "target_types": ["device", "site"],
    "required_capability": "ndvi_processing",
    "inputs": [
        {"code": "red", "image_type": "red", "name": "红光图片", "kind": "media", "required": True,
         "ui": {"calibration_board": {"required": True, "shape": "rectangle", "label": "红光标定板"}}},
        {"code": "nir", "image_type": "nir", "name": "近红外图片", "kind": "media", "required": True,
         "ui": {"calibration_board": {"required": True, "shape": "rectangle", "label": "近红外标定板"}}},
    ],
    "parameters": {
        "type": "object",
        "properties": {},
        "additionalProperties": False,
    },
    "alignment": {"mode": "nearest", "tolerance_seconds": 120},
    "triggers": ["each_input"],
    "ui": {"analysis_roi": {"required": True, "shape": "rectangle", "label": "分析区域"}},
    "outputs": [
        {"code": "ndvi_mean", "name": "NDVI 均值", "kind": "metric", "unit": "1"},
        {"code": "ndvi_min", "name": "NDVI 最小值", "kind": "metric", "unit": "1"},
        {"code": "ndvi_max", "name": "NDVI 最大值", "kind": "metric", "unit": "1"},
        {"code": "summary", "name": "NDVI 分布", "kind": "record"},
        {"code": "false_color", "name": "NDVI 伪彩色图", "kind": "artifact", "content_type": "image/png"},
    ],
}

COLOR_BINS = np.array([-0.2, 0.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9], dtype=np.float32)
COLOR_PALETTE = np.array([
    [0, 0, 0], [165, 0, 38], [215, 48, 39], [244, 109, 67],
    [253, 174, 97], [254, 224, 139], [255, 255, 191], [217, 239, 139],
    [166, 217, 106], [102, 189, 99], [26, 152, 80], [0, 104, 55],
], dtype=np.uint8)


def _band(value, label: str, roi: dict, size=None):
    rgb = read_rgb(value.url, label)
    check_frame(rgb, label)
    rect = value.metadata["calibration_board"]
    gray = np.zeros(rgb.shape[:2], dtype=np.float32)
    levels = np.arange(256, dtype=np.float32) / 255.0
    linear = np.where(levels <= 0.04045, levels / 12.92, ((levels + 0.055) / 1.055) ** 2.4)
    for channel in range(3):
        gray += linear[rgb[:, :, channel]]
    gray /= 3
    reference = board_mean(gray, rect, label + "标定板")
    valid = valid_pixels(rgb, label)
    crop(valid, rect, label + "标定板")[:] = False
    gray /= reference
    del rgb
    if size and gray.shape != size:
        gray = np.asarray(Image.fromarray(gray).resize(size[::-1], Image.Resampling.BILINEAR))
        valid = np.asarray(Image.fromarray(valid).resize(size[::-1], Image.Resampling.NEAREST))
    return crop(gray, roi, "分析区域"), crop(valid, roi, "分析区域"), gray.shape


def run(request: ExecuteRequest) -> list[OutputValue]:
    values = {item.slot_code: item for item in request.inputs}
    roi = request.parameters.get("interaction", {}).get("roi")
    red, red_valid, shape = _band(values["red"], "红光", roi)
    nir, nir_valid, _ = _band(values["nir"], "近红外", roi, shape)
    valid = red_valid & nir_valid
    if valid.mean() < .2:
        raise InvalidPhoto("排除标定板及过暗、过曝区域后，有效像素不足 20%，请重新框选分析区域")
    red, nir = red[valid], nir[valid]
    ndvi = np.clip((nir - red) / (nir + red + 1e-6), -1.0, 1.0)
    observed_at = values["red"].observed_at
    low = float(np.count_nonzero(ndvi < 0.2) / ndvi.size * 100)
    medium = float(np.count_nonzero((ndvi >= 0.2) & (ndvi < 0.5)) / ndvi.size * 100)
    high = float(np.count_nonzero(ndvi >= 0.5) / ndvi.size * 100)
    colors = np.zeros((*valid.shape, 3), dtype=np.uint8)
    colors[valid] = COLOR_PALETTE[np.digitize(ndvi, COLOR_BINS, right=True)]
    artifact_url = save_color(request, Image.fromarray(colors))
    return [
        OutputValue(code="ndvi_mean", kind="metric", value=round(float(np.mean(ndvi)), 4), unit="1", observed_at=observed_at),
        OutputValue(code="ndvi_min", kind="metric", value=round(float(np.min(ndvi)), 4), unit="1", observed_at=observed_at),
        OutputValue(code="ndvi_max", kind="metric", value=round(float(np.max(ndvi)), 4), unit="1", observed_at=observed_at),
        OutputValue(code="summary", kind="record", value={"valid_percent": round(float(valid.mean()) * 100, 2), "low_ratio": round(low, 1), "medium_ratio": round(medium, 1), "high_ratio": round(high, 1)}, observed_at=observed_at),
        OutputValue(code="false_color", kind="artifact", url=artifact_url, content_type="image/png", observed_at=observed_at),
    ]


def register_processor() -> None:
    register(MANIFEST, run)
