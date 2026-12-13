import base64
from io import BytesIO
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from app.contracts import ExecuteRequest
from app.main import app
from app.registry import get


CODES = ("gcc", "snow_cover", "vegetation_color")


class VisibleLightTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        env = patch.dict("os.environ", PROCESSOR_ARTIFACT_DIR=str(self.root / "out"))
        env.start()
        self.addCleanup(env.stop)

    def request(self, code, colors, width=1, **params):
        image = Image.new("RGB", (100 * len(colors), 100))
        for i, rgb in enumerate(colors):
            image.paste(rgb, (100 * i, 0, 100 * (i + 1), 100))
        path = self.root / "sample.png"
        image.save(path)
        roi = dict(x=0, y=0, width=width, height=1)
        return dict(request_id="example", processor_code=code, processor_version="1",
                    parameters=dict(interaction=dict(roi=roi), **params),
                    inputs=[dict(slot_code="image", kind="media", url=path.as_uri(),
                                 observed_at="2026-12-13T03:00:00Z")])

    def preview(self, body):
        state = self.client.post("/v1/preview", json=body).json()
        self.assertEqual(state["status"], "success", state.get("error"))
        outputs = {o["code"]: o for o in state["outputs"]}
        image = outputs["false_color"]["url"]
        colors = Image.open(BytesIO(base64.b64decode(image.split(",")[1])))
        return {key: o["value"] for key, o in outputs.items()}, colors

    def test_catalog_and_parity(self):
        catalog = {p["code"]: p for p in self.client.get("/v1/processors").json()["items"]}
        for code in CODES:
            with self.subTest(code=code):
                plan = catalog[code]
                self.assertTrue(plan["ui"]["analysis_roi"]["required"])
                self.assertEqual(plan["required_capability"], "image_capture")
                self.assertEqual(plan["inputs"][0]["code"], "image")
                body = self.request(code, [(100, 150, 60), (190, 210, 220)])
                values, result = self.preview(body)
                scheduled = get(code, "1").run(ExecuteRequest(**body))
                self.assertEqual([item.code for item in scheduled], [o["code"] for o in plan["outputs"]])
                for item in scheduled:
                    self.assertEqual(item.observed_at, body["inputs"][0]["observed_at"])
                    self.assertEqual(item.value, values[item.code])
                    if item.kind == "artifact":
                        with Image.open(self.root / "out" / Path(item.url).name) as saved:
                            self.assertEqual(result.tobytes(), saved.tobytes())

    def test_gcc_ratio_of_means_crop_and_invalid_mask(self):
        data, image = self.preview(self.request("gcc", [(0, 150, 0), (50, 0, 0), (0, 0, 0), (0, 0, 250)], .75))
        self.assertEqual(data["gcc"], .75)
        self.assertEqual(data["summary"]["valid_pixels"], 20000)
        self.assertEqual(data["summary"]["green_mean"], 75)
        self.assertEqual(image.size, (300, 100))
        self.assertEqual(image.getpixel((250, 50)), (0, 0, 0))

    def test_snow_mixed_exposure_threshold_and_tint(self):
        pixels = [(255, 255, 255), (165, 180, 185), (195, 160, 130), (40, 105, 230), (0, 0, 0)]
        data, image = self.preview(self.request("snow_cover", pixels))
        self.assertEqual(data["snow_cover"], 50)
        self.assertEqual(data["summary"]["valid_percent"], 80)
        self.assertEqual(image.getpixel((0, 0)), (181, 238, 255))
        strict, _ = self.preview(self.request("snow_cover", pixels, min_blue=200))
        self.assertEqual(strict["snow_cover"], 25)
        tint, _ = self.preview(self.request("snow_cover", pixels, max_saturation=.02))
        self.assertEqual(tint["snow_cover"], 25)

    def test_color_fractions_and_legend(self):
        data, image = self.preview(self.request("vegetation_color", [
            (45, 142, 60), (255, 220, 0), (130, 85, 40), (140, 140, 140), (0, 0, 0),
        ]))
        for i, key in enumerate(("green", "yellow", "brown", "other")):
            self.assertEqual(data[key + "_ratio"], 25)
            legend = get("vegetation_color", "1").manifest["ui"]["legend"]
            self.assertEqual(bytes(image.getpixel((100 * i, 0))).hex(), legend[i]["color"][1:])

    def test_blank_and_clipped_frames_never_return_metrics(self):
        for code in CODES:
            for rgb in ((255, 255, 255), (0, 0, 0), (120, 120, 120)):
                state = self.client.post("/v1/preview", json=self.request(code, [rgb])).json()
                self.assertEqual(state["error_code"], "invalid_photo")
                self.assertEqual(state["outputs"], [])
