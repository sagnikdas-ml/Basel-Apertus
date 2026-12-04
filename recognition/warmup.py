"""Download/load public model weights without any user audio or cloud inference."""
from pathlib import Path
from dotenv import load_dotenv
load_dotenv(Path(__file__).resolve().parent.parent / '.env')
from helbling_voice_api.voiceprint import ECAPAEmbedder
ECAPAEmbedder()._load()
print('Local ECAPA model loaded successfully; no guest recordings used.')
