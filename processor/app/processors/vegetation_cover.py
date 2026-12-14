from __future__ import annotations

from functools import lru_cache
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from PIL import Image

from ..contracts import ExecuteRequest, OutputValue
from ..registry import register
from .image_regions import crop
from .images import check_frame, read_rgb, save_color, valid_pixels

MODEL_PATH = Path(__file__).with_name("random_forest_model.joblib")

MANIFEST = {
    "code": "vegetation_cover",
    "version": "1",
    "name": "植物盖度识别",
    "description": "基于可见光图像的颜色特征识别植物区域，输出植物覆盖度和分类假彩色图。",
    "category": "image",
    "execution": {"mode": "media_each_input"},
    "target_types": ["device", "site"],
    "required_capability": "image_capture",
    "inputs": [
        {"code": "image", "image_type": "rgb", "name": "可见光图片", "kind": "media", "required": True},
    ],
    "parameters": {
        "type": "object",
        "properties": {},
        "additionalProperties": False,
    },
    "alignment": {"mode": "single"},
    "triggers": ["each_input"],
    "ui": {"analysis_roi": {"required": True, "shape": "rectangle", "label": "分析区域"}},
    "outputs": [
        {"code": "vegetation_cover", "name": "植物盖度", "kind": "metric", "unit": "%"},
        {"code": "summary", "name": "识别摘要", "kind": "record"},
        {"code": "false_color", "name": "盖度假彩色图", "kind": "artifact", "content_type": "image/png"},
    ],
}


@lru_cache(maxsize=1)
def _model():
    return joblib.load(MODEL_PATH)


def _predict(pixels: np.ndarray) -> np.ndarray:
    # Equal RGB triples have exactly the same features and prediction.
    packed = (pixels[:, 0].astype(np.uint32) << 16) | (pixels[:, 1].astype(np.uint32) << 8) | pixels[:, 2]
    _, first, inverse = np.unique(packed, return_index=True, return_inverse=True)
    frame = pd.DataFrame(pixels[first], columns=["R", "G", "B"])
    frame[["R", "G", "B"]] = frame[["R", "G", "B"]].replace(0, 1e-10).astype(float)
    total = frame["R"] + frame["G"] + frame["B"]
    frame["rr"] = 3 * frame["R"] / total
    frame["rg"] = 3 * frame["G"] / total
    frame["rb"] = 3 * frame["B"] / total
    frame["gr_ratio"] = frame["G"] / frame["R"]
    frame["gb_ratio"] = frame["G"] / frame["B"]
    frame["br_ratio"] = frame["B"] / frame["R"]
    features = ["R", "G", "B", "rr", "rg", "rb", "gr_ratio", "gb_ratio", "br_ratio"]
    return (_model().predict(frame[features]) == "veg")[inverse.ravel()]


def run(request: ExecuteRequest) -> list[OutputValue]:
    value = next(item for item in request.inputs if item.slot_code == "image")
    rgb = read_rgb(value.url, "可见光照片")
    check_frame(rgb, "可见光照片")
    roi = request.parameters.get("interaction", {}).get("roi")
    rgb = crop(rgb, roi, "分析区域")
    valid = valid_pixels(rgb, "分析区域")
    vegetation = np.zeros(valid.shape, dtype=bool)
    # Bound the feature matrix even for large originals.
    rows = max(1, 131072 // rgb.shape[1])
    for start in range(0, rgb.shape[0], rows):
        block = slice(start, start + rows)
        mask = valid[block]
        if mask.any():
            vegetation[block][mask] = _predict(rgb[block][mask])
    coverage = float(np.count_nonzero(vegetation) / np.count_nonzero(valid) * 100.0)
    false_color = np.zeros((*vegetation.shape, 3), dtype=np.uint8)
    false_color[vegetation] = (0, 255, 0)
    false_color[valid & ~vegetation] = (255, 255, 0)
    artifact_url = save_color(request, Image.fromarray(false_color, mode="RGB"))

    return [
        OutputValue(
            code="vegetation_cover",
            kind="metric",
            value=round(coverage, 2),
            unit="%",
            observed_at=value.observed_at,
        ),
        OutputValue(
            code="summary",
            kind="record",
            value={
                "method": "random_forest_rgb",
                "vegetation_pixels": int(np.count_nonzero(vegetation)),
                "total_pixels": int(vegetation.size),
                "valid_pixels": int(valid.sum()),
                "valid_percent": round(float(valid.mean()) * 100, 2),
            },
            observed_at=value.observed_at,
        ),
        OutputValue(
            code="false_color",
            kind="artifact",
            url=artifact_url,
            content_type="image/png",
            observed_at=value.observed_at,
        ),
    ]


def register_processor() -> None:
    register(MANIFEST, run)
