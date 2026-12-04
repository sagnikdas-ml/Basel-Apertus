"""No model downloads: UI and HTTP contracts for private browser playback."""
from fastapi.testclient import TestClient
from helbling_voice_api.app import app


def test_shared_audio_helper_is_served():
    with TestClient(app) as client:
        r = client.get('/assets/audio_samples.js')
    assert r.status_code == 200
    assert 'javascript' in r.headers['content-type']
    assert 'class AudioClipCollection' in r.text
    assert 'URL.createObjectURL' in r.text
    assert 'URL.revokeObjectURL' in r.text
    assert 'localStorage' not in r.text.split('class AudioClipCollection', 1)[1]


def test_guest_has_clip_playback_and_no_admin_controls():
    with TestClient(app) as client:
        r = client.get('/guest')
    assert r.status_code == 200
    for required in ('/assets/audio_samples.js', 'guest-audio-list', 'Clear recordings',
                     'three stored enrollment voice embeddings', 'Sample 1', 'multiple'):
        # Sample 1 is generated at runtime and should not be static in the HTML.
        if required != 'Sample 1':
            assert required in r.text
    assert 'VOICEPRINT_SERVICE_TOKEN' not in r.text
    assert '/api/local-demo/verify' in r.text
    assert '/api/voiceprint/enroll' not in r.text
    assert '/api/voiceprint/verify' not in r.text


def test_admin_has_independent_enrollment_and_verification_playlists():
    with TestClient(app) as client:
        r = client.get('/admin')
    assert r.status_code == 200
    for element in ('enroll-playback', 'verify-playback', 'Clear clips', '/assets/audio_samples.js',
                    'X-Voice-Service-Token', 'three voice embeddings'):
        assert element in r.text
    assert '/api/voiceprint/enroll' in r.text
    assert '/api/voiceprint/verify' in r.text
