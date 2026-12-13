from __future__ import annotations

import asyncio
import os
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles

from .contracts import ExecuteRequest, ExecutionState
from .processors import load
from .processors.images import InvalidPhoto
from .registry import catalog, get

load()
app = FastAPI(title="THCPN Processor", version="0.1.0")
artifact_dir = Path(os.getenv("PROCESSOR_ARTIFACT_DIR", "var/processor-artifacts"))
artifact_dir.mkdir(parents=True, exist_ok=True)
app.mount("/artifacts", StaticFiles(directory=artifact_dir), name="artifacts")
executions: dict[str, ExecutionState] = {}


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/v1/processors")
def processors() -> dict[str, list[dict]]:
    return {"items": catalog()}


# Bound peak memory for full-resolution originals, including concurrent previews.
image_slot = asyncio.Semaphore(1)


async def _run(state: ExecutionState, request: ExecuteRequest) -> None:
    state.status = "running"
    try:
        processor = get(request.processor_code, request.processor_version)
        async with image_slot:
            state.outputs = await asyncio.to_thread(processor.run, request)
        state.status = "success"
    except InvalidPhoto as exc:
        state.status = "failed"
        state.error_code = "invalid_photo"
        state.error = "图片无效：" + str(exc)
    except Exception:
        # Never expose a signed original URL from an HTTP exception.
        state.status = "failed"
        state.error = "原图读取或处理失败，请检查图片来源后重试"


@app.post("/v1/preview")
async def preview(request: ExecuteRequest) -> ExecutionState:
    state = ExecutionState(execution_id="", request_id=request.request_id, status="queued")
    await _run(state, request.model_copy(update={"preview": True, "output_uploads": {}}))
    return state


@app.post("/v1/executions", status_code=202)
async def submit(request: ExecuteRequest) -> ExecutionState:
    try:
        get(request.processor_code, request.processor_version)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    execution_id = str(uuid4())
    state = ExecutionState(execution_id=execution_id, request_id=request.request_id, status="queued")
    executions[execution_id] = state
    asyncio.create_task(_run(state, request.model_copy(update={"preview": False})))
    return state


@app.get("/v1/executions/{execution_id}")
def execution(execution_id: str) -> ExecutionState:
    state = executions.get(execution_id)
    if state is None:
        raise HTTPException(status_code=404, detail="execution not found")
    return state
