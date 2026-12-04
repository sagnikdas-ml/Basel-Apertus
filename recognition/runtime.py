"""Private local speaker-only runtime used by the Node concierge proxy."""
import asyncio
import json
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI

load_dotenv(Path(__file__).resolve().parent.parent / '.env')
from helbling_voice_api.voiceprint_api import router
from helbling_voice_api.voiceprint import get_local_service

@asynccontextmanager
async def lifespan(app):
    async def purge():
        while True:
            def cleanup():
                store = get_local_service().store
                store.purge_expired()
                # Retry checkout erasure after an outage/restart; do not rely on a single HTTP attempt.
                directory = Path(os.getenv('AURI_DATA_DIR', '.local/auri'))
                if not directory.is_absolute(): directory = Path(__file__).resolve().parent.parent / directory
                state = directory / 'hotel-state.json'
                if state.exists():
                    data = json.loads(state.read_text())
                    for guest in data.get('guests', []):
                        if guest.get('status') == 'checked_out': store.delete(guest['guest_id'])
            try:
                await asyncio.to_thread(cleanup)
            except (OSError, ValueError):
                logging.getLogger(__name__).warning('Local template retention cleanup failed; retrying.')
            await asyncio.sleep(60)
    await asyncio.to_thread(lambda: get_local_service().embedder._load())
    task = asyncio.create_task(purge())
    yield
    task.cancel()
    try:
        await task
    except asyncio.CancelledError:
        pass

app = FastAPI(title='Auri private voice recognition', lifespan=lifespan)
app.include_router(router)
