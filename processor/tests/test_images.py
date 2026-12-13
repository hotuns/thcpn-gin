from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from app.main import app, executions
from app.contracts import ExecuteRequest
from app.registry import get

ROI = dict(x=0, y=0, width=1, height=1)
BOARD = dict(x=0, y=0, width=.1, height=.1)


class ImageProcessingTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        env = patch.dict("os.environ", PROCESSOR_ARTIFACT_DIR=str(self.root / "out"))
        env.start()
        self.addCleanup(env.stop)

    def frame(self, slot, image):
        path = self.root / (slot + ".png")
        image.save(path)
        return dict(slot_code=slot, kind="media", url=path.as_uri(), metadata={"calibration_board": BOARD})

    def request(self, code, frames):
        return dict(request_id="test", processor_code=code, processor_version="1", inputs=frames,
                    parameters={"interaction": {"roi": ROI}})

    def bands(self):
        frames = []
        for slot, level in [("red", 80), ("nir", 150)]:
            img = Image.new("L", (100, 100), level)
            img.paste(160, (0, 0, 10, 10))
            img.paste(0, (0, 90, 100, 100))
            frames.append(self.frame(slot, img))
        return frames

    def preview(self, body):
        response = self.client.post("/v1/preview", json=body)
        self.assertEqual(response.status_code, 200)
        return response.json()

    def test_preview_matches_scheduled_ndvi_without_storing_outputs(self):
        body = self.request("ndvi", self.bands())
        before = len(executions)
        state = self.preview(body)
        self.assertEqual(state["status"], "success", state["error"])
        self.assertEqual(len(executions), before)
        self.assertFalse((self.root / "out").exists())
        result = {item["code"]: item for item in state["outputs"]}
        self.assertTrue(result["false_color"]["url"].startswith("data:image/png;base64,"))
        self.assertEqual(result["summary"]["value"]["valid_percent"], 89)
        self.assertGreater(result["ndvi_min"]["value"], .5)
        for item in get("ndvi", "1").run(ExecuteRequest(**body)):
            self.assertEqual(result[item.code]["value"], item.value)
        self.assertEqual(len(list((self.root / "out").glob("*.png"))), 1)

    def test_bad_boards(self):
        for rect, reason in [(ROI, "10%"),(dict(BOARD,width=.02), "100"),(dict(BOARD,y=.9), "过暗"),(dict(BOARD,x=.05),"不均")]:
            frames = self.bands()
            frames[0]["metadata"]["calibration_board"] = rect
            state = self.preview(self.request("ndvi", frames))
            self.assertEqual(state["status"], "failed")
            self.assertIn(reason, state["error"])
            self.assertEqual(state["outputs"], [])

    def test_invalid_photos(self):
        for level, cause in [(0, "欠曝"),(255, "过曝"),(128, "纯色")]:
            frame = self.frame("image", Image.new("L", (100, 100),level))
            self.assertIn(cause,self.preview(self.request("vegetation_cover",[frame]))["error"])
        (self.root / "image.png").write_bytes(b"broken")
        self.assertIn("损坏",self.preview(self.request("vegetation_cover",[frame]))["error"])

    def test_cover_in_multiple_blocks_and_exclude_black_border(self):
        img=Image.new("RGB",(2000,200),(60,140,40))
        img.paste((128,128,128),(0,90,2000,180))
        img.paste((0,0,0),(0,180,2000,200))
        body=self.request("vegetation_cover",[self.frame("image",img)])
        state=self.preview(body)
        self.assertEqual(state["status"], "success", state["error"])
        values={o["code"]:o["value"] for o in state["outputs"]}
        self.assertEqual(values["vegetation_cover"],50)
        self.assertEqual(values["summary"]["valid_pixels"],360000)
        self.assertEqual(values["summary"]["total_pixels"],400000)
